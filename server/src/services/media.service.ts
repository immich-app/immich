import { Injectable } from '@nestjs/common';
import { join } from 'node:path';
import { FACE_THUMBNAIL_SIZE, THUMBNAIL_DECODING_TIER } from 'src/constants.js';
import { ImagePathOptions, StorageCore, ThumbnailPathEntity } from 'src/cores/storage.core.js';
import { AssetFile } from 'src/database.js';
import { OnEvent, OnJob } from 'src/decorators.js';
import { ConfigFFmpegDto, SystemConfig } from 'src/dtos/config.dto.js';
import { AssetEditAction, CropParameters } from 'src/dtos/editing.dto.js';
import {
  AssetFileType,
  AssetType,
  AssetVisibility,
  AudioCodec,
  CQMode,
  ImageFormat,
  ImmichWorker,
  JobName,
  JobStatus,
  QueueName,
  RawExtractedFormat,
  StorageFolder,
  TranscodeHardwareAcceleration,
  TranscodePolicy,
  TranscodeTarget,
  VideoCodec,
  VideoContainer,
} from 'src/enum.js';
import { AssetJobRepository } from 'src/repositories/asset-job.repository.js';
import { BoundingBox } from 'src/repositories/machine-learning.repository.js';
import { EmbeddedImage } from 'src/repositories/media.repository.js';
import { BaseService } from 'src/services/base.service.js';
import type {
  AudioStreamInfo,
  FrameSamplingOptions,
  GenerateThumbnailOptions,
  ImageDimensions,
  JobItem,
  JobOf,
  SampledFrames,
  VideoCodecSWConfig,
  VideoFormat,
  VideoInterfaces,
  VideoStreamInfo,
} from 'src/types.js';
import { getAssetFile, getDimensions } from 'src/utils/asset.util.js';
import { tokenizeForSearch } from 'src/utils/database.js';
import { checkFaceVisibility, checkOcrVisibility } from 'src/utils/editor.js';
import { getMinKeyframeSpacing, hasExpectedCoverage } from 'src/utils/frame-sampling.js';
import { BaseConfig, ThumbnailConfig } from 'src/utils/media.js';
import { mimeTypes } from 'src/utils/mime-types.js';
import { batched, clamp } from 'src/utils/misc.js';
import { getOutputDimensions } from 'src/utils/transform.js';

interface UpsertFileOptions {
  assetId: string;
  type: AssetFileType;
  path: string;
  isEdited: boolean;
  isProgressive: boolean;
  isTransparent: boolean;
}

type FrameSamplingAsset = NonNullable<Awaited<ReturnType<AssetJobRepository['getForFrameSampling']>>>;

type ThumbnailAsset = NonNullable<Awaited<ReturnType<AssetJobRepository['getForGenerateThumbnailJob']>>>;

const EMBEDDED_IMAGE_FORMATS: Record<string, RawExtractedFormat> = {
  JpgFromRaw2: RawExtractedFormat.Jpeg,
  JpgFromRaw: RawExtractedFormat.Jpeg,
  PreviewJXL: RawExtractedFormat.Jxl,
  PreviewImage: RawExtractedFormat.Jpeg,
};

//Raw sensor data
const RAW_PHOTOMETRIC_INTERPRETATIONS: ReadonlySet<number | undefined> = new Set([32_803, 34_892]);

@Injectable()
export class MediaService extends BaseService {
  videoInterfaces: VideoInterfaces = { dri: [], mali: false };

  @OnEvent({ name: 'AppBootstrap', workers: [ImmichWorker.Microservices] })
  async onBootstrap() {
    this.videoInterfaces = await this.storageCore.getVideoInterfaces();
  }

  @OnJob({ name: JobName.AssetGenerateThumbnailsQueueAll, queue: QueueName.ThumbnailGeneration })
  async handleQueueGenerateThumbnails({ force }: JobOf<JobName.AssetGenerateThumbnailsQueueAll>): Promise<JobStatus> {
    const config = await this.getConfig({ withCache: true });

    const isFullsizeEnabled = config.image.fullsize.enabled;
    for await (const assets of batched(
      this.assetJobRepository.streamForThumbnailJob({ force, fullsizeEnabled: isFullsizeEnabled }),
    )) {
      const jobs: JobItem[] = [];
      for (const asset of assets) {
        if (force || !asset.isEdited) {
          jobs.push({ name: JobName.AssetGenerateThumbnails, data: { id: asset.id } });
        }

        if (asset.isEdited) {
          jobs.push({ name: JobName.AssetEditThumbnailGeneration, data: { id: asset.id } });
        }
      }

      await this.jobRepository.queueAll(jobs);
    }

    for await (const people of batched(this.personRepository.getAll(force ? undefined : { thumbnailPath: '' }))) {
      const jobs: JobItem[] = [];
      for (const person of people) {
        const { ownerId, personGroupId } = person;
        if (!person.faceAssetId) {
          const face = await this.personRepository.getRandomFace(personGroupId);
          if (!face) {
            continue;
          }

          await this.personRepository.update({ ownerId, personGroupId, faceAssetId: face.id });
        }

        jobs.push({ name: JobName.PersonGenerateThumbnail, data: { ownerId, personGroupId } });
      }

      await this.jobRepository.queueAll(jobs);
    }

    return JobStatus.Success;
  }

