import { Kysely } from 'kysely';
import { DateTime } from 'luxon';
import { AuthDto } from 'src/dtos/auth.dto.js';
import { defaults } from 'src/dtos/config.dto.js';
import { AssetStatus, AssetVisibility, JobName } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { AssetJobRepository } from 'src/repositories/asset-job.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LibraryRepository } from 'src/repositories/library.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { ResourceRepository } from 'src/repositories/resource.repository.js';
import { StackRepository } from 'src/repositories/stack.repository.js';
import { SystemMetadataRepository } from 'src/repositories/system-metadata.repository.js';
import { TrashRepository } from 'src/repositories/trash.repository.js';
import { UserRepository } from 'src/repositories/user.repository.js';
import { DB } from 'src/schema/index.js';
import { AssetService } from 'src/services/asset.service.js';
import { TrashService } from 'src/services/trash.service.js';
import { MediumTestContext, newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

const options = (database: Kysely<DB>) => ({
  database,
  real: [
    AccessRepository,
    AssetJobRepository,
    AssetRepository,
    ConfigRepository,
    LibraryRepository,
    StackRepository,
    SystemMetadataRepository,
    TrashRepository,
    UserRepository,
  ],
  mock: [EventRepository, JobRepository, LoggingRepository, ResourceRepository],
});

const withMocks = <S extends TrashService | AssetService>({ sut, ctx }: { sut: S; ctx: MediumTestContext }) => {
  ctx.getMock(EventRepository).emit.mockResolvedValue();
  ctx.getMock(JobRepository).queue.mockResolvedValue();
  ctx.getMock(JobRepository).queueAll.mockResolvedValue();
  return { sut, ctx };
};

const setup = () => {
  const { sut, ctx } = withMocks(newMediumService(TrashService, options(defaultDatabase)));
  const { sut: assetService } = withMocks(newMediumService(AssetService, options(defaultDatabase)));
  const trash = (auth: AuthDto, ids: string[]) => assetService.deleteAll(auth, { ids });
  return { sut, ctx, assetService, trash };
};

const setupAssetService = () => {
  const { sut, ctx } = withMocks(newMediumService(AssetService, options(defaultDatabase)));
  const { sut: trashService, ctx: trashCtx } = withMocks(newMediumService(TrashService, options(defaultDatabase)));
  return { sut, ctx, trashService, trashCtx };
};

const getQueuedJobs = (ctx: MediumTestContext) =>
  ctx.getMock(JobRepository).queueAll.mock.calls.flatMap(([jobs]) => jobs);

const isQueued = (ctx: MediumTestContext, id: string) =>
  getQueuedJobs(ctx).some((job) => job.name === JobName.AssetDelete && job.data.id === id);

const newUserAuth = async (ctx: MediumTestContext) => {
  const { user } = await ctx.newUser();
  return { user, auth: factory.auth({ user: { id: user.id } }) };
};

const daysAgo = (days: number) => DateTime.now().minus({ days }).toJSDate();

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe(TrashService.name, () => {
  describe('empty', () => {
    it('should permanently delete only my trashed assets', async () => {
      const { sut, ctx, trash } = setup();
      const { user, auth } = await newUserAuth(ctx);
      const { user: other, auth: otherAuth } = await newUserAuth(ctx);
      const { asset: trashed } = await ctx.newAsset({ ownerId: user.id });
      const { asset: active } = await ctx.newAsset({ ownerId: user.id });
      const { asset: archived } = await ctx.newAsset({ ownerId: user.id, visibility: AssetVisibility.Archive });
      const { asset: locked } = await ctx.newAsset({ ownerId: user.id, visibility: AssetVisibility.Locked });
      const { asset: otherTrashed } = await ctx.newAsset({ ownerId: other.id });
      await trash(auth, [trashed.id]);
      await trash(otherAuth, [otherTrashed.id]);

      await expect(sut.empty(auth)).resolves.toEqual({ count: 1 });

      const assetRepo = ctx.get(AssetRepository);
      await expect(assetRepo.getById(trashed.id)).resolves.toMatchObject({ status: AssetStatus.Deleted });
      for (const { id } of [active, archived, locked]) {
        await expect(assetRepo.getById(id)).resolves.toMatchObject({ status: AssetStatus.Active, deletedAt: null });
      }
      await expect(assetRepo.getById(otherTrashed.id)).resolves.toMatchObject({ status: AssetStatus.Trashed });
    });

    it('should queue the empty trash job', async () => {
      const { sut, ctx, trash } = setup();
      const { user, auth } = await newUserAuth(ctx);
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      await trash(auth, [asset.id]);

      await sut.empty(auth);

      expect(ctx.getMock(JobRepository).queue).toHaveBeenCalledWith({ name: JobName.AssetEmptyTrash, data: {} });
    });

    it('should do nothing when the trash was already emptied', async () => {
      const { sut, ctx, trash } = setup();
      const { user, auth } = await newUserAuth(ctx);
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      await trash(auth, [asset.id]);
      await sut.empty(auth);
      ctx.getMock(JobRepository).queue.mockClear();

      await expect(sut.empty(auth)).resolves.toEqual({ count: 0 });

      expect(ctx.getMock(JobRepository).queue).not.toHaveBeenCalled();
    });
  });

  describe('restore', () => {
    it('should restore only my trashed assets', async () => {
      const { sut, ctx, trash } = setup();
      const { user, auth } = await newUserAuth(ctx);
      const { user: partner, auth: partnerAuth } = await newUserAuth(ctx);
      const { user: albumOwner, auth: albumOwnerAuth } = await newUserAuth(ctx);
      await ctx.newPartner({ sharedById: partner.id, sharedWithId: user.id });
      const { asset: mine } = await ctx.newAsset({ ownerId: user.id });
      const { asset: partnerAsset } = await ctx.newAsset({ ownerId: partner.id });
      const { asset: albumAsset } = await ctx.newAsset({ ownerId: albumOwner.id });
      const { album } = await ctx.newAlbum({ ownerId: albumOwner.id }, [albumAsset.id]);
      await ctx.newAlbumUser({ albumId: album.id, userId: user.id });
      await trash(auth, [mine.id]);
      await trash(partnerAuth, [partnerAsset.id]);
      await trash(albumOwnerAuth, [albumAsset.id]);

      await expect(sut.restore(auth)).resolves.toEqual({ count: 1 });

      const assetRepo = ctx.get(AssetRepository);
      await expect(assetRepo.getById(mine.id)).resolves.toMatchObject({ status: AssetStatus.Active, deletedAt: null });
      for (const { id } of [partnerAsset, albumAsset]) {
        await expect(assetRepo.getById(id)).resolves.toMatchObject({
          status: AssetStatus.Trashed,
          deletedAt: expect.any(Date),
        });
      }
    });

    it('should not bring back permanently deleted assets', async () => {
      const { sut, ctx, assetService } = setup();
      const { user, auth } = await newUserAuth(ctx);
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      await assetService.deleteAll(auth, { ids: [asset.id], force: true });

      await expect(sut.restore(auth)).resolves.toEqual({ count: 0 });

      await expect(ctx.get(AssetRepository).getById(asset.id)).resolves.toMatchObject({ status: AssetStatus.Deleted });
    });

    it('should restore nothing the second time', async () => {
      const { sut, ctx, trash } = setup();
      const { user, auth } = await newUserAuth(ctx);
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      await trash(auth, [asset.id]);
      await sut.restore(auth);

      await expect(sut.restore(auth)).resolves.toEqual({ count: 0 });
    });
  });

  describe('restoreAssets', () => {
    it('should restore only the given assets', async () => {
      const { sut, ctx, trash } = setup();
      const { user, auth } = await newUserAuth(ctx);
      const { asset: asset1 } = await ctx.newAsset({ ownerId: user.id });
      const { asset: asset2 } = await ctx.newAsset({ ownerId: user.id });
      await trash(auth, [asset1.id, asset2.id]);

      await expect(sut.restoreAssets(auth, { ids: [asset1.id] })).resolves.toEqual({ count: 1 });

      const assetRepo = ctx.get(AssetRepository);
      await expect(assetRepo.getById(asset1.id)).resolves.toMatchObject({
        status: AssetStatus.Active,
        deletedAt: null,
      });
      await expect(assetRepo.getById(asset2.id)).resolves.toMatchObject({ status: AssetStatus.Trashed });
    });

    it('should not restore a trashed asset of a partner', async () => {
      const { sut, ctx, trash } = setup();
      const { user, auth } = await newUserAuth(ctx);
      const { user: partner, auth: partnerAuth } = await newUserAuth(ctx);
      await ctx.newPartner({ sharedById: partner.id, sharedWithId: user.id });
      const { asset } = await ctx.newAsset({ ownerId: partner.id });
      await trash(partnerAuth, [asset.id]);

      await expect(sut.restoreAssets(auth, { ids: [asset.id] })).rejects.toThrow('Not found or no asset.delete access');

      await expect(ctx.get(AssetRepository).getById(asset.id)).resolves.toMatchObject({
        status: AssetStatus.Trashed,
      });
    });

    it('should not bring back a permanently deleted asset', async () => {
      const { sut, ctx, assetService } = setup();
      const { user, auth } = await newUserAuth(ctx);
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      await assetService.deleteAll(auth, { ids: [asset.id], force: true });

      await sut.restoreAssets(auth, { ids: [asset.id] });

      await expect(ctx.get(AssetRepository).getById(asset.id)).resolves.toMatchObject({ status: AssetStatus.Deleted });
    });
  });

  describe('handleEmptyTrash', () => {
    it('should queue emptied assets for deletion from disk', async () => {
      const { sut, ctx, trash } = setup();
      const { user, auth } = await newUserAuth(ctx);
      const { asset: emptied } = await ctx.newAsset({ ownerId: user.id });
      const { asset: trashed } = await ctx.newAsset({ ownerId: user.id });
      await trash(auth, [emptied.id]);
      await sut.empty(auth);
      await trash(auth, [trashed.id]);

      await sut.handleEmptyTrash();

      const jobs = getQueuedJobs(ctx);
      expect(jobs).toContainEqual({ name: JobName.AssetDelete, data: { id: emptied.id, deleteOnDisk: true } });
      expect(jobs).not.toContainEqual(expect.objectContaining({ data: expect.objectContaining({ id: trashed.id }) }));
    });
  });
});

describe(AssetService.name, () => {
  describe('deleteAll', () => {
    it('should move assets to the trash', async () => {
      const { sut, ctx } = setupAssetService();
      const { user, auth } = await newUserAuth(ctx);
      const { asset } = await ctx.newAsset({ ownerId: user.id });

      await sut.deleteAll(auth, { ids: [asset.id] });

      await expect(ctx.get(AssetRepository).getById(asset.id)).resolves.toMatchObject({
        status: AssetStatus.Trashed,
        deletedAt: expect.any(Date),
      });
    });

    it('should permanently delete assets with force', async () => {
      const { sut, ctx, trashService, trashCtx } = setupAssetService();
      const { user, auth } = await newUserAuth(ctx);
      const { asset } = await ctx.newAsset({ ownerId: user.id });

      await sut.deleteAll(auth, { ids: [asset.id], force: true });

      await expect(ctx.get(AssetRepository).getById(asset.id)).resolves.toMatchObject({
        status: AssetStatus.Deleted,
        deletedAt: expect.any(Date),
      });
      await trashService.handleEmptyTrash();
      expect(getQueuedJobs(trashCtx)).toContainEqual({
        name: JobName.AssetDelete,
        data: { id: asset.id, deleteOnDisk: true },
      });
    });

    it('should not delete an asset of another user', async () => {
      const { sut, ctx } = setupAssetService();
      const { auth } = await newUserAuth(ctx);
      const { user: other } = await newUserAuth(ctx);
      const { asset } = await ctx.newAsset({ ownerId: other.id });

      await expect(sut.deleteAll(auth, { ids: [asset.id], force: true })).rejects.toThrow(
        'Not found or no asset.delete access',
      );

      await expect(ctx.get(AssetRepository).getById(asset.id)).resolves.toMatchObject({
        status: AssetStatus.Active,
        deletedAt: null,
      });
    });
  });

  describe('handleAssetDeletionCheck', () => {
    it('should only queue assets trashed longer ago than the trash days', async () => {
      const { sut, ctx } = setupAssetService();
      await ctx.updateConfig({ ...defaults, trash: { enabled: true, days: 30 } });
      const { user } = await newUserAuth(ctx);
      const { asset: expired } = await ctx.newAsset({
        ownerId: user.id,
        status: AssetStatus.Trashed,
        deletedAt: daysAgo(31),
      });
      const { asset: recent } = await ctx.newAsset({
        ownerId: user.id,
        status: AssetStatus.Trashed,
        deletedAt: daysAgo(29),
      });

      await sut.handleAssetDeletionCheck();

      expect(isQueued(ctx, expired.id)).toBe(true);
      expect(isQueued(ctx, recent.id)).toBe(false);
    });

    it('should queue every trashed asset when the trash is disabled', async () => {
      const { sut, ctx } = setupAssetService();
      await ctx.updateConfig({ ...defaults, trash: { enabled: false, days: 30 } });
      const { user, auth } = await newUserAuth(ctx);
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      await sut.deleteAll(auth, { ids: [asset.id] });

      await sut.handleAssetDeletionCheck();

      expect(isQueued(ctx, asset.id)).toBe(true);
    });

    it('should not queue a restored asset', async () => {
      const { sut, ctx, trashService } = setupAssetService();
      await ctx.updateConfig({ ...defaults, trash: { enabled: false, days: 30 } });
      const { user, auth } = await newUserAuth(ctx);
      const { asset } = await ctx.newAsset({ ownerId: user.id, status: AssetStatus.Trashed, deletedAt: daysAgo(31) });
      await trashService.restoreAssets(auth, { ids: [asset.id] });

      await sut.handleAssetDeletionCheck();

      expect(isQueued(ctx, asset.id)).toBe(false);
    });
  });

  describe('handleAssetDeletion', () => {
    it('should keep the original of an emptied offline library asset on disk', async () => {
      const { sut, ctx, trashService } = setupAssetService();
      const { user, auth } = await newUserAuth(ctx);
      const library = await ctx.get(LibraryRepository).create({
        name: 'library',
        ownerId: user.id,
        importPaths: ['/library'],
        exclusionPatterns: [],
      });
      const { asset } = await ctx.newAsset({
        ownerId: user.id,
        libraryId: library.id,
        isExternal: true,
        isOffline: true,
        originalPath: '/library/offline.jpg',
      });
      await sut.deleteAll(auth, { ids: [asset.id] });
      await trashService.empty(auth);

      await sut.handleAssetDeletion({ id: asset.id, deleteOnDisk: true });

      expect(ctx.getMock(JobRepository).queue).toHaveBeenCalledWith({ name: JobName.FileDelete, data: { files: [] } });
    });
  });
});
