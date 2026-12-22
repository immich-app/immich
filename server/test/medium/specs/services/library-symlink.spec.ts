import express, { NextFunction, Request, Response } from 'express';
import { Kysely } from 'kysely';
import { once } from 'node:events';
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import request from 'supertest';
import { StorageCore } from 'src/cores/storage.core.js';
import { AssetFileType, AssetType, JobName, JobStatus } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { AssetFileRepository } from 'src/repositories/asset-file.repository.js';
import { AssetJobRepository } from 'src/repositories/asset-job.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { CryptoRepository } from 'src/repositories/crypto.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LibraryRepository } from 'src/repositories/library.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MediaRepository } from 'src/repositories/media.repository.js';
import { MetadataRepository } from 'src/repositories/metadata.repository.js';
import { PersonRepository } from 'src/repositories/person.repository.js';
import { ResourceRepository } from 'src/repositories/resource.repository.js';
import { StackRepository } from 'src/repositories/stack.repository.js';
import { StorageRepository } from 'src/repositories/storage.repository.js';
import { SystemMetadataRepository } from 'src/repositories/system-metadata.repository.js';
import { TagRepository } from 'src/repositories/tag.repository.js';
import { UserRepository } from 'src/repositories/user.repository.js';
import { DB } from 'src/schema/index.js';
import { AssetFileService } from 'src/services/asset-file.service.js';
import { AssetMediaService } from 'src/services/asset-media.service.js';
import { AssetService } from 'src/services/asset.service.js';
import { BaseService } from 'src/services/base.service.js';
import { DownloadService } from 'src/services/download.service.js';
import { LibraryService } from 'src/services/library.service.js';
import { MediaService } from 'src/services/media.service.js';
import { MetadataService } from 'src/services/metadata.service.js';
import { StorageService } from 'src/services/storage.service.js';
import type { ClassConstructor } from 'src/types.js';
import { ImmichFileResponse, sendFile } from 'src/utils/file.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB, newRandomImage } from 'test/utils.js';

const onlySidecar = { albums: false, sharedLinks: false, stack: false, favorite: false };

let database: Kysely<DB>;
let root: string;
let library: string;
let outside: string;
let media: string;

const setup = <S extends ClassConstructor<typeof BaseService>>(Service: S) => {
  const { sut, ctx } = newMediumService(Service, {
    database,
    real: [
      AccessRepository,
      AssetFileRepository,
      AssetJobRepository,
      AssetRepository,
      ConfigRepository,
      CryptoRepository,
      LibraryRepository,
      MediaRepository,
      MetadataRepository,
      PersonRepository,
      StackRepository,
      StorageRepository,
      SystemMetadataRepository,
      TagRepository,
      UserRepository,
    ],
    mock: [EventRepository, JobRepository, LoggingRepository, ResourceRepository],
  });
  ctx.getMock(EventRepository).emit.mockResolvedValue();
  ctx.getMock(JobRepository).queue.mockResolvedValue();
  ctx.getMock(JobRepository).queueAll.mockResolvedValue();
  return { sut, ctx };
};

type Context = ReturnType<typeof setup>['ctx'];

const createFile = async (path: string, content: string | Buffer) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
  return path;
};

const createLibraryAsset = async (
  ctx: Context,
  originalPath: string,
  { importPaths = [library], type = AssetType.Image }: { importPaths?: string[]; type?: AssetType } = {},
) => {
  const { user } = await ctx.newUser();
  const { id: libraryId } = await ctx
    .get(LibraryRepository)
    .create({ ownerId: user.id, name: 'Library', importPaths, exclusionPatterns: [] });
  const { asset } = await ctx.newAsset({ ownerId: user.id, libraryId, originalPath, isExternal: true, type });
  return { asset, auth: factory.auth({ user }), libraryId };
};

const createUpload = async (ctx: Context, ownerId: string, content: string) => {
  const originalPath = await createFile(join(media, 'upload', `${factory.uuid()}.jpg`), content);
  const { asset } = await ctx.newAsset({ ownerId, originalPath });
  return asset;
};

const addSidecar = async (ctx: Context, assetId: string, path: string) => {
  await ctx.newAssetFile({ assetId, type: AssetFileType.Sidecar, path });
  const file = await ctx.database
    .selectFrom('asset_file')
    .select('id')
    .where('assetId', '=', assetId)
    .where('type', '=', AssetFileType.Sidecar)
    .executeTakeFirstOrThrow();
  return file.id;
};

