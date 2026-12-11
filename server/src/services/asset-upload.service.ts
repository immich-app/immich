import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Response } from 'express';
import { DateTime } from 'luxon';
import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { extname, join } from 'node:path';
import { Writable, finished } from 'node:stream';
import { StorageCore } from 'src/cores/storage.core.js';
import { OnEvent, OnJob } from 'src/decorators.js';
import { AssetMediaStatus } from 'src/dtos/asset-media-response.dto.js';
import { ResumeUploadDto, StartUploadDto } from 'src/dtos/asset-upload.dto.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import { SystemConfig } from 'src/dtos/config.dto.js';
import { AssetType, ImmichWorker, JobName, JobStatus, QueueName, StorageFolder } from 'src/enum.js';
import type { ArgOf } from 'src/repositories/event.repository.js';
import { BaseService } from 'src/services/base.service.js';
import type { JobOf } from 'src/types.js';
import { requireLivePhotoAccess, requireQuota, requireUploadAccess } from 'src/utils/access.js';
import { mimeTypes } from 'src/utils/mime-types.js';
import { batched } from 'src/utils/misc.js';

const pipe = (req: IncomingMessage, writeStream: Writable): Promise<void> =>
  new Promise((resolve, reject) => {
    let error: Error | null | undefined;
    req.setTimeout(30_000); // this is important to let go of the asset lock for an inactive request
    req.pipe(writeStream, { end: false });
    finished(req, (requestError) => {
      error ??= requestError;
      req.setTimeout(0);
      writeStream.end();
    });
    writeStream.on('error', (writeError) => (error ??= writeError));
    writeStream.on('close', () => (error ? reject(error) : resolve()));
  });

const sendInterimResponse = ({ socket }: Response, location: string, version: number | undefined, limits: string) => {
  // Express doesn't understand interim responses, so write directly to socket
  socket?.write(
    'HTTP/1.1 104 Upload Resumption Supported\r\n' +
      `Location: ${location}\r\n` +
      `Upload-Limit: ${limits}\r\n` +
      (version ? `Upload-Draft-Interop-Version: ${version}\r\n` : '') +
      '\r\n',
  );
};

const sendInconsistentLength = (res: Response): void => {
  res.status(400).contentType('application/problem+json').send({
    type: 'https://iana.org/assignments/http-problem-types#inconsistent-upload-length',
    title: 'inconsistent length values for upload',
  });
};

const sendDuplicate = (res: Response, id: string): void => {
  res.status(200).send({ id, status: AssetMediaStatus.DUPLICATE });
};

const sendOffsetMismatch = (res: Response, expected: number, actual: number): void => {
  res.status(409).contentType('application/problem+json').setHeader('Upload-Offset', expected.toString()).send({
    type: 'https://iana.org/assignments/http-problem-types#mismatching-upload-offset',
    title: 'offset from request does not match offset of resource',
    'expected-offset': expected,
    'provided-offset': actual,
  });
};

const setComplete = (res: Response, isComplete: boolean) => res.setHeader('Upload-Complete', isComplete ? '?1' : '?0');

const requestKey = (auth: AuthDto, assetId: string) => `${auth.user.id}/${assetId}`;

const getUploadLimits = (upload: SystemConfig['upload'], createdAt?: Date) => {
  const age = createdAt ? Math.floor((Date.now() - createdAt.getTime()) / 1000) : 0;
  const limits = {
    'max-size': upload.maxSize,
    'min-size': upload.minSize,
    'max-append-size': upload.maxAppendSize,
    'min-append-size': upload.minAppendSize,
    'max-age': Math.max(0, upload.maxAge - age), // remaining lifetime of an existing upload
  };
  return Object.entries(limits)
    .filter(([, value]) => value !== null)
    .map(([key, value]) => `${key}=${value}`)
    .join(', ');
};

@Injectable()
export class AssetUploadService extends BaseService {
  // a new request aborts the previous one for the same asset, which failed on the client but still holds the lock
  private activeRequests = new Map<string, { req: IncomingMessage; startTime: Date }>();

  @OnEvent({ name: 'AppBootstrap' })
  onBootstrap() {
    return this.lockRepository.setup();
  }

