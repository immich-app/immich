import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { Response } from 'express';
import { DateTime } from 'luxon';
import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { extname, join } from 'node:path';
import { Writable, finished } from 'node:stream';
import { StorageCore } from 'src/cores/storage.core.js';
import { TransactionHandle } from 'src/database.js';
import { OnEvent, OnJob } from 'src/decorators.js';
import { AssetMediaStatus } from 'src/dtos/asset-media-response.dto.js';
import { GetUploadStatusDto, ResumeUploadDto, StartUploadDto } from 'src/dtos/asset-upload.dto.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import { SystemConfig } from 'src/dtos/config.dto.js';
import { AssetType, ImmichWorker, JobName, JobStatus, Permission, QueueName, StorageFolder } from 'src/enum.js';
import type { ArgOf } from 'src/repositories/event.repository.js';
import { BaseService } from 'src/services/base.service.js';
import type { JobOf } from 'src/types.js';
import { requireQuota, requireUploadAccess } from 'src/utils/access.js';
import { mimeTypes } from 'src/utils/mime-types.js';
import { batched } from 'src/utils/misc.js';

// This is important to let go of the asset lock for an inactive request
const SOCKET_TIMEOUT_MS = 30_000;

const pipe = (req: IncomingMessage, writeStream: Writable): Promise<void> =>
  new Promise((resolve, reject) => {
    let error: Error | null | undefined;
    req.setTimeout(SOCKET_TIMEOUT_MS);
    req.pipe(writeStream, { end: false });
    finished(req, (requestError) => {
      error ??= requestError;
      req.setTimeout(0);
      writeStream.end();
    });
    writeStream.on('error', (writeError) => (error ??= writeError));
    writeStream.on('close', () => (error ? reject(error) : resolve()));
  });

const sendInterimResponse = ({ socket }: Response, location: string, interopVersion: number, limits: string): void => {
  // Express doesn't understand interim responses, so write directly to socket
  socket?.write(
    'HTTP/1.1 104 Upload Resumption Supported\r\n' +
      `Location: ${location}\r\n` +
      `Upload-Limit: ${limits}\r\n` +
      `Upload-Draft-Interop-Version: ${interopVersion}\r\n\r\n`,
  );
};