  @OnJob({ name: JobName.FileMigrationQueueAll, queue: QueueName.Migration })
  async handleQueueMigration(): Promise<JobStatus> {
    const { active, waiting } = await this.jobRepository.getJobCounts(QueueName.Migration);
    if (active === 1 && waiting === 0) {
      await this.storageCore.removeEmptyDirs(StorageFolder.Thumbnails);
      await this.storageCore.removeEmptyDirs(StorageFolder.EncodedVideo);
    }

    for await (const assets of batched(this.assetJobRepository.streamForMigrationJob())) {
      await this.jobRepository.queueAll(
        assets.map((asset) => ({ name: JobName.AssetFileMigration, data: { id: asset.id } })),
      );
    }

    for await (const people of batched(this.personRepository.getAll())) {
      await this.jobRepository.queueAll(
        people.map(({ ownerId, personGroupId }) => ({
          name: JobName.PersonFileMigration,
          data: { ownerId, personGroupId },
        })),
      );
    }

    return JobStatus.Success;
  }

  @OnJob({ name: JobName.AssetFileMigration, queue: QueueName.Migration })
  async handleAssetMigration({ id }: JobOf<JobName.AssetFileMigration>): Promise<JobStatus> {
    const { image } = await this.getConfig({ withCache: true });
    const asset = await this.assetJobRepository.getForMigrationJob(id);
    if (!asset) {
      return JobStatus.Failed;
    }

    await this.storageCore.moveAssetImage(asset, AssetFileType.FullSize, image.fullsize.format);
    await this.storageCore.moveAssetImage(asset, AssetFileType.Preview, image.preview.format);
    await this.storageCore.moveAssetImage(asset, AssetFileType.Thumbnail, image.thumbnail.format);
    await this.storageCore.moveAssetVideo(asset);

    return JobStatus.Success;
  }

  @OnJob({ name: JobName.AssetEditThumbnailGeneration, queue: QueueName.Editor })
  async handleAssetEditThumbnailGeneration({ id }: JobOf<JobName.AssetEditThumbnailGeneration>): Promise<JobStatus> {
    const asset = await this.assetJobRepository.getForGenerateThumbnailJob(id);
    const config = await this.getConfig({ withCache: true });

    if (!asset) {
      this.logger.warn(`Thumbnail generation failed for asset ${id}: not found in database or missing metadata`);
      return JobStatus.Failed;
    }

    const generated = await this.generateEditedThumbnails(asset, config);
    await this.syncFiles(
      asset.files.filter((file) => file.isEdited),
      generated?.files ?? [],
    );

    let thumbhash: Buffer | undefined = generated?.thumbhash;
    if (!thumbhash) {
      const original = await this.extractOriginalImage(asset, config.image);
      using bitmap = original.bitmap;
      thumbhash = await this.mediaRepository.generateThumbhash(bitmap, {});
    }

    if (!asset.thumbhash || Buffer.compare(asset.thumbhash, thumbhash) !== 0) {
      await this.assetRepository.update({ id: asset.id, thumbhash });
    }

    const fullsizeDimensions = generated?.fullsizeDimensions ?? getDimensions(asset.exifInfo!);
    await this.assetRepository.update({ id: asset.id, ...fullsizeDimensions });

    return JobStatus.Success;
  }

  @OnJob({ name: JobName.AssetGenerateThumbnails, queue: QueueName.ThumbnailGeneration })
  async handleGenerateThumbnails({ id }: JobOf<JobName.AssetGenerateThumbnails>): Promise<JobStatus> {
    const asset = await this.assetJobRepository.getForGenerateThumbnailJob(id);
    const config = await this.getConfig({ withCache: true });

    if (!asset) {
      this.logger.warn(`Thumbnail generation failed for asset ${id}: not found in database or missing metadata`);
      return JobStatus.Failed;
    }

    if (asset.visibility === AssetVisibility.Hidden) {
      this.logger.verbose(`Thumbnail generation skipped for asset ${id}: not visible`);
      return JobStatus.Skipped;
    }

    let generated: Awaited<ReturnType<MediaService['generateImageThumbnails']>>;
    if (asset.type === AssetType.Video || asset.originalFileName.toLowerCase().endsWith('.gif')) {
      this.logger.verbose(`Thumbnail generation for video ${id} ${asset.originalPath}`);
      generated = await this.generateVideoThumbnails(asset, config);
    } else if (asset.type === AssetType.Image) {
      this.logger.verbose(`Thumbnail generation for image ${id} ${asset.originalPath}`);
      generated = await this.generateImageThumbnails(asset, config);
    } else {
      this.logger.warn(`Skipping thumbnail generation for asset ${id}: ${asset.type} is not an image or video`);
      return JobStatus.Skipped;
    }

    const editedGenerated = await this.generateEditedThumbnails(asset, config);
    if (editedGenerated) {
      generated.files.push(...editedGenerated.files);
    }

    await this.syncFiles(asset.files, generated.files);
    const thumbhash = editedGenerated?.thumbhash || generated.thumbhash;

    if (!asset.thumbhash || Buffer.compare(asset.thumbhash, thumbhash) !== 0) {
      await this.assetRepository.update({ id: asset.id, thumbhash });
    }

    return JobStatus.Success;
  }