  @OnEvent({ name: 'UploadAbort', workers: [ImmichWorker.Api], server: true })
  onUploadAbort({ key, abortTime }: ArgOf<'UploadAbort'>) {
    const entry = this.activeRequests.get(key);
    if (entry && new Date(abortTime) >= entry.startTime) {
      entry.req.destroy();
    }
  }

  async startUpload(auth: AuthDto, req: IncomingMessage, res: Response, dto: StartUploadDto): Promise<void> {
    requireUploadAccess(auth);
    const { isResumable, isComplete, checksum, assetData, uploadLength, contentLength, version } = dto;
    const { upload: limits } = await this.getConfig({ withCache: true });

    res.setHeader('Upload-Limit', getUploadLimits(limits));
    if (isResumable) {
      setComplete(res, false);
    }
    const { minSize, maxSize } = limits;
    if (!uploadLength || (!isComplete && uploadLength < minSize) || (maxSize !== null && uploadLength > maxSize)) {
      throw new BadRequestException('Upload length must be known and within the upload limits');
    }

    if (isComplete ? uploadLength !== contentLength : contentLength > uploadLength) {
      return sendInconsistentLength(res);
    }

    // a shared link upload should prove it has the file before a duplicate is added to the link
    if (!auth.sharedLink) {
      const duplicateId = await this.assetRepository.getUploadAssetIdByChecksum(auth.user.id, checksum);
      if (duplicateId) {
        if (isResumable) {
          setComplete(res, true);
        }
        return sendDuplicate(res, duplicateId);
      }
    }

    const { id, path, createdAt } = await this.onStart(auth, assetData, checksum, uploadLength);
    const isDuplicate = !!createdAt;
    const location = `/api/uploads/${id}`;
    if (isResumable) {
      sendInterimResponse(res, location, version, getUploadLimits(limits, createdAt));
    }

    if (isDuplicate) {
      this.abortExistingRequest(auth, id);
    }
    this.addRequest(auth, id, req);
    await using _lock = await this.lockRepository.lock(id);
    // check status again with lock acquired before overwriting
    if (isDuplicate) {
      const upload = await this.getUpload(auth, id);
      if (!upload) {
        throw new ConflictException('Upload was cancelled');
      }
      if (upload.size === null) {
        return sendDuplicate(res, id);
      }
      if (upload.size !== uploadLength) {
        await this.onCancel(id, path);
        return sendInconsistentLength(res);
      }
    }

    const writeOptions = { flags: isDuplicate ? 'w' : 'wx', flush: isComplete } as const;
    const writeStream = this.storageRepository.createWriteStream(path, writeOptions);
    const hash = createHash('sha1');
    if (isComplete) {
      req.on('data', (data: Buffer) => hash.update(data));
    }
    await pipe(req, writeStream);
    if (isResumable) {
      setComplete(res, isComplete);
    }
    if (!isComplete) {
      res.status(201).set('Location', location).send();
      return;
    }
    res.status(200).send(await this.onComplete(auth, id, path, checksum, hash.digest(), assetData.fileModifiedAt));
  }

  async resumeUpload(auth: AuthDto, req: IncomingMessage, res: Response, id: string, dto: ResumeUploadDto) {
    requireUploadAccess(auth);
    const { uploadComplete, uploadLength, uploadOffset, contentLength } = dto;
    this.abortExistingRequest(auth, id);
    this.addRequest(auth, id, req);
    await using _lock = await this.lockRepository.lock(id);
    const upload = await this.getUpload(auth, id);
    if (!upload) {
      throw new NotFoundException('Asset not found');
    }
    const { path, checksum, size, fileModifiedAt } = upload;

    if (size === null) {
      setComplete(res, true);
      return sendDuplicate(res, id);
    }

    const expectedOffset = await this.getCurrentOffset(path);
    if (expectedOffset !== uploadOffset) {
      return sendOffsetMismatch(res, expectedOffset, uploadOffset);
    }

    const newOffset = uploadOffset + contentLength;
    if (
      (uploadLength !== undefined && uploadLength !== size) ||
      newOffset > size ||
      (uploadComplete && newOffset !== size)
    ) {
      // deactivate, or every retry of this file is routed back to an upload it cannot complete
      await this.onCancel(id, path);
      return sendInconsistentLength(res);
    }

    const writeStream = this.storageRepository.createWriteStream(path, { flags: 'a', flush: uploadComplete });
    await pipe(req, writeStream);
    setComplete(res, uploadComplete);
    if (!uploadComplete) {
      res.status(204).setHeader('Upload-Offset', newOffset.toString()).send();
      return;
    }

    const actual = await this.cryptoRepository.hashFile(path);
    res.status(200).send(await this.onComplete(auth, id, path, checksum, actual, fileModifiedAt));
  }

