import { Kysely } from 'kysely';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { StorageCore } from 'src/cores/storage.core.js';
import {
  AssetFileType,
  AssetPathType,
  AssetType,
  AssetVisibility,
  JobStatus,
  StorageFolder,
  SystemMetadataKey,
} from 'src/enum.js';
import { AlbumRepository } from 'src/repositories/album.repository.js';
import { AssetJobRepository } from 'src/repositories/asset-job.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { DatabaseRepository } from 'src/repositories/database.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MoveRepository } from 'src/repositories/move.repository.js';
import { StorageRepository } from 'src/repositories/storage.repository.js';
import { SystemMetadataRepository } from 'src/repositories/system-metadata.repository.js';
import { UserRepository } from 'src/repositories/user.repository.js';
import { DB } from 'src/schema/index.js';
import { StorageTemplateService } from 'src/services/storage-template.service.js';
import { clearConfigCache } from 'src/utils/config.js';
import { MediumTestContext, newMediumService } from 'test/medium.factory.js';
import { mockEnvData } from 'test/repositories/config.repository.mock.js';
import { newUuid } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

let database: Kysely<DB>;
let mediaLocation: string;

const fileContent = Buffer.from('original file contents');

const setup = () => {
  const { sut, ctx } = newMediumService(StorageTemplateService, {
    database,
    real: [
      AlbumRepository,
      AssetJobRepository,
      AssetRepository,
      DatabaseRepository,
      MoveRepository,
      StorageRepository,
      SystemMetadataRepository,
      UserRepository,
    ],
    mock: [ConfigRepository, JobRepository, LoggingRepository],
  });

  ctx.getMock(ConfigRepository).getEnv.mockReturnValue(mockEnvData({}));

  return { sut, ctx };
};

const useTemplate = async (
  sut: StorageTemplateService,
  ctx: MediumTestContext,
  template: string,
  { enabled = true }: { enabled?: boolean } = {},
) => {
  await ctx
    .get(SystemMetadataRepository)
    .set(SystemMetadataKey.SystemConfig, { storageTemplate: { enabled, template } });
  clearConfigCache();
  sut.onConfigInit({ newConfig: await ctx.getConfig({ withCache: false }) });
};

const newUploadedAsset = async (
  ctx: MediumTestContext,
  {
    ownerId,
    originalFileName,
    ...dto
  }: { ownerId: string; originalFileName: string } & Parameters<MediumTestContext['newAsset']>[0],
) => {
  const id = newUuid();
  const originalPath = StorageCore.getNestedPath(
    StorageFolder.Upload,
    ownerId,
    `${id}${extname(originalFileName).toLowerCase()}`,
  );
  await mkdir(dirname(originalPath), { recursive: true });
  await writeFile(originalPath, fileContent);
  const { asset } = await ctx.newAsset({
    id,
    ownerId,
    originalPath,
    originalFileName,
    fileCreatedAt: new Date('2024-06-15T12:00:00.000Z'),
    ...dto,
  });
  await ctx.newExif({ assetId: asset.id, fileSizeInByte: fileContent.length });
  return asset;
};

const getOriginalPath = async (ctx: MediumTestContext, id: string) => {
  const asset = await ctx.get(AssetJobRepository).getForStorageTemplateJob(id, { includeHidden: true });
  return asset?.originalPath;
};

beforeAll(async () => {
  database = await getKyselyDB();
  mediaLocation = await mkdtemp(join(tmpdir(), 'immich-storage-template-'));
  StorageCore.setMediaLocation(mediaLocation);
});

beforeEach(() => {
  StorageCore.reset();
  clearConfigCache();
});

afterAll(async () => {
  await rm(mediaLocation, { recursive: true, force: true });
});