  @OnJob({ name: JobName.FrameSamplingQueueAll, queue: QueueName.VideoConversion })
  async handleQueueSampledFrames({ force }: JobOf<JobName.FrameSamplingQueueAll>): Promise<JobStatus> {
    const { frameSampling } = await this.getConfig({ withCache: true });
    if (!frameSampling.enabled) {
      return JobStatus.Skipped;
    }

    for await (const assets of batched(this.assetJobRepository.streamForFrameSampling(force))) {
      await this.jobRepository.queueAll(
        assets.map((asset) => ({ name: JobName.FrameSampling, data: { id: asset.id } })),
      );
    }

    return JobStatus.Success;
  }

  @OnJob({ name: JobName.FrameSampling, queue: QueueName.VideoConversion })
  async handleSampledFrames({ id }: JobOf<JobName.FrameSampling>): Promise<JobStatus> {
    const { frameSampling, ffmpeg } = await this.getConfig({ withCache: true });
    if (!frameSampling.enabled) {
      return JobStatus.Skipped;
    }

    const asset = await this.assetJobRepository.getForFrameSampling(id);
    if (!asset) {
      return JobStatus.Failed;
    }

    const artifactPath = StorageCore.getVideoFrameArtifactPath(asset);
    this.storageCore.ensureFolders(artifactPath);

    const tempDir = await this.storageRepository.mkdtemp(`immich-video-frames-${asset.id}`);
    const playlistPath = join(tempDir, 'frames.m3u8');
    const scoresPath = join(tempDir, 'scores.txt');

    try {
      const overrideConfig: ConfigFFmpegDto = {
        ...ffmpeg,
        targetVideoCodec: VideoCodec.H264,
        targetResolution: String(frameSampling.targetResolution),
        crf: frameSampling.crf,
        cqMode: CQMode.Icq,
        maxBitrate: '0',
      };
      const config = BaseConfig.create(overrideConfig, this.videoInterfaces, { strictGop: true, lowLatency: false });
      const options = {
        inputPath: asset.originalPath,
        segmentFilename: artifactPath,
        playlistFilename: playlistPath,
        scoresFilename: scoresPath,
        frameInterval: frameSampling.frameInterval,
      };

      let result;
      try {
        result = await this.trySampleKeyframes(config, options, asset);
        if (!result) {
          const fullDecodeCommand = config.getFrameSamplingCommand(options, asset.videoStream);
          result = await this.mediaRepository.sampleFrames(fullDecodeCommand, { playlistPath, scoresPath });
        }
      } catch (error) {
        this.logger.error(`Failed to generate video frames for asset ${asset.id}: ${error}`);
        return JobStatus.Failed;
      }

      const { timestampMs, byteOffset, byteSize, intervalChange } = result;
      if (byteOffset.length === 0) {
        this.logger.warn(`No frames extracted for video ${asset.id}`);
        return JobStatus.Failed;
      }

      if (timestampMs.length !== byteOffset.length) {
        this.logger.error(
          `Extracted ${byteOffset.length} frame(s) but ${timestampMs.length} timestamp(s) for video ${asset.id}`,
        );
        return JobStatus.Failed;
      }

      const frames = {
        timestampMs,
        byteOffset,
        byteSize,
        intervalChange: byteOffset.map((_, frameIndex) => intervalChange[frameIndex] ?? 0),
      };

      await this.videoFrameRepository.upsertFrames(asset.id, frames);
      await this.assetRepository.upsertFile({
        assetId: asset.id,
        type: AssetFileType.SampledVideo,
        path: artifactPath,
        isEdited: false,
      });

      this.logger.log(`Extracted ${byteOffset.length} frame(s) for video ${asset.id}`);

      return JobStatus.Success;
    } finally {
      await this.storageRepository.unlinkDir(tempDir, { recursive: true, force: true });
    }
  }

  private async trySampleKeyframes(
    config: VideoCodecSWConfig,
    options: FrameSamplingOptions,
    { id, packets, videoStream }: FrameSamplingAsset,
  ): Promise<SampledFrames | undefined> {
    if (!packets) {
      return;
    }

    const secondsPerTick = videoStream.timeBaseNum / videoStream.timeBase;
    const minKeyframeSpacing = getMinKeyframeSpacing(packets, secondsPerTick, options.frameInterval);
    if (minKeyframeSpacing === undefined) {
      return;
    }

    try {
      const command = config.getFrameSamplingCommand({ ...options, minKeyframeSpacing }, videoStream);
      const result = await this.mediaRepository.sampleFrames(command, {
        playlistPath: options.playlistFilename,
        scoresPath: options.scoresFilename,
      });
      if (hasExpectedCoverage(result.timestampMs, packets.totalDuration * secondsPerTick, options.frameInterval)) {
        return result;
      }
      this.logger.debug(`Keyframes do not cover video ${id}, decoding all frames instead`);
    } catch (error) {
      this.logger.warn(`Failed to sample keyframes for video ${id}, decoding all frames instead: ${error}`);
    }
  }