const closeConnection = ({ socket }: Response): void => {
  // end gracefully first: an immediate reset can discard the interim response before the client reads it
  socket?.end();
  setTimeout(() => socket?.destroy(), 1000);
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

const setCompleteHeader = (res: Response, interopVersion: number | undefined, isComplete: boolean): void => {
  if (interopVersion) {
    res.setHeader('Upload-Complete', isComplete ? '?1' : '?0');
  }
};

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

  @OnEvent({ name: 'UploadAbort', workers: [ImmichWorker.Api], server: true })
  onUploadAbort({ key, abortTime }: ArgOf<'UploadAbort'>) {
    const entry = this.activeRequests.get(key);
    if (entry && new Date(abortTime) >= entry.startTime) {
      entry.req.destroy();
    }
  }

  async startUpload(auth: AuthDto, req: IncomingMessage, res: Response, dto: StartUploadDto): Promise<void> {
    requireUploadAccess(auth);
    const { isComplete, checksum, assetData, uploadLength, contentLength, version } = dto;
    const { upload: limits } = await this.getConfig({ withCache: true });

    res.setHeader('Upload-Limit', getUploadLimits(limits));
    setCompleteHeader(res, version, false);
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
        setCompleteHeader(res, version, true);
        return sendDuplicate(res, duplicateId);
      }
    }

    const { id, path, createdAt } = await this.onStart(auth, assetData, checksum, uploadLength);
    const isDuplicate = !!createdAt;
    const location = `/api/uploads/${id}`;
    if (version) {
      sendInterimResponse(res, location, version, getUploadLimits(limits, createdAt));
      if (isDuplicate) {
        // closing without a final response makes the client do offset retrieval and resume
        return closeConnection(res);
      }
    }

    if (isDuplicate) {
      this.abortExistingRequest(auth, id);
    }
    this.addRequest(auth, id, req);
    await using trx = await this.databaseRepository.transaction('read committed');
    await this.databaseRepository.acquireUuidLock(id, trx);
    // conventional upload, check status again with lock acquired before overwriting
    if (isDuplicate) {
      const upload = await this.assetUploadRepository.get(id, auth.user.id, trx);
      if (!upload) {
        throw new ConflictException('Upload was cancelled');
      }
      if (upload.size === null) {
        return sendDuplicate(res, id);
      }
      if (upload.size !== uploadLength) {
        await this.onCancel(trx, id, path);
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
    setCompleteHeader(res, version, isComplete);
    if (!isComplete) {
      res.status(201).set('Location', location).send();
      return;
    }
    res.status(200).send(await this.onComplete(trx, auth, id, path, checksum, hash.digest()));
  }

  async resumeUpload(auth: AuthDto, req: IncomingMessage, res: Response, id: string, dto: ResumeUploadDto) {
    requireUploadAccess(auth);
    const { uploadComplete, uploadLength, uploadOffset, contentLength, version } = dto;
    this.abortExistingRequest(auth, id);
    this.addRequest(auth, id, req);
    await using trx = await this.databaseRepository.transaction('read committed');
    await this.databaseRepository.acquireUuidLock(id, trx);
    const upload = await this.assetUploadRepository.get(id, auth.user.id, trx);
    if (!upload) {
      throw new NotFoundException('Asset not found');
    }
    const { path, checksum, size } = upload;

    if (size === null) {
      setCompleteHeader(res, version, true);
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
      await this.onCancel(trx, id, path);
      return sendInconsistentLength(res);
    }

    const writeStream = this.storageRepository.createWriteStream(path, { flags: 'a', flush: uploadComplete });
    await pipe(req, writeStream);
    setCompleteHeader(res, version, uploadComplete);
    if (!uploadComplete) {
      res.status(204).setHeader('Upload-Offset', newOffset.toString()).send();
      return;
    }

    const actual = await this.cryptoRepository.hashFile(path);
    res.status(200).send(await this.onComplete(trx, auth, id, path, checksum, actual));
  }

  async cancelUpload(auth: AuthDto, assetId: string, res: Response): Promise<void> {
    requireUploadAccess(auth);
    this.abortExistingRequest(auth, assetId);
    await using trx = await this.databaseRepository.transaction('read committed');
    await this.databaseRepository.acquireUuidLock(assetId, trx);
    const upload = await this.assetUploadRepository.get(assetId, auth.user.id, trx);
    if (!upload) {
      throw new NotFoundException('Asset not found');
    }
    if (upload.size === null) {
      throw new BadRequestException('Upload is already complete');
    }
    await this.onCancel(trx, assetId, upload.path);
    res.status(204).send();
  }

  async getUploadStatus(auth: AuthDto, res: Response, id: string, { version }: GetUploadStatusDto): Promise<void> {
    requireUploadAccess(auth);
    const { upload: limits } = await this.getConfig({ withCache: true });
    this.abortExistingRequest(auth, id);
    await using trx = await this.databaseRepository.transaction('read committed');
    await this.databaseRepository.acquireUuidLock(id, trx);
    const upload = await this.assetUploadRepository.get(id, auth.user.id, trx);
    if (!upload) {
      throw new NotFoundException('Asset not found');
    }

    const offset = await this.getCurrentOffset(upload.path);
    setCompleteHeader(res, version, upload.size === null);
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
    await using trx = await this.databaseRepository.transaction('read committed');
    await this.databaseRepository.acquireUuidLock(id, trx);
    const upload = await this.assetJobRepository.getForAssetUploadCleanupJob(id, trx);
    if (!upload) {
      return JobStatus.Skipped;
    }
    await this.onCancel(trx, id, upload.path);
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
      const duplicate = await this.assetUploadRepository.getByChecksum(auth.user.id, checksum);
      if (!duplicate) {
        throw error;
      }
      return duplicate;
    }

    if (auth.sharedLink && assetData.livePhotoVideoId) {
      await this.requireAccess({ auth, permission: Permission.AssetRead, ids: [assetData.livePhotoVideoId] });
    }

    const upload = await this.assetUploadRepository.create({
      ...assetData,
      id: assetId,
      ownerId: auth.user.id,
      checksum,
      path,
      size: uploadLength,
    });
    if (!upload) {
      const duplicate = await this.assetUploadRepository.getByChecksum(auth.user.id, checksum);
      if (!duplicate) {
        throw new InternalServerErrorException('Error locating duplicate for checksum constraint');
      }
      return duplicate;
    }

    this.storageRepository.mkdirSync(folder);
    return { id: assetId, path, createdAt: undefined };
  }

  async onComplete(trx: TransactionHandle, auth: AuthDto, id: string, path: string, checksum: Buffer, actual: Buffer) {
    if (!checksum.equals(actual)) {
      await this.onCancel(trx, id, path);
      throw new BadRequestException('File on server does not match provided checksum');
    }

    this.logger.log(`Completing upload for asset ${id}`);
    const { sharedLink } = auth;
    const type = mimeTypes.assetType(path);
    const { duplicateId, fileModifiedAt, hiddenMotionAssetId, albumUserIds } =
      await this.assetUploadRepository.complete(id, type, trx, sharedLink);
    if (duplicateId) {
      await this.onCancel(trx, id, path);
      if (sharedLink) {
        await this.addToSharedLink(sharedLink, duplicateId);
      }
      return { id: duplicateId, status: AssetMediaStatus.DUPLICATE };
    }

    await Promise.all([
      trx.commit().then(() => this.eventRepository.emit('AssetCreate', { asset: { id, ownerId: auth.user.id } })),
      this.storageRepository.utimes(path, new Date(), fileModifiedAt),
    ]);
    const promises = [this.jobRepository.queue({ name: JobName.AssetExtractMetadata, data: { id, source: 'upload' } })];
    if (hiddenMotionAssetId) {
      promises.push(this.eventRepository.emit('AssetHide', { assetId: hiddenMotionAssetId, userId: auth.user.id }));
    }

    if (sharedLink?.albumId && albumUserIds) {
      const data = { id: sharedLink.albumId, userIds: albumUserIds, recipientIds: albumUserIds };
      promises.push(this.eventRepository.emit('AlbumUpdate', data));
    }

    await Promise.all(promises);
    return { id, status: AssetMediaStatus.CREATED };
  }

  async onCancel(trx: TransactionHandle, assetId: string, path: string): Promise<void> {
    this.logger.log(`Cancelling upload for asset ${assetId}`);
    await Promise.all([this.storageRepository.unlink(path), this.assetUploadRepository.delete(assetId, trx)]);
    await trx.commit();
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