  async uploadSidecar(auth: AuthDto, req: IncomingMessage, res: Response, id: string): Promise<void> {
    requireUploadAccess(auth);
    await using _lock = await this.lockRepository.lock(id);
    const upload = await this.getUpload(auth, id);
    if (!upload) {
      throw new NotFoundException('Asset not found');
    }
    if (upload.size === null) {
      throw new BadRequestException('Upload is already complete');
    }
    const sidecarPath = `${upload.path}.xmp`;
    await pipe(req, this.storageRepository.createWriteStream(sidecarPath, { flags: 'w' }));
    await this.storageRepository.utimes(sidecarPath, new Date(), upload.fileModifiedAt);
    await this.assetUploadRepository.update(id, { sidecarPath });
    res.status(204).send();
  }

  async cancelUpload(auth: AuthDto, assetId: string, res: Response): Promise<void> {
    requireUploadAccess(auth);
    this.abortExistingRequest(auth, assetId);
    await using _lock = await this.lockRepository.lock(assetId);
    const upload = await this.getUpload(auth, assetId);
    if (!upload) {
      throw new NotFoundException('Asset not found');
    }
    if (upload.size === null) {
      throw new BadRequestException('Upload is already complete');
    }
    await this.onCancel(assetId, upload.path);
    res.status(204).send();
  }

  async getUploadStatus(auth: AuthDto, res: Response, id: string): Promise<void> {
    requireUploadAccess(auth);
    const { upload: limits } = await this.getConfig({ withCache: true });
    this.abortExistingRequest(auth, id);
    await using _lock = await this.lockRepository.lock(id);
    const upload = await this.getUpload(auth, id);
    if (!upload) {
      throw new NotFoundException('Asset not found');
    }

    const offset = await this.getCurrentOffset(upload.path);
    setComplete(res, upload.size === null);
    res.status(204).setHeader('Upload-Offset', offset.toString()).setHeader('Cache-Control', 'no-store');
    res.setHeader('Upload-Length', (upload.size ?? offset).toString());
    res.setHeader('Upload-Limit', getUploadLimits(limits, upload.createdAt)).send();
  }

  async getUploadOptions(res: Response): Promise<void> {
    const { upload: limits } = await this.getConfig({ withCache: true });
    res
      .setHeader('Accept-Patch', 'application/partial-upload')
      .setHeader('Upload-Limit', getUploadLimits(limits))
      .send();
  }

  @OnJob({ name: JobName.AssetUploadCleanupQueueAll, queue: QueueName.BackgroundTask })
  async removeStaleUploads(): Promise<void> {
    const config = await this.getConfig({ withCache: false });
    const createdBefore = DateTime.now().minus({ seconds: config.upload.maxAge }).toJSDate();
    const uploads = this.assetJobRepository.streamForAssetUploadCleanupJob(createdBefore);
    for await (const batch of batched(uploads)) {
      await this.jobRepository.queueAll(batch.map((data) => ({ name: JobName.AssetUploadCleanup, data })));
    }
  }

  @OnJob({ name: JobName.AssetUploadCleanup, queue: QueueName.BackgroundTask })
  async removeStaleUpload({ id }: JobOf<JobName.AssetUploadCleanup>): Promise<JobStatus> {
    await using _lock = await this.lockRepository.lock(id);
    const upload = await this.assetJobRepository.getForAssetUploadCleanupJob(id);
    if (!upload) {
      return JobStatus.Skipped;
    }
    await this.onCancel(id, upload.path);
    return JobStatus.Success;
  }