  private async extractImage(originalPath: string, minSize: number) {
    let images: EmbeddedImage[];
    try {
      images = await this.mediaRepository.getEmbeddedImages(originalPath, Object.keys(EMBEDDED_IMAGE_FORMATS));
    } catch (error) {
      this.logger.debug(`Could not read embedded images from ${originalPath}: ${error}`);
      return null;
    }

    const candidates = await Promise.all(
      images
        .filter(({ photometricInterpretation }) => !RAW_PHOTOMETRIC_INTERPRETATIONS.has(photometricInterpretation))
        .map(async ({ tag, buffer }) => ({
          buffer,
          format: EMBEDDED_IMAGE_FORMATS[tag],
          size: await this.getImageSize(buffer),
        })),
    );

    const best = candidates.filter(({ size }) => size >= minSize).sort((a, b) => b.size - a.size)[0];
    return best ? { buffer: best.buffer, format: best.format } : null;
  }

  private async extractOriginalImage(asset: ThumbnailAsset, image: SystemConfig['image'], useEdits = false) {
    const isExtractEmbedded = image.extractEmbedded && mimeTypes.isRaw(asset.originalFileName);
    const extracted = isExtractEmbedded ? await this.extractImage(asset.originalPath, image.preview.size) : null;
    const isGenerateFullsize =
      ((image.fullsize.enabled || asset.exifInfo.projectionType === 'EQUIRECTANGULAR') &&
        !mimeTypes.isWebSupportedImage(asset.originalPath)) ||
      useEdits;
    const isConvertFullsize =
      isGenerateFullsize && (useEdits || !extracted || !mimeTypes.isWebSupportedImage(` .${extracted.format}`));

    const bitmap = await this.mediaRepository.decodeImage(extracted ? extracted.buffer : asset.originalPath, {
      profile: image.colorspace,
      strict: process.env.IMMICH_PROCESS_INVALID_IMAGES !== 'true',
      size: isConvertFullsize ? undefined : image.preview.size,
      // only specify orientation to extracted images which don't have EXIF orientation data
      // or it can double rotate the image
      orientation: extracted && asset.exifInfo.orientation ? Number(asset.exifInfo.orientation) : undefined,
    });

    return {
      extracted,
      bitmap,
      convertFullsize: isConvertFullsize,
      generateFullsize: isGenerateFullsize,
    };
  }

  private async generateImageThumbnails(asset: ThumbnailAsset, { image }: SystemConfig, useEdits: boolean = false) {
    const original = await this.extractOriginalImage(asset, image, useEdits);
    using bitmap = original.bitmap;
    const { generateFullsize, convertFullsize, extracted } = original;
    const { isTransparent } = bitmap;

    const previewFormat = image.preview.format;
    this.warnOnTransparencyLoss(isTransparent, previewFormat, asset.id);

    const thumbnailFormat = image.thumbnail.format;
    this.warnOnTransparencyLoss(isTransparent, thumbnailFormat, asset.id);

    const previewFile = this.getImageFile(asset, {
      fileType: AssetFileType.Preview,
      format: previewFormat,
      isEdited: useEdits,
      isProgressive: !!image.preview.progressive && previewFormat === ImageFormat.Jpeg,
      isTransparent,
    });
    const thumbnailFile = this.getImageFile(asset, {
      fileType: AssetFileType.Thumbnail,
      format: thumbnailFormat,
      isEdited: useEdits,
      isProgressive: !!image.thumbnail.progressive && thumbnailFormat === ImageFormat.Jpeg,
      isTransparent,
    });
    this.storageCore.ensureFolders(previewFile.path);

    const baseOptions = { edits: useEdits ? asset.edits : [] };
    const thumbnailOptions = {
      ...image.thumbnail,
      ...baseOptions,
      format: thumbnailFormat,
      progressive: !!image.thumbnail.progressive,
      decodingTier: THUMBNAIL_DECODING_TIER,
    };
    const previewOptions = {
      ...image.preview,
      ...baseOptions,
      format: previewFormat,
      progressive: !!image.preview.progressive,
      decodingTier: 0,
    };
    const promises = [
      this.mediaRepository.generateThumbhash(bitmap, baseOptions),
      this.mediaRepository.generateThumbnail(bitmap, thumbnailOptions, thumbnailFile.path),
      this.mediaRepository.generateThumbnail(bitmap, previewOptions, previewFile.path),
    ];

    let fullsizeFile: UpsertFileOptions | undefined;
    if (convertFullsize) {
      const fullsizeFormat = image.fullsize.format;
      this.warnOnTransparencyLoss(isTransparent, fullsizeFormat, asset.id);
      fullsizeFile = this.getImageFile(asset, {
        fileType: AssetFileType.FullSize,
        format: fullsizeFormat,
        isEdited: useEdits,
        isProgressive: !!image.fullsize.progressive && fullsizeFormat === ImageFormat.Jpeg,
        isTransparent,
      });
      const fullsizeOptions = {
        ...baseOptions,
        format: fullsizeFormat,
        quality: image.fullsize.quality,
        progressive: !!image.fullsize.progressive,
        effort: image.fullsize.effort,
        decodingTier: 0,
        size: fullsizeFormat === ImageFormat.Webp ? 16_383 : undefined,
        fit: 'inside' as const,
      };
      promises.push(this.mediaRepository.generateThumbnail(bitmap, fullsizeOptions, fullsizeFile.path));
    } else if (generateFullsize && extracted && extracted.format === RawExtractedFormat.Jpeg) {
      fullsizeFile = this.getImageFile(asset, {
        fileType: AssetFileType.FullSize,
        format: extracted.format,
        isEdited: false,
        isProgressive: !!image.fullsize.progressive && image.fullsize.format === ImageFormat.Jpeg,
        isTransparent,
      });
      await this.storageRepository.createOrOverwriteFile(fullsizeFile.path, extracted.buffer);
      await this.mediaRepository.writeExif({ orientation: asset.exifInfo.orientation }, fullsizeFile.path);
    }

    const outputs = await Promise.all(promises);

    if (asset.exifInfo.projectionType === 'EQUIRECTANGULAR') {
      const promises = [
        this.mediaRepository.copyTagGroup('XMP-GPano', asset.originalPath, previewFile.path),
        fullsizeFile
          ? this.mediaRepository.copyTagGroup('XMP-GPano', asset.originalPath, fullsizeFile.path)
          : Promise.resolve(),
      ];
      await Promise.all(promises);
    }

    const decodedDimensions = { width: bitmap.width, height: bitmap.height };
    const fullsizeDimensions = useEdits ? getOutputDimensions(asset.edits, decodedDimensions) : decodedDimensions;

    return {
      files: fullsizeFile ? [previewFile, thumbnailFile, fullsizeFile] : [previewFile, thumbnailFile],
      thumbhash: outputs[0] as Buffer,
      fullsizeDimensions,
    };
  }

