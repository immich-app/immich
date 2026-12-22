import express, { NextFunction, Request, Response } from 'express';
import { Kysely } from 'kysely';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { buffer } from 'node:stream/consumers';
import request from 'supertest';
import { StorageCore } from 'src/cores/storage.core.js';
import { AssetFileType, AssetType, JobName, JobStatus } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { AssetFileRepository } from 'src/repositories/asset-file.repository.js';
import { AssetJobRepository } from 'src/repositories/asset-job.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { ConfigRepository, clearEnvCache } from 'src/repositories/config.repository.js';
import { CryptoRepository } from 'src/repositories/crypto.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LibraryRepository } from 'src/repositories/library.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MapRepository } from 'src/repositories/map.repository.js';
import { MediaRepository } from 'src/repositories/media.repository.js';
import { MetadataRepository } from 'src/repositories/metadata.repository.js';
import { OcrRepository } from 'src/repositories/ocr.repository.js';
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
import { newMediumService, testAssetsDir } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB, newRandomImage } from 'test/utils.js';

let database: Kysely<DB>;
let root: string;
let library: string;
let outside: string;
let media: string;
let temporary: string;

const storage = new StorageRepository(LoggingRepository.create());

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
      OcrRepository,
      PersonRepository,
      StackRepository,
      StorageRepository,
      SystemMetadataRepository,
      TagRepository,
      UserRepository,
    ],
    mock: [EventRepository, JobRepository, LoggingRepository, MapRepository, ResourceRepository],
  });
  ctx.getMock(EventRepository).emit.mockResolvedValue();
  ctx.getMock(JobRepository).queue.mockResolvedValue();
  ctx.getMock(JobRepository).queueAll.mockResolvedValue();
  ctx.getMock(MapRepository).reverseGeocode.mockResolvedValue({ country: null, state: null, city: null });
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
  importPaths = [library],
  type = AssetType.Image,
) => {
  const { user } = await ctx.newUser();
  const { id: libraryId } = await ctx
    .get(LibraryRepository)
    .create({ ownerId: user.id, name: 'Library', importPaths, exclusionPatterns: [] });
  const { asset } = await ctx.newAsset({
    ownerId: user.id,
    libraryId,
    originalPath,
    originalFileName: basename(originalPath),
    isExternal: true,
    type,
  });
  return { asset, libraryId, auth: factory.auth({ user }) };
};

const createUpload = async (ctx: Context, ownerId?: string) => {
  const { user } = ownerId ? { user: { id: ownerId } } : await ctx.newUser();
  const originalPath = await createFile(join(media, 'upload', `${factory.uuid()}.jpg`), 'upload');
  const { asset } = await ctx.newAsset({ ownerId: user.id, originalPath });
  return { asset, auth: factory.auth({ user }) };
};

const addSidecar = async (ctx: Context, assetId: string, path: string) => {
  await ctx.newAssetFile({ assetId, type: AssetFileType.Sidecar, path });
  return getSidecar(assetId).then((file) => file!);
};

const getSidecar = (assetId: string) =>
  database
    .selectFrom('asset_file')
    .select(['id', 'path'])
    .where('assetId', '=', assetId)
    .where('type', '=', AssetFileType.Sidecar)
    .executeTakeFirst();

const copyTestAsset = async (name: string, target: string) => {
  await mkdir(dirname(target), { recursive: true });
  await copyFile(resolve(testAssetsDir, name), target);
  return target;
};

const setupWrite = async () => {
  const { sut, ctx } = setup(MetadataService);
  const originalPath = await createFile(join(library, 'album', 'photo.jpg'), 'photo');
  const { asset } = await createLibraryAsset(ctx, originalPath);
  await ctx.newExif({ assetId: asset.id, description: 'edited', lockedProperties: ['description'] });
  const write = () => sut.handleSidecarWrite({ id: asset.id });
  return { ctx, asset, write, sidecarPath: `${originalPath}.xmp` };
};

const getDescription = (assetId: string) =>
  database
    .selectFrom('asset_exif')
    .select(['description', 'latitude'])
    .where('assetId', '=', assetId)
    .executeTakeFirst();

const xmp = (description: string) =>
  `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:description><rdf:Alt><rdf:li xml:lang="x-default">${description}</rdf:li></rdf:Alt></dc:description></rdf:Description></rdf:RDF></x:xmpmeta>`;