describe(StorageTemplateService.name, () => {
  describe('handleMigrationSingle', () => {
    it('should move the original to the template path', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser({ storageLabel: 'jane' });
      const asset = await newUploadedAsset(ctx, { ownerId: user.id, originalFileName: 'IMG_0001.jpg' });
      await useTemplate(sut, ctx, '{{y}}/{{MM}}/{{filename}}');

      await expect(sut.handleMigrationSingle({ id: asset.id })).resolves.toBe(JobStatus.Success);

      const newPath = `${mediaLocation}/library/jane/2024/06/IMG_0001.jpg`;
      await expect(getOriginalPath(ctx, asset.id)).resolves.toBe(newPath);
      await expect(readFile(newPath)).resolves.toEqual(fileContent);
      expect(existsSync(asset.originalPath!)).toBe(false);
      await expect(ctx.get(MoveRepository).getByEntity(asset.id, AssetPathType.Original)).resolves.toBeUndefined();
    });

    it('should leave the file in place when the template is disabled', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const asset = await newUploadedAsset(ctx, { ownerId: user.id, originalFileName: 'IMG_0001.jpg' });
      await useTemplate(sut, ctx, '{{y}}/{{MM}}/{{filename}}', { enabled: false });

      await expect(sut.handleMigrationSingle({ id: asset.id })).resolves.toBe(JobStatus.Skipped);

      await expect(getOriginalPath(ctx, asset.id)).resolves.toBe(asset.originalPath);
      expect(existsSync(asset.originalPath!)).toBe(true);
    });

    it('should give a second asset with the same name a distinct path', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const first = await newUploadedAsset(ctx, { ownerId: user.id, originalFileName: 'IMG_0001.jpg' });
      const second = await newUploadedAsset(ctx, { ownerId: user.id, originalFileName: 'IMG_0001.jpg' });
      await useTemplate(sut, ctx, '{{y}}/{{filename}}');
      await sut.handleMigrationSingle({ id: first.id });

      await sut.handleMigrationSingle({ id: second.id });

      await expect(getOriginalPath(ctx, first.id)).resolves.toBe(
        `${mediaLocation}/library/${user.id}/2024/IMG_0001.jpg`,
      );
      await expect(getOriginalPath(ctx, second.id)).resolves.toBe(
        `${mediaLocation}/library/${user.id}/2024/IMG_0001+1.jpg`,
      );
      expect(existsSync(`${mediaLocation}/library/${user.id}/2024/IMG_0001+1.jpg`)).toBe(true);
    });

    it('should move a live photo motion part next to its still', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const motion = await newUploadedAsset(ctx, {
        ownerId: user.id,
        originalFileName: 'IMG_0001.MOV',
        type: AssetType.Video,
        visibility: AssetVisibility.Hidden,
      });
      const still = await newUploadedAsset(ctx, {
        ownerId: user.id,
        originalFileName: 'IMG_0001.HEIC',
        livePhotoVideoId: motion.id,
      });
      await useTemplate(sut, ctx, '{{y}}/{{filename}}');

      await expect(sut.handleMigrationSingle({ id: still.id })).resolves.toBe(JobStatus.Success);

      await expect(getOriginalPath(ctx, still.id)).resolves.toBe(
        `${mediaLocation}/library/${user.id}/2024/IMG_0001.heic`,
      );
      await expect(getOriginalPath(ctx, motion.id)).resolves.toBe(
        `${mediaLocation}/library/${user.id}/2024/IMG_0001.mov`,
      );
      expect(existsSync(`${mediaLocation}/library/${user.id}/2024/IMG_0001.mov`)).toBe(true);
      expect(existsSync(motion.originalPath!)).toBe(false);
    });

    it('should put a live photo motion part in the album of its still', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const motion = await newUploadedAsset(ctx, {
        ownerId: user.id,
        originalFileName: 'IMG_0002.MOV',
        type: AssetType.Video,
        visibility: AssetVisibility.Hidden,
      });
      const still = await newUploadedAsset(ctx, {
        ownerId: user.id,
        originalFileName: 'IMG_0002.HEIC',
        livePhotoVideoId: motion.id,
      });
      await ctx.newAlbum({ ownerId: user.id, albumName: 'Trip' }, [still.id]);
      await useTemplate(sut, ctx, '{{#if album}}{{album}}{{else}}Other{{/if}}/{{filename}}');

      await sut.handleMigrationSingle({ id: still.id });

      await expect(getOriginalPath(ctx, motion.id)).resolves.toBe(
        `${mediaLocation}/library/${user.id}/Trip/IMG_0002.mov`,
      );
    });

    it('should name the folder after an album of the owner, not a partner album', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { user: partner } = await ctx.newUser();
      const asset = await newUploadedAsset(ctx, { ownerId: user.id, originalFileName: 'IMG_0001.jpg' });
      await ctx.newAlbum({ ownerId: user.id, albumName: 'Trip' }, [asset.id]);
      await ctx.newAlbum({ ownerId: partner.id, albumName: 'Theirs' }, [asset.id]);
      await useTemplate(sut, ctx, '{{#if album}}{{album}}{{else}}Other{{/if}}/{{filename}}');

      await sut.handleMigrationSingle({ id: asset.id });

      await expect(getOriginalPath(ctx, asset.id)).resolves.toBe(
        `${mediaLocation}/library/${user.id}/Trip/IMG_0001.jpg`,
      );
    });

    it('should move the sidecar with the original', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const asset = await newUploadedAsset(ctx, { ownerId: user.id, originalFileName: 'IMG_0001.jpg' });
      const sidecarPath = `${asset.originalPath}.xmp`;
      await writeFile(sidecarPath, 'sidecar');
      await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Sidecar, path: sidecarPath });
      await useTemplate(sut, ctx, '{{y}}/{{filename}}');

      await sut.handleMigrationSingle({ id: asset.id });

      const newSidecarPath = `${mediaLocation}/library/${user.id}/2024/IMG_0001.jpg.xmp`;
      const moved = await ctx.get(AssetJobRepository).getForStorageTemplateJob(asset.id);
      expect(moved?.files).toEqual([expect.objectContaining({ type: AssetFileType.Sidecar, path: newSidecarPath })]);
      await expect(readFile(newSidecarPath, 'utf8')).resolves.toBe('sidecar');
      expect(existsSync(sidecarPath)).toBe(false);
    });

    it('should keep the file inside the library when exif values contain path separators', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const asset = await newUploadedAsset(ctx, { ownerId: user.id, originalFileName: 'IMG_0001.jpg' });
      await ctx.newExif({ assetId: asset.id, fileSizeInByte: fileContent.length, make: '../../..', model: '/tmp' });
      await useTemplate(sut, ctx, '{{make}}/{{model}}/{{filename}}');

      await sut.handleMigrationSingle({ id: asset.id });

      const newPath = `${mediaLocation}/library/${user.id}/tmp/IMG_0001.jpg`;
      await expect(getOriginalPath(ctx, asset.id)).resolves.toBe(newPath);
      expect(existsSync(newPath)).toBe(true);
    });

    it.each([
      { name: 'an external library asset', isExternal: true, folder: StorageFolder.Upload },
      { name: 'an android motion part', isExternal: false, folder: StorageFolder.EncodedVideo },
    ])('should not move $name', async ({ isExternal, folder }) => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const id = newUuid();
      const originalPath = StorageCore.getNestedPath(folder, user.id, `${id}.mp4`);
      await mkdir(dirname(originalPath), { recursive: true });
      await writeFile(originalPath, fileContent);
      await ctx.newAsset({ id, ownerId: user.id, originalPath, originalFileName: 'VID_0001.mp4', isExternal });
      await ctx.newExif({ assetId: id, fileSizeInByte: fileContent.length });
      await useTemplate(sut, ctx, '{{y}}/{{filename}}');

      await sut.handleMigrationSingle({ id });

      await expect(getOriginalPath(ctx, id)).resolves.toBe(originalPath);
      expect(existsSync(originalPath)).toBe(true);
    });

    it('should finish a move that was interrupted before the rename', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const asset = await newUploadedAsset(ctx, { ownerId: user.id, originalFileName: 'IMG_0001.jpg' });
      await ctx.get(MoveRepository).create({
        entityId: asset.id,
        pathType: AssetPathType.Original,
        oldPath: asset.originalPath!,
        newPath: `${mediaLocation}/library/${user.id}/IMG_0001.jpg`,
      });
      await useTemplate(sut, ctx, '{{y}}/{{filename}}');

      await sut.handleMigrationSingle({ id: asset.id });

      const newPath = `${mediaLocation}/library/${user.id}/2024/IMG_0001.jpg`;
      await expect(getOriginalPath(ctx, asset.id)).resolves.toBe(newPath);
      await expect(readFile(newPath)).resolves.toEqual(fileContent);
      await expect(ctx.get(MoveRepository).getByEntity(asset.id, AssetPathType.Original)).resolves.toBeUndefined();
    });
  });

  describe('handleMigration', () => {
    it('should not rename already moved assets when run again', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const first = await newUploadedAsset(ctx, { ownerId: user.id, originalFileName: 'IMG_0003.jpg' });
      const second = await newUploadedAsset(ctx, { ownerId: user.id, originalFileName: 'IMG_0003.jpg' });
      await useTemplate(sut, ctx, '{{y}}/{{filename}}');
      await sut.handleMigration();

      await expect(sut.handleMigration()).resolves.toBe(JobStatus.Success);

      const paths = new Set([await getOriginalPath(ctx, first.id), await getOriginalPath(ctx, second.id)]);
      expect(paths).toEqual(
        new Set([
          `${mediaLocation}/library/${user.id}/2024/IMG_0003.jpg`,
          `${mediaLocation}/library/${user.id}/2024/IMG_0003+1.jpg`,
        ]),
      );
      expect(existsSync(`${mediaLocation}/library/${user.id}/2024/IMG_0003+2.jpg`)).toBe(false);
    });

    it('should not move a hidden asset on its own', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const hidden = await newUploadedAsset(ctx, {
        ownerId: user.id,
        originalFileName: 'IMG_0004.MOV',
        type: AssetType.Video,
        visibility: AssetVisibility.Hidden,
      });
      await useTemplate(sut, ctx, '{{y}}/{{filename}}');

      await sut.handleMigration();

      await expect(getOriginalPath(ctx, hidden.id)).resolves.toBe(hidden.originalPath);
    });

    it('should drop the move history of an asset that no longer exists', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const asset = await newUploadedAsset(ctx, { ownerId: user.id, originalFileName: 'IMG_0005.jpg' });
      await ctx.get(MoveRepository).create({
        entityId: asset.id,
        pathType: AssetPathType.Original,
        oldPath: asset.originalPath!,
        newPath: `${mediaLocation}/library/${user.id}/IMG_0005.jpg`,
      });
      await ctx.get(AssetRepository).remove(asset);
      await useTemplate(sut, ctx, '{{y}}/{{filename}}');

      await sut.handleMigration();

      await expect(ctx.get(MoveRepository).getByEntity(asset.id, AssetPathType.Original)).resolves.toBeUndefined();
    });
  });

  describe('handleMoveHistoryCleanup', () => {
    it('should drop the move history of a deleted asset', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const asset = await newUploadedAsset(ctx, { ownerId: user.id, originalFileName: 'IMG_0006.jpg' });
      await ctx.get(MoveRepository).create({
        entityId: asset.id,
        pathType: AssetPathType.Original,
        oldPath: asset.originalPath!,
        newPath: `${mediaLocation}/library/${user.id}/IMG_0006.jpg`,
      });

      await sut.handleMoveHistoryCleanup({ assetId: asset.id, userId: user.id });

      await expect(ctx.get(MoveRepository).getByEntity(asset.id, AssetPathType.Original)).resolves.toBeUndefined();
    });
  });
});