  @OnJob({ name: JobName.PersonGenerateThumbnail, queue: QueueName.ThumbnailGeneration })
  async handleGeneratePersonThumbnail({
    ownerId,
    personGroupId,
  }: JobOf<JobName.PersonGenerateThumbnail>): Promise<JobStatus> {
    const { image } = await this.getConfig({ withCache: true });
    const data = await this.personRepository.getDataForThumbnailGenerationJob({ ownerId, personGroupId });
    if (!data) {
      this.logger.error(`Could not generate person thumbnail for ${personGroupId}: missing data`);
      return JobStatus.Failed;
    }

    const { x1, y1, x2, y2, oldWidth, oldHeight, exifOrientation, previewPath, originalPath, edits } = data;
    const orientationEdits = edits.filter((edit) => edit.action !== AssetEditAction.Crop);
    let inputImage: string | Buffer;
    if (data.type === AssetType.Video) {
      if (!previewPath) {
        this.logger.error(`Could not generate person thumbnail for video ${personGroupId}: missing preview path`);
        return JobStatus.Failed;
      }
      inputImage = previewPath;
    } else if (image.extractEmbedded && mimeTypes.isRaw(originalPath)) {
      const extracted = await this.extractImage(originalPath, image.preview.size);
      inputImage = extracted ? extracted.buffer : originalPath;
    } else {
      inputImage = originalPath;
    }

    using decoded = await this.mediaRepository.decodeImage(inputImage, {
      profile: image.colorspace,
      strict: process.env.IMMICH_PROCESS_INVALID_IMAGES !== 'true',
      // if this is an extracted image, it may not have orientation metadata
      orientation: Buffer.isBuffer(inputImage) && exifOrientation ? Number(exifOrientation) : undefined,
    });

    const thumbnailPath = StorageCore.getPersonThumbnailPath({ ownerId, personGroupId }, image.thumbnail.format);
    this.storageCore.ensureFolders(thumbnailPath);

    const thumbnailOptions: GenerateThumbnailOptions = {
      format: image.thumbnail.format,
      quality: image.thumbnail.quality,
      progressive: !!image.thumbnail.progressive,
      effort: image.thumbnail.effort,
      size: FACE_THUMBNAIL_SIZE,
      edits: [
        {
          action: AssetEditAction.Crop,
          parameters: this.getCrop(
            {
              old: { width: oldWidth, height: oldHeight },
              new: { width: decoded.width, height: decoded.height },
            },
            { x1, y1, x2, y2 },
          ),
        },
        ...orientationEdits,
      ],
      decodingTier: THUMBNAIL_DECODING_TIER,
    };

    await this.mediaRepository.generateThumbnail(decoded, thumbnailOptions, thumbnailPath);
    await this.personRepository.update({ ownerId, personGroupId, thumbnailPath });
    if (data.thumbnailPath && data.thumbnailPath !== thumbnailPath) {
      await this.jobRepository.queue({ name: JobName.FileDelete, data: { files: [data.thumbnailPath] } });
    }

    return JobStatus.Success;
  }

  private getCrop(
    dims: { old: ImageDimensions; new: ImageDimensions },
    { x1, y1, x2, y2 }: BoundingBox,
  ): CropParameters {
    // face bounding boxes can spill outside the image dimensions
    const clampedX1 = clamp(x1, 0, dims.old.width);
    const clampedY1 = clamp(y1, 0, dims.old.height);
    const clampedX2 = clamp(x2, 0, dims.old.width);
    const clampedY2 = clamp(y2, 0, dims.old.height);

    const widthScale = dims.new.width / dims.old.width;
    const heightScale = dims.new.height / dims.old.height;

    const halfWidth = (widthScale * (clampedX2 - clampedX1)) / 2;
    const halfHeight = (heightScale * (clampedY2 - clampedY1)) / 2;

    const middleX = Math.round(widthScale * clampedX1 + halfWidth);
    const middleY = Math.round(heightScale * clampedY1 + halfHeight);

    // zoom out 10%
    const targetHalfSize = Math.floor(Math.max(halfWidth, halfHeight) * 1.1);

    // get the longest distance from the center of the image without overflowing
    const newHalfSize = Math.min(
      middleX - Math.max(0, middleX - targetHalfSize),
      middleY - Math.max(0, middleY - targetHalfSize),
      Math.min(dims.new.width - 1, middleX + targetHalfSize) - middleX,
      Math.min(dims.new.height - 1, middleY + targetHalfSize) - middleY,
    );

    return {
      x: middleX - newHalfSize,
      y: middleY - newHalfSize,
      width: newHalfSize * 2,
      height: newHalfSize * 2,
    };
  }