const swapFolder = async (folder: string) => {
  await rename(folder, `${folder}-moved`);
  await symlink(outside, folder);
};

const serve = (handler: () => Promise<ImmichFileResponse> | ImmichFileResponse) => {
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
  const { sut: storageService } = setup(StorageService);
  for (const [job] of ctx.getMock(JobRepository).queue.mock.calls) {
    if (job.name === JobName.FileDelete) {
      await storageService.handleDeleteFiles(job.data);
    }
  }
};

const countOpenOutsideOrLibrary = async () => {
  const descriptors = await readdir('/proc/self/fd');
  const targets = await Promise.all(descriptors.map((fd) => realpath(`/proc/self/fd/${fd}`).catch(() => '')));
  return targets.filter((target) => target.startsWith(root)).length;
};

describe('external library file access', () => {
  beforeAll(async () => {
    database = await getKyselyDB();
  });

  beforeEach(async () => {
    root = await mkdtemp(join(await realpath(tmpdir()), 'immich-library-beneath-'));
    library = join(root, 'photos');
    outside = join(root, 'photos2');
    media = join(root, 'media');
    temporary = join(root, 'tmp');
    await Promise.all([library, outside, media, temporary].map((folder) => mkdir(folder)));
    vi.stubEnv('TMPDIR', temporary);
    StorageCore.setMediaLocation(media);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    clearEnvCache();
    const [leftovers, opened] = await Promise.all([readdir(temporary), countOpenOutsideOrLibrary()]);
    await rm(root, { recursive: true, force: true });
    expect({ leftovers, opened }).toEqual({ leftovers: [], opened: 0 });
  });

  describe('download', () => {
    it('should serve an original and close it', async () => {
      const { sut, ctx } = setup(AssetMediaService);
      const originalPath = await createFile(join(library, 'album', 'photo.jpg'), 'photo');
      const { asset, auth } = await createLibraryAsset(ctx, originalPath);

      const response = await serve(() => sut.downloadOriginal(auth, asset.id, {}));

      expect(response.status).toBe(200);
      expect(response.body.toString()).toBe('photo');
      expect(response.headers['content-type']).toBe('image/jpeg');
      expect(response.headers['content-length']).toBe('5');
      await expect(countOpenOutsideOrLibrary()).resolves.toBe(0);
    });

    it('should serve a range of an original', async () => {
      const { sut, ctx } = setup(AssetMediaService);
      const originalPath = await createFile(join(library, 'photo.jpg'), 'photo');
      const { asset, auth } = await createLibraryAsset(ctx, originalPath);

      const response = await serve(() => sut.downloadOriginal(auth, asset.id, {})).set('Range', 'bytes=1-2');

      expect(response.status).toBe(206);
      expect(response.body.toString()).toBe('ho');
    });

    it('should serve an original from an import path that is a symlink', async () => {
      const { sut, ctx } = setup(AssetMediaService);
      const link = join(root, 'link');
      await symlink(library, link);
      const originalPath = await createFile(join(link, 'photo.jpg'), 'photo');
      const { asset, auth } = await createLibraryAsset(ctx, originalPath, [`${link}/`]);

      const response = await serve(() => sut.downloadOriginal(auth, asset.id, {}));

      expect(response.body.toString()).toBe('photo');
    });

    it('should not serve an original that was swapped for a symlink', async () => {
      const { sut, ctx } = setup(AssetMediaService);
      const originalPath = join(library, 'photo.jpg');
      await symlink(await createFile(join(outside, 'secret'), 'secret'), originalPath);
      const { asset, auth } = await createLibraryAsset(ctx, originalPath);

      await expect(sut.downloadOriginal(auth, asset.id, {})).rejects.toMatchObject({ code: 'EXDEV' });

      const response = await serve(() => sut.downloadOriginal(auth, asset.id, {}));
      expect(response.status).toBe(404);
      await expect(countOpenOutsideOrLibrary()).resolves.toBe(0);
    });

    it('should not serve an original whose folder was swapped for a symlink', async () => {
      const { sut, ctx } = setup(AssetMediaService);
      const originalPath = await createFile(join(library, 'album', 'photo.jpg'), 'photo');
      await createFile(join(outside, 'photo.jpg'), 'secret');
      const { asset, auth } = await createLibraryAsset(ctx, originalPath);
      await swapFolder(join(library, 'album'));

      const response = await serve(() => sut.downloadOriginal(auth, asset.id, {}));

      expect(response.status).toBe(404);
    });

    it('should not be affected by a swap after the original was opened', async () => {
      const { sut, ctx } = setup(AssetMediaService);
      const originalPath = await createFile(join(library, 'album', 'photo.jpg'), 'photo');
      await createFile(join(outside, 'photo.jpg'), 'secret');
      const { asset, auth } = await createLibraryAsset(ctx, originalPath);
      const file = await sut.downloadOriginal(auth, asset.id, {});
      await swapFolder(join(library, 'album'));

      const response = await serve(() => file);

      expect(response.body.toString()).toBe('photo');
    });

    it('should not escape through a nested import path', async () => {
      const { sut, ctx } = setup(AssetMediaService);
      const album = join(library, 'album');
      const originalPath = await createFile(join(album, 'photo.jpg'), 'photo');
      await createFile(join(outside, 'photo.jpg'), 'secret');
      const { asset, auth } = await createLibraryAsset(ctx, originalPath, [album, library]);
      await swapFolder(album);

      await expect(sut.downloadOriginal(auth, asset.id, {})).rejects.toMatchObject({ code: 'EXDEV' });
    });

    it('should serve an upload from a symlinked media folder', async () => {
      const { sut, ctx } = setup(AssetMediaService);
      await mkdir(join(root, 'disk'));
      await symlink(join(root, 'disk'), join(media, 'upload'));
      const { asset, auth } = await createUpload(ctx);

      const response = await serve(() => sut.downloadOriginal(auth, asset.id, {}));

      expect(response.body.toString()).toBe('upload');
    });
  });

  describe('deletion', () => {
    it('should delete the files of a library asset, including generated ones', async () => {
      const { ctx } = setup(AssetService);
      const link = join(root, 'link');
      await symlink(library, link);
      const originalPath = await createFile(join(link, 'photo.jpg'), 'photo');
      const sidecar = await createFile(`${originalPath}.xmp`, 'sidecar');
      const thumbnail = await createFile(join(media, 'thumbs', 'thumbnail.webp'), 'thumbnail');
      const { asset } = await createLibraryAsset(ctx, originalPath, [link]);
      await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Sidecar, path: sidecar });
      await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Thumbnail, path: thumbnail });

      await deleteAsset(asset.id);

      for (const path of [originalPath, sidecar, thumbnail]) {
        await expect(lstat(path)).rejects.toThrow('ENOENT');
      }
    });

    it('should not delete through a folder that was swapped for a symlink', async () => {
      const { ctx } = setup(AssetService);
      const originalPath = await createFile(join(library, 'album', 'photo.jpg'), 'photo');
      const sidecar = await createFile(`${originalPath}.xmp`, 'sidecar');
      const { asset } = await createLibraryAsset(ctx, originalPath);
      await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Sidecar, path: sidecar });
      await createFile(join(outside, 'photo.jpg'), 'secret');
      await createFile(join(outside, 'photo.jpg.xmp'), 'secret');
      await swapFolder(join(library, 'album'));

      await deleteAsset(asset.id);

      await expect(readdir(outside)).resolves.toEqual(['photo.jpg', 'photo.jpg.xmp']);
    });

    it('should delete an upload', async () => {
      const { ctx } = setup(AssetService);
      const { asset } = await createUpload(ctx);

      await deleteAsset(asset.id);

      await expect(lstat(asset.originalPath)).rejects.toThrow('ENOENT');
    });
  });

  describe('other downloads', () => {
    it.each(['file', 'folder'])('should not play a video whose %s was swapped for a symlink', async (swap) => {
      const { sut, ctx } = setup(AssetMediaService);
      const originalPath = await createFile(join(library, 'album', 'video.mp4'), 'video');
      const { asset, auth } = await createLibraryAsset(ctx, originalPath, [library], AssetType.Video);
      await expect(serve(() => sut.playbackVideo(auth, asset.id))).resolves.toMatchObject({ status: 200 });

      const secret = await createFile(join(outside, 'video.mp4'), 'secret');
      if (swap === 'folder') {
        await swapFolder(join(library, 'album'));
      } else {
        await rm(originalPath);
        await symlink(secret, originalPath);
      }

      await expect(serve(() => sut.playbackVideo(auth, asset.id))).resolves.toMatchObject({ status: 404 });
    });

    it('should serve the generated video of a library asset', async () => {
      const { sut, ctx } = setup(AssetMediaService);
      const originalPath = await createFile(join(library, 'video.mov'), 'video');
      const { asset, auth } = await createLibraryAsset(ctx, originalPath, [library], AssetType.Video);
      const path = await createFile(join(media, 'encoded-video', 'video.mp4'), 'encoded');
      await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.EncodedVideo, path });

      const response = await serve(() => sut.playbackVideo(auth, asset.id));

      expect(response.body.toString()).toBe('encoded');
    });

    it('should serve a sidecar, but not one that is a symlink', async () => {
      const { sut, ctx } = setup(AssetFileService);
      const originalPath = await createFile(join(library, 'photo.jpg'), 'photo');
      const { asset, auth } = await createLibraryAsset(ctx, originalPath);
      const sidecar = await addSidecar(ctx, asset.id, await createFile(`${originalPath}.xmp`, 'sidecar'));

      const before = await serve(() => sut.download(auth, sidecar.id));
      await rm(sidecar.path);
      await symlink(await createFile(join(outside, 'secret'), 'secret'), sidecar.path);
      const after = await serve(() => sut.download(auth, sidecar.id));

      expect(before.body.toString()).toBe('sidecar');
      expect(after.status).toBe(404);
    });

    it('should leave swapped files out of an archive', async () => {
      const { sut, ctx } = setup(DownloadService);
      const {
        asset: kept,
        auth,
        libraryId,
      } = await createLibraryAsset(ctx, await createFile(join(library, 'kept.jpg'), 'content of kept'));
      const swappedPath = join(library, 'swapped.jpg');
      await symlink(await createFile(join(outside, 'secret'), 'secret'), swappedPath);
      const { asset: swapped } = await ctx.newAsset({
        ownerId: auth.user.id,
        libraryId,
        originalPath: swappedPath,
        originalFileName: 'swapped.jpg',
      });
      const { asset: upload } = await createUpload(ctx, auth.user.id);

      const { stream } = await sut.downloadArchive(auth, { assetIds: [swapped.id, kept.id, upload.id] });
      const archive = await buffer(stream).then((content) => content.toString('latin1'));

      expect(archive).toContain('content of kept');
      expect(archive).toContain('upload');
      expect(archive).not.toContain('secret');
      expect(archive).not.toContain('swapped.jpg');
    });

    it('should close its files when an archive download is aborted', async () => {
      const zip = storage.createZipStream();
      for (const name of ['a.jpg', 'b.jpg']) {
        const path = await createFile(join(library, name), Buffer.alloc(5 * 1024 * 1024));
        zip.addFile(() => storage.open(path, library), name);
      }

      const finalized = zip.finalize();
      await once(zip.stream, 'readable');
      zip.stream.destroy();

      await expect(finalized).resolves.toBeUndefined();
    });
  });

  describe('sidecar copy', () => {
    const onlySidecar = { albums: false, sharedLinks: false, stack: false, favorite: false };

    const setupCopy = async () => {
      const { sut, ctx } = setup(AssetService);
      const originalPath = await createFile(join(library, 'album', 'photo.jpg'), 'photo');
      const { asset, auth } = await createLibraryAsset(ctx, originalPath);
      const { asset: upload } = await createUpload(ctx, auth.user.id);
      const copy = (sourceId: string, targetId: string) => sut.copy(auth, { ...onlySidecar, sourceId, targetId });
      return { ctx, asset, upload, sidecarPath: `${originalPath}.xmp`, copy };
    };

    it('should replace the sidecar of a library asset', async () => {
      const { ctx, asset, upload, sidecarPath, copy } = await setupCopy();
      const previous = await createFile(join(library, 'album', 'photo.xmp'), 'previous');
      await addSidecar(ctx, asset.id, previous);
      await addSidecar(ctx, upload.id, await createFile(`${upload.originalPath}.xmp`, 'copied'));

      await copy(upload.id, asset.id);

      await expect(readFile(sidecarPath, 'utf8')).resolves.toBe('copied');
      await expect(readdir(dirname(sidecarPath))).resolves.toEqual(['photo.jpg', 'photo.jpg.xmp']);
      await expect(getSidecar(asset.id)).resolves.toMatchObject({ path: sidecarPath });
    });

    it('should replace a symlink and keep its target', async () => {
      const { ctx, asset, upload, sidecarPath, copy } = await setupCopy();
      const secret = await createFile(join(outside, 'secret'), 'secret');
      await symlink(secret, sidecarPath);
      await addSidecar(ctx, upload.id, await createFile(`${upload.originalPath}.xmp`, 'copied'));

      await copy(upload.id, asset.id);

      await expect(readFile(secret, 'utf8')).resolves.toBe('secret');
      await expect(readFile(sidecarPath, 'utf8')).resolves.toBe('copied');
    });

    it('should not write through a folder that was swapped for a symlink', async () => {
      const { ctx, asset, upload, copy } = await setupCopy();
      await addSidecar(ctx, upload.id, await createFile(`${upload.originalPath}.xmp`, 'copied'));
      await createFile(join(outside, 'photo.jpg.xmp'), 'secret');
      await swapFolder(join(library, 'album'));

      await expect(copy(upload.id, asset.id)).rejects.toMatchObject({ code: 'EXDEV' });

      await expect(readdir(outside)).resolves.toEqual(['photo.jpg.xmp']);
      await expect(readFile(join(outside, 'photo.jpg.xmp'), 'utf8')).resolves.toBe('secret');
    });

    it('should not read a symlink and keep the sidecar of the target', async () => {
      const { ctx, asset, upload, sidecarPath, copy } = await setupCopy();
      await symlink(await createFile(join(outside, 'secret'), 'secret'), sidecarPath);
      await addSidecar(ctx, asset.id, sidecarPath);
      const kept = await addSidecar(ctx, upload.id, await createFile(`${upload.originalPath}.xmp`, 'kept'));

      await expect(copy(asset.id, upload.id)).rejects.toMatchObject({ code: 'EXDEV' });

      await expect(readFile(kept.path, 'utf8')).resolves.toBe('kept');
    });
  });

  describe('sidecar write', () => {
    it('should create a sidecar', async () => {
      const { asset, write, sidecarPath } = await setupWrite();

      await expect(write()).resolves.toBe(JobStatus.Success);

      await expect(readFile(sidecarPath, 'utf8')).resolves.toContain('edited');
      await expect(readdir(dirname(sidecarPath))).resolves.toEqual(['photo.jpg', 'photo.jpg.xmp']);
      await expect(getSidecar(asset.id)).resolves.toMatchObject({ path: sidecarPath });
    });

    it('should keep the other tags and the permissions of a sidecar', async () => {
      const { ctx, asset, write, sidecarPath } = await setupWrite();
      await copyTestAsset('metadata/xmp/dates/2010.xmp', sidecarPath);
      await chmod(sidecarPath, 0o664);
      await addSidecar(ctx, asset.id, sidecarPath);

      await expect(write()).resolves.toBe(JobStatus.Success);

      const content = await readFile(sidecarPath, 'utf8');
      expect(content).toContain('edited');
      expect(content).toContain('2010');
      const { mode } = await lstat(sidecarPath);
      expect(mode & 0o777).toBe(0o664);
    });

    it('should not write through a folder that was swapped for a symlink', async () => {
      const { write } = await setupWrite();
      await swapFolder(join(library, 'album'));

      await expect(write()).rejects.toMatchObject({ code: 'EXDEV' });

      await expect(readdir(outside)).resolves.toEqual([]);
    });

    it('should not read or replace a symlink', async () => {
      const { ctx, asset, write, sidecarPath } = await setupWrite();
      const secret = await copyTestAsset('metadata/xmp/dates/2010.xmp', join(outside, 'secret.xmp'));
      const content = await readFile(secret, 'utf8');
      await symlink(secret, sidecarPath);
      await addSidecar(ctx, asset.id, sidecarPath);

      await expect(write()).rejects.toMatchObject({ code: 'EXDEV' });

      await expect(readFile(secret, 'utf8')).resolves.toBe(content);
      const stats = await lstat(sidecarPath);
      expect(stats.isSymbolicLink()).toBe(true);
    });

    it('should not write outside when the folder is swapped during the edit', async () => {
      const sidecarPath = await createFile(join(library, 'album', 'photo.jpg.xmp'), 'sidecar');

      const edited = storage.edit(
        sidecarPath,
        async (path) => {
          await writeFile(path, 'edited');
          await swapFolder(join(library, 'album'));
        },
        library,
      );

      await expect(edited).rejects.toMatchObject({ code: 'EXDEV' });
      await expect(readdir(outside)).resolves.toEqual([]);
    });
  });

  describe('sidecar check', () => {
    it.each([
      { name: 'store a file', stored: true, create: (path: string) => createFile(path, 'sidecar') },
      {
        name: 'ignore a symlink that leaves the library',
        stored: false,
        create: async (path: string) => symlink(await createFile(join(outside, 'secret'), 'secret'), path),
      },
      { name: 'ignore a folder', stored: false, create: (path: string) => mkdir(path) },
      { name: 'ignore a named pipe', stored: false, create: (path: string) => execFileSync('mkfifo', [path]) },
    ])('should $name', async ({ stored, create }) => {
      const { sut, ctx } = setup(MetadataService);
      const originalPath = await createFile(join(library, 'photo.jpg'), 'photo');
      const { asset } = await createLibraryAsset(ctx, originalPath);
      await create(`${originalPath}.xmp`);

      await sut.handleSidecarCheck({ id: asset.id });

      const sidecar = await getSidecar(asset.id);
      expect(sidecar?.path).toBe(stored ? `${originalPath}.xmp` : undefined);
    });
  });

  it.each(['ENOSYS', undefined])('should keep a stored sidecar when checking it fails with %s', async (code) => {
    const { sut, ctx } = setup(MetadataService);
    const originalPath = await createFile(join(library, 'photo.jpg'), 'photo');
    const { asset } = await createLibraryAsset(ctx, originalPath);
    const sidecar = await addSidecar(ctx, asset.id, await createFile(`${originalPath}.xmp`, 'sidecar'));
    const error = Object.assign(new Error('unavailable'), { code });
    vi.spyOn(ctx.get(StorageRepository), 'open').mockRejectedValue(error);

    await expect(sut.handleSidecarCheck({ id: asset.id })).rejects.toThrow(error);

    await expect(getSidecar(asset.id)).resolves.toEqual(sidecar);
  });

  describe('metadata extraction', () => {
    it('should read an original and its sidecar, but not a sidecar that is a symlink', async () => {
      const { sut, ctx } = setup(MetadataService);
      const originalPath = await copyTestAsset(
        'metadata/gps-position/thompson-springs.jpg',
        join(library, 'photo.jpg'),
      );
      const { asset } = await createLibraryAsset(ctx, originalPath);
      const sidecar = await addSidecar(ctx, asset.id, `${originalPath}.xmp`);
      await createFile(sidecar.path, xmp('from the library'));
      await sut.handleMetadataExtraction({ id: asset.id });
      const before = await getDescription(asset.id);
      await rm(sidecar.path);
      await symlink(await createFile(join(outside, 'secret.xmp'), xmp('secret')), sidecar.path);
      await sut.handleMetadataExtraction({ id: asset.id });
      const after = await getDescription(asset.id);

      expect(before).toMatchObject({ description: 'from the library', latitude: expect.any(Number) });
      expect(after?.latitude).toBe(before?.latitude);
      expect(after?.description).not.toContain('secret');
    });

    it('should not read an original that was swapped for a symlink', async () => {
      const { sut, ctx } = setup(MetadataService);
      const originalPath = join(library, 'photo.png');
      await symlink(await createFile(join(outside, 'secret.png'), newRandomImage()), originalPath);
      const { asset } = await createLibraryAsset(ctx, originalPath);

      await expect(sut.handleMetadataExtraction({ id: asset.id })).rejects.toMatchObject({ code: 'EXDEV' });
    });

    it.each(['pixel-8a.jpg', 'samsung-one-ui-5.jpg', 'samsung-one-ui-6.heic'])(
      'should extract the video of the motion photo %s',
      async (name) => {
        const { sut, ctx } = setup(MetadataService);
        const originalPath = await copyTestAsset(`formats/motionphoto/${name}`, join(library, name));
        const { asset } = await createLibraryAsset(ctx, originalPath);

        await sut.handleMetadataExtraction({ id: asset.id });

        const { livePhotoVideoId } = await database
          .selectFrom('asset')
          .select('livePhotoVideoId')
          .where('id', '=', asset.id)
          .executeTakeFirstOrThrow();
        expect(livePhotoVideoId).toEqual(expect.any(String));
      },
    );
  });

  describe('thumbnails and video', () => {
    it('should give a RAW file the same thumbnail as an upload', async () => {
      const { sut, ctx } = setup(MediaService);
      const name = 'formats/raw/Ricoh/GR3/Ricoh_GR3-450.DNG';
      const { asset } = await createLibraryAsset(ctx, await copyTestAsset(name, join(library, 'photo.DNG')));
      const { user } = await ctx.newUser();
      const { asset: upload } = await ctx.newAsset({
        ownerId: user.id,
        originalPath: await copyTestAsset(name, join(media, 'upload', 'photo.DNG')),
        originalFileName: 'photo.DNG',
      });

      for (const { id } of [asset, upload]) {
        await ctx.newExif({ assetId: id, description: '' });
        await expect(sut.handleGenerateThumbnails({ id })).resolves.toBe(JobStatus.Success);
      }

      const rows = await database
        .selectFrom('asset')
        .select('thumbhash')
        .where('id', 'in', [asset.id, upload.id])
        .execute();
      expect(rows[0].thumbhash).toEqual(expect.any(Buffer));
      expect(rows[0].thumbhash).toEqual(rows[1].thumbhash);
    }, 60_000);

    it('should not decode an original that was swapped for a symlink', async () => {
      const { sut, ctx } = setup(MediaService);
      const originalPath = join(library, 'photo.png');
      await symlink(await createFile(join(outside, 'secret.png'), newRandomImage()), originalPath);
      const { asset, auth } = await createLibraryAsset(ctx, originalPath);
      await ctx.newExif({ assetId: asset.id, description: '' });
      const { person } = await ctx.newPerson({ ownerId: auth.user.id });
      const { assetFace } = await ctx.newAssetFace({ assetId: asset.id, personGroupId: person.personGroupId });
      await database
        .updateTable('person')
        .set({ faceAssetId: assetFace.id })
        .where('personGroupId', '=', person.personGroupId)
        .execute();

      await expect(sut.handleGenerateThumbnails({ id: asset.id })).rejects.toMatchObject({ code: 'EXDEV' });
      await expect(sut.handleAssetEditThumbnailGeneration({ id: asset.id })).rejects.toMatchObject({ code: 'EXDEV' });
      await expect(
        sut.handleGeneratePersonThumbnail({ ownerId: auth.user.id, personGroupId: person.personGroupId }),
      ).rejects.toMatchObject({ code: 'EXDEV' });
    });

    it('should probe, preview and transcode a video, but not after a swap', async () => {
      const { sut: metadata, ctx } = setup(MetadataService);
      const { sut } = setup(MediaService);
      const originalPath = await copyTestAsset('videos/fragmented.mp4', join(library, 'album', 'video.mp4'));
      const { asset } = await createLibraryAsset(ctx, originalPath, [library], AssetType.Video);
      await metadata.handleMetadataExtraction({ id: asset.id });

      await expect(sut.handleGenerateThumbnails({ id: asset.id })).resolves.toBe(JobStatus.Success);
      await expect(sut.handleVideoConversion({ id: asset.id })).resolves.toBe(JobStatus.Success);

      await copyFile(originalPath, join(outside, 'video.mp4'));
      await swapFolder(join(library, 'album'));
      await expect(sut.handleGenerateThumbnails({ id: asset.id })).rejects.toMatchObject({ code: 'EXDEV' });
      await expect(sut.handleVideoConversion({ id: asset.id })).rejects.toMatchObject({ code: 'EXDEV' });
    });
  });

  describe('import', () => {
    it('should import only the files that are in the library', async () => {
      const { sut, ctx } = setup(LibraryService);
      const { libraryId } = await createLibraryAsset(ctx, await createFile(join(library, 'existing.jpg'), 'existing'));
      const regular = await Promise.all(
        Array.from({ length: 250 }, (_, index) => createFile(join(library, `${index}.jpg`), 'photo')),
      );
      const secret = await createFile(join(outside, 'secret.jpg'), 'secret');
      const swapped = join(library, 'swapped.jpg');
      await symlink(secret, swapped);
      await symlink(outside, join(library, 'album'));

      await sut.handleSyncFiles({
        libraryId,
        paths: [swapped, join(library, 'album', 'secret.jpg'), secret, ...regular],
      });

      const assets = await database
        .selectFrom('asset')
        .select('originalPath')
        .where('libraryId', '=', libraryId)
        .execute();
      const paths = assets.map(({ originalPath }) => originalPath);
      expect(paths.toSorted()).toEqual([join(library, 'existing.jpg'), ...regular].toSorted());
    });
  });

  describe('IMMICH_UNSAFE_SYMLINKS', () => {
    it('should follow symlinks without a root', async () => {
      vi.stubEnv('IMMICH_UNSAFE_SYMLINKS', 'true');
      clearEnvCache();
      const { sut, ctx } = setup(AssetMediaService);
      const { sut: libraryService, ctx: libraryContext } = setup(LibraryService);
      const { sut: metadata, ctx: metadataContext } = setup(MetadataService);
      const contexts = [ctx, libraryContext, metadataContext];
      const spies = contexts.map((context) => vi.spyOn(context.get(StorageRepository), 'open'));
      const originalPath = join(library, 'photo.jpg');
      await symlink(await createFile(join(outside, 'photo.jpg'), 'elsewhere'), originalPath);
      await symlink(outside, join(library, 'album'));
      const { asset, auth, libraryId } = await createLibraryAsset(ctx, originalPath);
      await ctx.newExif({ assetId: asset.id, description: 'edited', lockedProperties: ['description'] });

      const response = await serve(() => sut.downloadOriginal(auth, asset.id, {}));
      await libraryService.handleSyncFiles({ libraryId, paths: [join(library, 'album', 'photo.jpg')] });
      await expect(metadata.handleSidecarWrite({ id: asset.id })).resolves.toBe(JobStatus.Success);
      await deleteAsset(asset.id);

      expect(response.body.toString()).toBe('elsewhere');
      const assets = await database
        .selectFrom('asset')
        .select('originalPath')
        .where('libraryId', '=', libraryId)
        .execute();
      expect(assets).toEqual([{ originalPath: join(library, 'album', 'photo.jpg') }]);
      await expect(readdir(library)).resolves.toEqual(['album']);
      expect(spies.flatMap((spy) => spy.mock.calls).filter(([, root]) => root)).toEqual([]);
    });
  });

  describe('StorageRepository', () => {
    it('should remove a symlink and keep its target', async () => {
      const target = await createFile(join(outside, 'secret'), 'secret');
      await symlink(target, join(library, 'photo.jpg'));

      await storage.unlink(join(library, 'photo.jpg'), library);

      await expect(readdir(library)).resolves.toEqual([]);
      await expect(readFile(target, 'utf8')).resolves.toBe('secret');
    });

    it('should not replace anything when a copy fails', async () => {
      const target = await createFile(join(library, 'photo.jpg.xmp'), 'sidecar');

      await expect(storage.copyFile(join(root, 'missing'), target, library)).rejects.toMatchObject({ code: 'ENOENT' });

      await expect(readdir(library)).resolves.toEqual(['photo.jpg.xmp']);
      await expect(readFile(target, 'utf8')).resolves.toBe('sidecar');
    });

    it('should close an opened file only once', async () => {
      const path = await createFile(join(library, 'photo.jpg'), 'photo');
      const first = await storage.open(path, library);
      first[Symbol.dispose]();
      using second = await storage.open(path, library);
      first[Symbol.dispose]();

      await expect(readFile(second.path, 'utf8')).resolves.toBe('photo');
    });

    it('should ignore a missing file when deleting', async () => {
      await expect(storage.unlink(join(library, 'photo.jpg'), library)).resolves.toBeUndefined();
    });

    it.each([
      { path: () => join(library, 'missing.jpg'), code: 'ENOENT' },
      { path: () => `${library}/../photos2/secret`, code: 'EXDEV' },
      { path: () => join(outside, 'secret'), code: 'EINVAL' },
    ])('should reject with $code', async ({ path, code }) => {
      await createFile(join(outside, 'secret'), 'secret');

      await expect(storage.open(path(), library)).rejects.toMatchObject({ code });
    });

    it('should let exiftool read an opened file after its folder was swapped', async () => {
      const metadata = new MetadataRepository(LoggingRepository.create());
      const originalPath = await createFile(join(library, 'album', 'photo.png'), newRandomImage());
      using opened = await storage.open(originalPath, library);
      await swapFolder(join(library, 'album'));

      await expect(metadata.readTags(opened.path)).resolves.toMatchObject({ FileType: 'PNG' });
      await metadata.teardown();
    });
  });
});