const getSidecarPath = async (ctx: Context, assetId: string) => {
  const file = await ctx.database
    .selectFrom('asset_file')
    .select('path')
    .where('assetId', '=', assetId)
    .where('type', '=', AssetFileType.Sidecar)
    .executeTakeFirst();
  return file?.path;
};

const serve = (handler: () => Promise<ImmichFileResponse>) => {
  const app = express();
  app.get('/', (_: Request, res: Response, next: NextFunction) =>
    sendFile(res, next, handler, LoggingRepository.create()),
  );
  app.use((_error: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(404).end();
  });
  return request(app).get('/').responseType('blob');
};

const deleteAsset = async (assetId: string) => {
  const { sut, ctx } = setup(AssetService);
  await sut.handleAssetDeletion({ id: assetId, deleteOnDisk: true });
  const { sut: storage } = setup(StorageService);
  for (const [job] of ctx.getMock(JobRepository).queue.mock.calls) {
    if (job.name === JobName.FileDelete) {
      await storage.handleDeleteFiles(job.data);
    }
  }
};

const setupCopy = async (originalPath: string) => {
  const { sut, ctx } = setup(AssetService);
  const { asset, auth } = await createLibraryAsset(ctx, originalPath);
  const source = await createUpload(ctx, auth.user.id, 'upload');
  await addSidecar(ctx, source.id, await createFile(join(media, 'upload', 'source.xmp'), 'copied'));
  return { ctx, asset, copy: () => sut.copy(auth, { ...onlySidecar, sourceId: source.id, targetId: asset.id }) };
};

const setupWrite = async (originalPath: string) => {
  const { sut, ctx } = setup(MetadataService);
  const { asset } = await createLibraryAsset(ctx, originalPath);
  await ctx.newExif({ assetId: asset.id, description: 'edited', lockedProperties: ['description'] });
  return () => sut.handleSidecarWrite({ id: asset.id });
};