  private async generateVideoThumbnails(asset: ThumbnailAsset, { ffmpeg, image }: SystemConfig) {
    const { videoStream, format } = asset;
    if (!videoStream || !format) {
      throw new Error(`Missing video metadata for asset ${asset.id}`);
    }

    const previewFile = this.getImageFile(asset, {
      fileType: AssetFileType.Preview,
      format: image.preview.format,
      isEdited: false,
      isProgressive: !!image.preview.progressive && image.preview.format === ImageFormat.Jpeg,
      isTransparent: false,
    });
    const thumbnailFile = this.getImageFile(asset, {
      fileType: AssetFileType.Thumbnail,
      format: image.thumbnail.format,
      isEdited: false,
      isProgressive: !!image.thumbnail.progressive && image.thumbnail.format === ImageFormat.Jpeg,
      isTransparent: false,
    });
    this.storageCore.ensureFolders(previewFile.path);

    const command = ThumbnailConfig.create(ffmpeg).getCommand(TranscodeTarget.Video, videoStream, undefined, format);
    const frame = await this.mediaRepository.getVideoFrame(asset.originalPath, command);
    using bitmap = await this.mediaRepository.decodeImage(frame, {
      profile: image.colorspace,
      strict: process.env.IMMICH_PROCESS_INVALID_IMAGES !== 'true',
      size: image.preview.size,
    });

    const thumbnailOptions = {
      ...image.thumbnail,
      edits: [],
      progressive: !!image.thumbnail.progressive,
      decodingTier: THUMBNAIL_DECODING_TIER,
    };
    const previewOptions = { ...image.preview, edits: [], progressive: !!image.preview.progressive, decodingTier: 0 };
    const [thumbhash] = await Promise.all([
      this.mediaRepository.generateThumbhash(bitmap, {}),
      this.mediaRepository.generateThumbnail(bitmap, thumbnailOptions, thumbnailFile.path),
      this.mediaRepository.generateThumbnail(bitmap, previewOptions, previewFile.path),
    ]);

    return {
      files: [previewFile, thumbnailFile],
      thumbhash,
      fullsizeDimensions: { width: videoStream.width, height: videoStream.height },
    };
  }

  @OnJob({ name: JobName.AssetEncodeVideoQueueAll, queue: QueueName.VideoConversion })
  async handleQueueVideoConversion(job: JobOf<JobName.AssetEncodeVideoQueueAll>): Promise<JobStatus> {
    const { force } = job;

    for await (const assets of batched(this.assetJobRepository.streamForVideoConversion(force))) {
      await this.jobRepository.queueAll(
        assets.map((asset) => ({ name: JobName.AssetEncodeVideo, data: { id: asset.id } })),
      );
    }

    return JobStatus.Success;
  }