  async onStart(auth: AuthDto, assetData: StartUploadDto['assetData'], checksum: Buffer, uploadLength: number) {
    const assetId = this.cryptoRepository.randomUUID();
    const folder = StorageCore.getNestedFolder(StorageFolder.Upload, auth.user.id, assetId);
    const path = join(folder, `${assetId}${extname(assetData.originalFileName)}`);
    if (mimeTypes.assetType(path) === AssetType.Other) {
      throw new BadRequestException(`${assetData.originalFileName} is an unsupported file type`);
    }

    try {
      requireQuota(auth, uploadLength);
    } catch (error) {
      const duplicate = await this.assetUploadRepository.getByChecksum(auth.user.id, checksum, auth.sharedLink?.id);
      if (!duplicate) {
        throw error;
      }
      return duplicate;
    }

    if (assetData.livePhotoVideoId) {
      await requireLivePhotoAccess(this.accessRepository, auth, assetData.livePhotoVideoId);
    }

    const upload = await this.assetUploadRepository.create({
      ...assetData,
      id: assetId,
      ownerId: auth.user.id,
      sharedLinkId: auth.sharedLink?.id,
      checksum,
      path,
      size: uploadLength,
    });
    if (!upload) {
      const duplicate = await this.assetUploadRepository.getByChecksum(auth.user.id, checksum, auth.sharedLink?.id);
      if (!duplicate) {
        throw new ConflictException('Another upload of this file is in progress');
      }
      return duplicate;
    }

    this.storageRepository.mkdirSync(folder);
    return { id: assetId, path, createdAt: undefined };
  }

  async onComplete(auth: AuthDto, id: string, path: string, checksum: Buffer, actual: Buffer, fileModifiedAt: Date) {
    if (!checksum.equals(actual)) {
      await this.onCancel(id, path);
      throw new BadRequestException('File on server does not match provided checksum');
    }

    await this.storageRepository.utimes(path, new Date(), fileModifiedAt);

    this.logger.log(`Completing upload for asset ${id}`);
    const { sharedLink } = auth;
    const type = mimeTypes.assetType(path);
    const { duplicateId, motionId, albumUserIds } = await this.assetUploadRepository.complete(id, type, sharedLink);
    if (duplicateId) {
      await this.onCancel(id, path);
      if (sharedLink) {
        await this.addToSharedLink(sharedLink, duplicateId);
      }
      return { id: duplicateId, status: AssetMediaStatus.DUPLICATE };
    }

    await this.eventRepository.emit('AssetCreate', { asset: { id, ownerId: auth.user.id } });
    const promises = [this.jobRepository.queue({ name: JobName.AssetExtractMetadata, data: { id, source: 'upload' } })];
    if (motionId) {
      promises.push(this.eventRepository.emit('AssetHide', { assetId: motionId, userId: auth.user.id }));
    }

    if (sharedLink?.albumId && albumUserIds) {
      const data = { id: sharedLink.albumId, userIds: albumUserIds, recipientIds: albumUserIds };
      promises.push(this.eventRepository.emit('AlbumUpdate', data));
    }

    await Promise.all(promises);
    return { id, status: AssetMediaStatus.CREATED };
  }

  async onCancel(assetId: string, path: string): Promise<void> {
    this.logger.log(`Cancelling upload for asset ${assetId}`);
    const upload = await this.assetUploadRepository.getSidecarPath(assetId);
    await this.storageRepository.unlink(path); // unlink first so a failed unlink leaves the upload tracked
    if (upload?.sidecarPath) {
      await this.storageRepository.unlink(upload.sidecarPath);
    }
    await this.assetUploadRepository.delete(assetId);
  }

  private async getUpload(auth: AuthDto, id: string) {
    const upload = await this.assetUploadRepository.get(id, auth.user.id, auth.sharedLink?.id);
    if (upload?.size !== null || !auth.sharedLink) {
      return upload;
    }
    const allowed = await this.accessRepository.asset.checkSharedLinkAccess(auth.sharedLink.id, new Set([id]));
    return allowed.has(id) ? upload : undefined;
  }

  private addRequest(auth: AuthDto, assetId: string, req: IncomingMessage) {
    const key = requestKey(auth, assetId);
    this.activeRequests.set(key, { req, startTime: new Date() });
    req.on('close', () => {
      if (this.activeRequests.get(key)?.req === req) {
        this.activeRequests.delete(key);
      }
    });
  }

  private abortExistingRequest(auth: AuthDto, assetId: string) {
    const event = { key: requestKey(auth, assetId), abortTime: new Date().toISOString() };
    this.onUploadAbort(event);
    this.websocketRepository.serverSend('UploadAbort', event);
  }

  private async getCurrentOffset(path: string): Promise<number> {
    try {
      const stat = await this.storageRepository.stat(path);
      return stat.size;
    } catch (error: any) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return 0;
      }
      throw error;
    }
  }
}