describe('external library symlinks', () => {
  beforeAll(async () => {
    database = await getKyselyDB();
  });

  beforeEach(async () => {
    root = await mkdtemp(join(await realpath(tmpdir()), 'immich-library-symlink-'));
    library = join(root, 'photos');
    outside = join(root, 'photos2');
    media = join(root, 'media');
    await Promise.all([library, outside, media].map((folder) => mkdir(folder)));
    StorageCore.setMediaLocation(media);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  describe('sidecar copy', () => {
    it('should not write into a folder outside of the library', async () => {
      const originalPath = await createFile(join(library, 'album', 'photo.jpg'), 'photo');
      const { copy } = await setupCopy(originalPath);
      const victim = await createFile(join(outside, 'photo.jpg.xmp'), 'secret');
      await rename(join(library, 'album'), join(library, 'old'));
      await symlink(outside, join(library, 'album'));

      await expect(copy()).rejects.toThrow('outside of its allowed folders');

      await expect(readFile(victim, 'utf8')).resolves.toBe('secret');
      await expect(readdir(outside)).resolves.toEqual(['photo.jpg.xmp']);
    });

    it('should not read a source sidecar outside of the library', async () => {
      const { sut, ctx } = setup(AssetService);
      const originalPath = await createFile(join(library, 'photo.jpg'), 'photo');
      const { asset, auth } = await createLibraryAsset(ctx, originalPath);
      const secret = await createFile(join(outside, 'secret'), 'secret');
      await symlink(secret, `${originalPath}.xmp`);
      await addSidecar(ctx, asset.id, `${originalPath}.xmp`);
      const target = await createUpload(ctx, auth.user.id, 'upload');

      await expect(sut.copy(auth, { ...onlySidecar, sourceId: asset.id, targetId: target.id })).rejects.toThrow(
        'outside of its allowed folders',
      );

      await expect(lstat(`${target.originalPath}.xmp`)).rejects.toThrow('ENOENT');
    });

    it('should replace the previous sidecar of a library asset', async () => {
      const originalPath = await createFile(join(library, 'photo.jpg'), 'photo');
      const previous = await createFile(join(library, 'photo.xmp'), 'previous');
      const { ctx, asset, copy } = await setupCopy(originalPath);
      await addSidecar(ctx, asset.id, previous);

      await copy();

      await expect(readFile(`${originalPath}.xmp`, 'utf8')).resolves.toBe('copied');
      await expect(lstat(previous)).rejects.toThrow('ENOENT');
      await expect(getSidecarPath(ctx, asset.id)).resolves.toBe(`${originalPath}.xmp`);
    });

    it('should copy between uploads in a symlinked media folder', async () => {
      const { sut, ctx } = setup(AssetService);
      const { user } = await ctx.newUser();
      const disk = join(root, 'disk');
      await mkdir(disk);
      await symlink(disk, join(media, 'upload'));
      const source = await createUpload(ctx, user.id, 'source');
      const target = await createUpload(ctx, user.id, 'target');
      await addSidecar(ctx, source.id, await createFile(`${source.originalPath}.xmp`, 'copied'));
      await addSidecar(ctx, target.id, await createFile(`${target.originalPath}.xmp`, 'previous'));

      await sut.copy(factory.auth({ user }), { ...onlySidecar, sourceId: source.id, targetId: target.id });

      await expect(readFile(`${target.originalPath}.xmp`, 'utf8')).resolves.toBe('copied');
    });
  });

  describe('deletion', () => {
    it('should not delete through a folder that was swapped for a symlink', async () => {
      const { ctx } = setup(AssetService);
      const originalPath = await createFile(join(library, 'album', 'photo.jpg'), 'photo');
      const { asset } = await createLibraryAsset(ctx, originalPath);
      await addSidecar(ctx, asset.id, await createFile(`${originalPath}.xmp`, 'sidecar'));
      const victims = [
        await createFile(join(outside, 'photo.jpg'), 'secret'),
        await createFile(join(outside, 'photo.jpg.xmp'), 'secret'),
      ];
      await rename(join(library, 'album'), join(library, 'old'));
      await symlink(outside, join(library, 'album'));

      await deleteAsset(asset.id);

      for (const victim of victims) {
        await expect(readFile(victim, 'utf8')).resolves.toBe('secret');
      }
    });

    it('should delete the files of a library asset, including generated ones', async () => {
      const { ctx } = setup(AssetService);
      const link = join(root, 'link');
      await symlink(library, link);
      const originalPath = await createFile(join(link, 'album', 'photo.jpg'), 'photo');
      const { asset } = await createLibraryAsset(ctx, originalPath, { importPaths: [link] });
      const sidecar = await createFile(`${originalPath}.xmp`, 'sidecar');
      await addSidecar(ctx, asset.id, sidecar);
      const thumbnail = await createFile(join(media, 'thumbs', 'thumbnail.webp'), 'thumbnail');
      await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Thumbnail, path: thumbnail });

      await deleteAsset(asset.id);

      for (const path of [originalPath, sidecar, thumbnail]) {
        await expect(lstat(path)).rejects.toThrow('ENOENT');
      }
    });

    it('should keep the original when its import path was removed from the library', async () => {
      const { ctx } = setup(AssetService);
      const originalPath = await createFile(join(library, 'photo.jpg'), 'photo');
      const { asset } = await createLibraryAsset(ctx, originalPath, { importPaths: [outside] });

      await deleteAsset(asset.id);

      await expect(readFile(originalPath, 'utf8')).resolves.toBe('photo');
    });

    it('should delete an upload', async () => {
      const { ctx } = setup(AssetService);
      const { user } = await ctx.newUser();
      const upload = await createUpload(ctx, user.id, 'upload');

      await deleteAsset(upload.id);

      await expect(lstat(upload.originalPath)).rejects.toThrow('ENOENT');
    });
  });

  describe('sidecar write', () => {
    it('should write a new sidecar next to the original', async () => {
      const originalPath = await createFile(join(library, 'photo.jpg'), 'photo');
      const write = await setupWrite(originalPath);

      await expect(write()).resolves.toBe(JobStatus.Success);

      await expect(readFile(`${originalPath}.xmp`, 'utf8')).resolves.toContain('edited');
    });

    it('should not write into a folder outside of the library', async () => {
      const originalPath = await createFile(join(library, 'album', 'photo.jpg'), 'photo');
      const write = await setupWrite(originalPath);
      await rename(join(library, 'album'), join(library, 'old'));
      await symlink(outside, join(library, 'album'));

      await expect(write()).resolves.toBe(JobStatus.Failed);

      await expect(readdir(outside)).resolves.toEqual([]);
    });
  });

  describe('serving files', () => {
    it('should not serve a symlinked sidecar that is already stored', async () => {
      const { sut, ctx } = setup(AssetFileService);
      const originalPath = await createFile(join(library, 'photo.jpg'), 'photo');
      const { asset, auth } = await createLibraryAsset(ctx, originalPath);
      await symlink(await createFile(join(outside, 'secret'), 'secret'), `${originalPath}.xmp`);
      const fileId = await addSidecar(ctx, asset.id, `${originalPath}.xmp`);

      const { status, body } = await serve(() => sut.download(auth, fileId));

      expect(status).toBe(404);
      expect(body.toString()).not.toContain('secret');
    });

    it('should serve a regular sidecar', async () => {
      const { sut, ctx } = setup(AssetFileService);
      const originalPath = await createFile(join(library, 'photo.jpg'), 'photo');
      const { asset, auth } = await createLibraryAsset(ctx, originalPath);
      const fileId = await addSidecar(ctx, asset.id, await createFile(`${originalPath}.xmp`, 'sidecar'));

      const { status, body } = await serve(() => sut.download(auth, fileId));

      expect(status).toBe(200);
      expect(body.toString()).toBe('sidecar');
    });

    it.each(['file', 'folder'])('should not serve an original after its %s was swapped for a symlink', async (swap) => {
      const { sut, ctx } = setup(AssetMediaService);
      const originalPath = await createFile(join(library, 'album', 'photo.jpg'), 'photo');
      const { asset, auth } = await createLibraryAsset(ctx, originalPath, { type: AssetType.Video });
      const secret = await createFile(join(outside, 'photo.jpg'), 'secret');
      const [target, path] = swap === 'file' ? [secret, originalPath] : [outside, join(library, 'album')];
      await rename(path, join(library, 'old'));
      await symlink(target, path);

      for (const handler of [() => sut.downloadOriginal(auth, asset.id, {}), () => sut.playbackVideo(auth, asset.id)]) {
        const { status, body } = await serve(handler);
        expect(status).toBe(404);
        expect(body.toString()).not.toContain('secret');
      }
    });

    it.each(['folder', 'symlink'])('should serve an original from an import path that is a %s', async (kind) => {
      const { sut, ctx } = setup(AssetMediaService);
      const link = join(root, 'link');
      await symlink(library, link);
      const importPath = kind === 'folder' ? library : link;
      const originalPath = await createFile(join(importPath, 'photo.jpg'), 'photo');
      const { asset, auth } = await createLibraryAsset(ctx, originalPath, { importPaths: [importPath] });

      const { status, body, headers } = await serve(() => sut.downloadOriginal(auth, asset.id, {}));

      expect(status).toBe(200);
      expect(body.toString()).toBe('photo');
      expect(headers['content-type']).toBe('image/jpeg');
    });

    it('should not serve an original when its import path was removed from the library', async () => {
      const { sut, ctx } = setup(AssetMediaService);
      const originalPath = await createFile(join(library, 'photo.jpg'), 'photo');
      const { asset, auth } = await createLibraryAsset(ctx, originalPath, { importPaths: [outside] });

      const { status } = await serve(() => sut.downloadOriginal(auth, asset.id, {}));

      expect(status).toBe(404);
    });

    it('should serve the generated files of a library asset', async () => {
      const { sut, ctx } = setup(AssetMediaService);
      const motionPath = await createFile(join(media, 'encoded-video', 'motion.mp4'), 'motion');
      const { asset, auth } = await createLibraryAsset(ctx, motionPath, { type: AssetType.Video });
      const encoded = await createFile(join(media, 'encoded-video', 'encoded.mp4'), 'encoded');

      const original = await serve(() => sut.playbackVideo(auth, asset.id));
      await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.EncodedVideo, path: encoded });
      const playback = await serve(() => sut.playbackVideo(auth, asset.id));

      expect(original.body.toString()).toBe('motion');
      expect(playback.body.toString()).toBe('encoded');
    });

    it('should serve an upload through a symlinked media folder', async () => {
      const { sut, ctx } = setup(AssetMediaService);
      const { user } = await ctx.newUser();
      const disk = join(root, 'disk');
      await mkdir(disk);
      await symlink(disk, join(media, 'upload'));
      const upload = await createUpload(ctx, user.id, 'upload');

      const { status, body } = await serve(() => sut.downloadOriginal(factory.auth({ user }), upload.id, {}));

      expect(status).toBe(200);
      expect(body.toString()).toBe('upload');
    });
  });

  describe('archive download', () => {
    it('should leave out files outside of the library', async () => {
      const { sut, ctx } = setup(DownloadService);
      const { user } = await ctx.newUser();
      const { id: libraryId } = await ctx
        .get(LibraryRepository)
        .create({ ownerId: user.id, name: 'Library', importPaths: [library], exclusionPatterns: [] });
      const newAsset = async (name: string) => {
        const originalPath = await createFile(join(library, name), `content of ${name}`);
        const { asset } = await ctx.newAsset({ ownerId: user.id, libraryId, originalPath, originalFileName: name });
        return asset;
      };
      const swapped = await newAsset('swapped.jpg');
      const kept = await newAsset('kept.jpg');
      const upload = await createUpload(ctx, user.id, 'content of upload');
      await rm(swapped.originalPath);
      await symlink(await createFile(join(outside, 'secret'), 'secret'), swapped.originalPath);

      const { stream } = await sut.downloadArchive(factory.auth({ user }), {
        assetIds: [swapped.id, kept.id, upload.id],
      });
      const content = await buffer(stream);
      const archive = content.toString('latin1');

      expect(archive).toContain('content of kept.jpg');
      expect(archive).toContain('content of upload');
      expect(archive).not.toContain('secret');
      expect(archive).not.toContain('swapped.jpg');
    });
  });

  describe('archive abort', () => {
    it('should stop reading library files when the download is aborted', async () => {
      const { ctx } = setup(DownloadService);
      const paths = await Promise.all(
        ['a.jpg', 'b.jpg'].map((name) => createFile(join(library, name), Buffer.alloc(5 * 1024 * 1024))),
      );
      const zip = ctx.get(StorageRepository).createZipStream();
      for (const path of paths) {
        zip.addFile(path, basename(path), [library]);
      }

      const finalized = zip.finalize();
      await once(zip.stream, 'readable');
      zip.stream.destroy();

      await expect(finalized).resolves.toBeUndefined();
    });
  });

  describe('background jobs', () => {
    it('should not import a file that became a symlink after the walk', async () => {
      const { sut, ctx } = setup(LibraryService);
      const { libraryId, auth } = await createLibraryAsset(ctx, await createFile(join(library, 'old.jpg'), 'old'));
      const regular = await createFile(join(library, 'regular.jpg'), 'regular');
      const swapped = join(library, 'swapped.jpg');
      await symlink(await createFile(join(outside, 'secret.jpg'), 'secret'), swapped);

      await sut.handleSyncFiles({ libraryId, paths: [swapped, regular] });

      const assets = await ctx.database
        .selectFrom('asset')
        .select('originalPath')
        .where('ownerId', '=', auth.user.id)
        .orderBy('originalPath')
        .execute();
      expect(assets.map(({ originalPath }) => originalPath)).toEqual([join(library, 'old.jpg'), regular]);
    });

    it('should not read a swapped original for metadata or thumbnails', async () => {
      const { sut: metadata, ctx } = setup(MetadataService);
      const { sut: mediaService } = setup(MediaService);
      const secret = await createFile(join(outside, 'secret.png'), newRandomImage());
      const originalPath = join(library, 'photo.png');
      await symlink(secret, originalPath);
      const { asset } = await createLibraryAsset(ctx, originalPath);
      await ctx.newExif({ assetId: asset.id, description: '' });

      await expect(metadata.handleMetadataExtraction({ id: asset.id })).rejects.toThrow('outside of its allowed');
      await expect(mediaService.handleGenerateThumbnails({ id: asset.id })).rejects.toThrow('outside of its allowed');
    });

    it('should generate thumbnails for a regular library file', async () => {
      const { sut, ctx } = setup(MediaService);
      const originalPath = await createFile(join(library, 'photo.png'), newRandomImage());
      const { asset } = await createLibraryAsset(ctx, originalPath);
      await ctx.newExif({ assetId: asset.id, description: '' });

      await expect(sut.handleGenerateThumbnails({ id: asset.id })).resolves.toBe(JobStatus.Success);
    });
  });
});