  @OnJob({ name: JobName.AssetEncodeVideo, queue: QueueName.VideoConversion })
  async handleVideoConversion({ id }: JobOf<JobName.AssetEncodeVideo>): Promise<JobStatus> {
    const asset = await this.assetJobRepository.getForVideoConversion(id);
    if (!asset) {
      return JobStatus.Failed;
    }

    const input = asset.originalPath;
    const output = StorageCore.getEncodedVideoPath(asset);
    this.storageCore.ensureFolders(output);

    const { videoStream, format } = asset;
    const audioStream = asset.audioStream ?? undefined;
    if (!videoStream || !format) {
      this.logger.warn(`Skipped transcoding for asset ${asset.id}: missing metadata; re-run extraction first`);
      return JobStatus.Failed;
    }
    if (!videoStream.height || !videoStream.width) {
      this.logger.warn(`Skipped transcoding for asset ${asset.id}: no video dimensions`);
      return JobStatus.Failed;
    }

    let { ffmpeg } = await this.getConfig({ withCache: true });
    const target = this.getTranscodeTarget(ffmpeg, videoStream, audioStream);
    if (target === TranscodeTarget.None && !this.isRemuxRequired(ffmpeg, format)) {
      const encodedVideo = getAssetFile(asset.files, AssetFileType.EncodedVideo, { isEdited: false });
      if (encodedVideo) {
        this.logger.log(`Transcoded video exists for asset ${asset.id}, but is no longer required. Deleting...`);
        await this.jobRepository.queue({ name: JobName.FileDelete, data: { files: [encodedVideo.path] } });
        await this.assetRepository.deleteFiles([encodedVideo]);
      } else {
        this.logger.verbose(`Asset ${asset.id} does not require transcoding based on current policy, skipping`);
      }

      return JobStatus.Skipped;
    }

    const command = BaseConfig.create(ffmpeg, this.videoInterfaces).getCommand(target, videoStream, audioStream);
    if (ffmpeg.accel === TranscodeHardwareAcceleration.Disabled) {
      this.logger.log(`Transcoding video ${asset.id} without hardware acceleration`);
    } else {
      this.logger.log(
        `Transcoding video ${asset.id} with ${ffmpeg.accel.toUpperCase()}-accelerated encoding and${ffmpeg.accelDecode ? '' : ' software'} decoding`,
      );
    }

    try {
      await this.mediaRepository.transcode(input, output, command);
    } catch (error: any) {
      this.logger.error(`Error occurred during transcoding: ${error.message}`);
      if (ffmpeg.accel === TranscodeHardwareAcceleration.Disabled) {
        return JobStatus.Failed;
      }

      let isPartialFallbackSuccess = false;
      if (ffmpeg.accelDecode) {
        try {
          this.logger.error(`Retrying with ${ffmpeg.accel.toUpperCase()}-accelerated encoding and software decoding`);
          ffmpeg = { ...ffmpeg, accelDecode: false };
          const command = BaseConfig.create(ffmpeg, this.videoInterfaces).getCommand(target, videoStream, audioStream);
          await this.mediaRepository.transcode(input, output, command);
          isPartialFallbackSuccess = true;
        } catch (error: any) {
          this.logger.error(`Error occurred during transcoding: ${error.message}`);
        }
      }

      if (!isPartialFallbackSuccess) {
        this.logger.error(`Retrying with ${ffmpeg.accel.toUpperCase()} acceleration disabled`);
        ffmpeg = { ...ffmpeg, accel: TranscodeHardwareAcceleration.Disabled };
        const command = BaseConfig.create(ffmpeg, this.videoInterfaces).getCommand(target, videoStream, audioStream);
        await this.mediaRepository.transcode(input, output, command);
      }
    }

    this.logger.log(`Successfully encoded ${asset.id}`);

    await this.assetRepository.upsertFile({
      assetId: asset.id,
      type: AssetFileType.EncodedVideo,
      path: output,
      isEdited: false,
    });

    return JobStatus.Success;
  }

  private getTranscodeTarget(
    config: ConfigFFmpegDto,
    videoStream: VideoStreamInfo,
    audioStream?: AudioStreamInfo,
  ): TranscodeTarget {
    const isAudioTranscodeRequired = this.isAudioTranscodeRequired(config, audioStream);
    const isVideoTranscodeRequired = this.isVideoTranscodeRequired(config, videoStream);

    if (isAudioTranscodeRequired && isVideoTranscodeRequired) {
      return TranscodeTarget.All;
    }

    if (isAudioTranscodeRequired) {
      return TranscodeTarget.Audio;
    }

    if (isVideoTranscodeRequired) {
      return TranscodeTarget.Video;
    }

    return TranscodeTarget.None;
  }

  private isAudioTranscodeRequired(ffmpegConfig: ConfigFFmpegDto, stream?: AudioStreamInfo): boolean {
    if (!stream) {
      return false;
    }

    switch (ffmpegConfig.transcode) {
      case TranscodePolicy.Disabled: {
        return false;
      }
      case TranscodePolicy.All: {
        return true;
      }
      case TranscodePolicy.Required:
      case TranscodePolicy.Optimal:
      case TranscodePolicy.Bitrate: {
        return !ffmpegConfig.acceptedAudioCodecs.includes(stream.codecName as AudioCodec);
      }
      default: {
        throw new Error(`Unsupported transcode policy: ${ffmpegConfig.transcode}`);
      }
    }
  }

  private isVideoTranscodeRequired(ffmpegConfig: ConfigFFmpegDto, stream: VideoStreamInfo): boolean {
    const isScalingEnabled = ffmpegConfig.targetResolution !== 'original';
    const targetRes = Number.parseInt(ffmpegConfig.targetResolution);
    const isLargerThanTargetRes = isScalingEnabled && Math.min(stream.height, stream.width) > targetRes;
    const maxBitrate = this.parseBitrateToBps(ffmpegConfig.maxBitrate);
    const isLargerThanTargetBitrate = maxBitrate > 0 && stream.bitrate > maxBitrate;

    const isTargetVideoCodec = ffmpegConfig.acceptedVideoCodecs.includes(stream.codecName as VideoCodec);
    const isRequired = !isTargetVideoCodec || !stream.pixelFormat.endsWith('420p');

    switch (ffmpegConfig.transcode) {
      case TranscodePolicy.Disabled: {
        return false;
      }
      case TranscodePolicy.All: {
        return true;
      }
      case TranscodePolicy.Required: {
        return isRequired;
      }
      case TranscodePolicy.Optimal: {
        return isRequired || isLargerThanTargetRes;
      }
      case TranscodePolicy.Bitrate: {
        return isRequired || isLargerThanTargetBitrate;
      }
      default: {
        throw new Error(`Unsupported transcode policy: ${ffmpegConfig.transcode}`);
      }
    }
  }

  private isRemuxRequired(
    ffmpegConfig: ConfigFFmpegDto,
    { formatName, formatLongName, isFragmented }: VideoFormat,
  ): boolean {
    if (ffmpegConfig.transcode === TranscodePolicy.Disabled) {
      return false;
    }

    const formatLongNameMapping: Record<string, VideoContainer> = {
      'QuickTime / MOV': VideoContainer.Mov,
      'Matroska / WebM': VideoContainer.Webm,
    };

    const name = (formatLongName ? formatLongNameMapping[formatLongName] : undefined) ?? (formatName as VideoContainer);

    return isFragmented || (name !== VideoContainer.Mp4 && !ffmpegConfig.acceptedContainers.includes(name));
  }

  private parseBitrateToBps(bitrateString: string) {
    const bitrateValue = Number.parseInt(bitrateString);

    if (Number.isNaN(bitrateValue)) {
      this.logger.log(`Maximum bitrate '${bitrateString} is not a number and will be ignored.`);
      return 0;
    }

    if (bitrateString.toLowerCase().endsWith('k')) {
      return bitrateValue * 1000; // Kilobits per second to bits per second
    }
    if (bitrateString.toLowerCase().endsWith('m')) {
      return bitrateValue * 1_000_000; // Megabits per second to bits per second
    }
    return bitrateValue;
  }

  private async getImageSize(image: Buffer) {
    try {
      const { width, height } = await this.mediaRepository.getImageMetadata(image);
      return Math.min(width, height);
    } catch (error) {
      this.logger.debug(`Could not read embedded image dimensions: ${error}`);
      return 0;
    }
  }

  private async syncFiles(
    oldFiles: (AssetFile & { isProgressive: boolean; isTransparent: boolean })[],
    newFiles: UpsertFileOptions[],
  ) {
    const toUpsert: UpsertFileOptions[] = [];
    const pathsToDelete: string[] = [];
    const toDelete = new Set(oldFiles);

    for (const newFile of newFiles) {
      const existingFile = oldFiles.find((file) => file.type === newFile.type && file.isEdited === newFile.isEdited);
      if (existingFile) {
        toDelete.delete(existingFile);
      }

      // upsert new file path
      // eslint-disable-next-line unicorn/prefer-continue
      if (
        existingFile?.path !== newFile.path ||
        existingFile.isProgressive !== newFile.isProgressive ||
        existingFile.isTransparent !== newFile.isTransparent
      ) {
        toUpsert.push(newFile);

        // delete old file from disk
        if (existingFile && existingFile.path !== newFile.path) {
          this.logger.debug(
            `Deleting old ${newFile.type} image for asset ${newFile.assetId} in favor of a replacement`,
          );
          pathsToDelete.push(existingFile.path);
        }
      }
    }

    if (toUpsert.length > 0) {
      await this.assetRepository.upsertFiles(toUpsert);
    }

    if (toDelete.size > 0) {
      const toDeleteArray = [...toDelete];
      for (const file of toDeleteArray) {
        pathsToDelete.push(file.path);
      }
      await this.assetRepository.deleteFiles(toDeleteArray);
    }

    if (pathsToDelete.length > 0) {
      await this.jobRepository.queue({ name: JobName.FileDelete, data: { files: pathsToDelete } });
    }
  }

  private async generateEditedThumbnails(asset: ThumbnailAsset, config: SystemConfig) {
    if (asset.type !== AssetType.Image || (asset.files.length === 0 && asset.edits.length === 0)) {
      return;
    }

    const generated = asset.edits.length > 0 ? await this.generateImageThumbnails(asset, config, true) : undefined;

    const crop = asset.edits.find((e) => e.action === AssetEditAction.Crop);
    const cropBox = crop
      ? {
          x1: crop.parameters.x,
          y1: crop.parameters.y,
          x2: crop.parameters.x + crop.parameters.width,
          y2: crop.parameters.y + crop.parameters.height,
        }
      : undefined;

    const originalDimensions = getDimensions(asset.exifInfo!);
    const assetFaces = await this.personRepository.getFaces(asset.id, { viewingUserId: asset.ownerId });
    const ocrData = await this.ocrRepository.getByAssetId(asset.id, {});

    const faceStatuses = checkFaceVisibility(assetFaces, originalDimensions, cropBox);
    await this.personRepository.updateVisibility(faceStatuses.visible, faceStatuses.hidden);

    const ocrStatuses = checkOcrVisibility(ocrData, originalDimensions, cropBox);
    const searchText = (cropBox ? ocrStatuses.visible : ocrData)
      .flatMap(({ text }) => tokenizeForSearch(text))
      .join(' ');
    await this.ocrRepository.updateOcrVisibilities(asset.id, ocrStatuses.visible, ocrStatuses.hidden, searchText);

    return generated;
  }

  private warnOnTransparencyLoss(isTransparent: boolean, format: ImageFormat, assetId: string) {
    if (isTransparent && format === ImageFormat.Jpeg) {
      this.logger.warn(
        `Asset ${assetId} has transparency but the configured format is ${format} which does not support it, consider using a format that does, such as ${ImageFormat.Webp}`,
      );
    }
  }

  private getImageFile(
    asset: ThumbnailPathEntity,
    options: ImagePathOptions & { isProgressive: boolean; isTransparent: boolean },
  ) {
    const path = StorageCore.getImagePath(asset, options);
    return {
      assetId: asset.id,
      type: options.fileType,
      path,
      isEdited: options.isEdited,
      isProgressive: options.isProgressive,
      isTransparent: options.isTransparent,
    };
  }
}
