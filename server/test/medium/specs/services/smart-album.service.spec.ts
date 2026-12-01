import { sql } from 'kysely';
import { randomUUID } from 'node:crypto';
import { AlbumUserRole } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { AlbumUserRepository } from 'src/repositories/album-user.repository.js';
import { AlbumRepository } from 'src/repositories/album.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { AlbumService } from 'src/services/album.service.js';
import { SmartAlbumService } from 'src/services/smart-album.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

describe(SmartAlbumService.name, () => {
  it('revokes rule-managed grants and preserves manual sharing', async () => {
    const database = await getKyselyDB();
    const { sut, ctx } = newMediumService(SmartAlbumService, {
      database,
      real: [AlbumRepository],
      mock: [JobRepository, LoggingRepository],
    });
    ctx.getMock(JobRepository).queue.mockResolvedValue();
    const { sut: albumService } = newMediumService(AlbumService, {
      database,
      real: [AccessRepository, AlbumRepository, AlbumUserRepository],
      mock: [LoggingRepository],
    });
    const { user: owner } = await ctx.newUser();
    const { user: automatic } = await ctx.newUser();
    const { user: manual } = await ctx.newUser();
    const { user: edited } = await ctx.newUser();
    const { asset } = await ctx.newAsset({ ownerId: owner.id });
    const { album } = await ctx.newAlbum({ ownerId: owner.id }, [asset.id]);
    await ctx.newAlbumUser({ albumId: album.id, userId: manual.id, role: AlbumUserRole.Viewer });

    const access = ctx.get(AccessRepository).asset;
    const assetIds = new Set([asset.id]);
    const originalOwners = [owner.id, automatic.id, manual.id, edited.id];
    await sut.upsertRule(album.id, { ownerIds: originalOwners });
    await expect(access.checkAlbumAccess(automatic.id, assetIds)).resolves.toEqual(assetIds);

    await expect(sut.upsertRule(album.id, { ownerIds: [owner.id, randomUUID()] })).rejects.toThrow(
      'violates foreign key constraint',
    );
    await expect(sut.getRule(album.id)).resolves.toMatchObject({ ownerIds: originalOwners });
    await expect(access.checkAlbumAccess(automatic.id, assetIds)).resolves.toEqual(assetIds);

    await albumService.updateUser(factory.auth({ user: { id: owner.id } }), album.id, edited.id, {
      role: AlbumUserRole.Viewer,
    });
    await sut.upsertRule(album.id, { ownerIds: [owner.id] });
    await expect(access.checkAlbumAccess(automatic.id, assetIds)).resolves.toEqual(new Set());
    await expect(access.checkAlbumAccess(manual.id, assetIds)).resolves.toEqual(assetIds);
    await expect(access.checkAlbumAccess(edited.id, assetIds)).resolves.toEqual(assetIds);

    await sut.upsertRule(album.id, { ownerIds: [owner.id, automatic.id] });
    await sut.deleteRule(album.id);
    await expect(sut.getRule(album.id)).resolves.toBeUndefined();
    await expect(access.checkAlbumAccess(automatic.id, assetIds)).resolves.toEqual(new Set());
    await expect(access.checkAlbumAccess(manual.id, assetIds)).resolves.toEqual(assetIds);
    await expect(access.checkAlbumAccess(owner.id, assetIds)).resolves.toEqual(assetIds);

    const memberships = await database
      .selectFrom('album_user')
      .select(['userId', 'role', 'smartAlbumManaged'])
      .where('albumId', '=', album.id)
      .execute();
    expect(memberships).toHaveLength(3);
    expect(memberships).toEqual(
      expect.arrayContaining([
        { userId: owner.id, role: AlbumUserRole.Owner, smartAlbumManaged: false },
        { userId: manual.id, role: AlbumUserRole.Viewer, smartAlbumManaged: false },
        { userId: edited.id, role: AlbumUserRole.Viewer, smartAlbumManaged: false },
      ]),
    );
  });

  it('keeps the previous contents and cover if reconciliation fails, then updates both on retry', async () => {
    const database = await getKyselyDB();
    const { sut, ctx } = newMediumService(SmartAlbumService, {
      database,
      real: [AlbumRepository],
      mock: [EventRepository, JobRepository, LoggingRepository],
    });
    ctx.getMock(JobRepository).queue.mockResolvedValue();
    ctx.getMock(EventRepository).emit.mockResolvedValue();

    const { user: owner } = await ctx.newUser();
    const { asset: oldAsset } = await ctx.newAsset({ ownerId: owner.id, fileCreatedAt: new Date('2026-01-01') });
    const { asset: newAsset } = await ctx.newAsset({ ownerId: owner.id, fileCreatedAt: new Date('2026-09-01') });
    const { album } = await ctx.newAlbum({ ownerId: owner.id, albumThumbnailAssetId: oldAsset.id }, [oldAsset.id]);

    await sut.upsertRule(album.id, { ownerIds: [owner.id], startDate: new Date('2026-09-01') });
    const getContents = () =>
      database.selectFrom('album_asset').select('assetId').where('albumId', '=', album.id).execute();
    const getCover = () =>
      database.selectFrom('album').select('albumThumbnailAssetId').where('id', '=', album.id).executeTakeFirstOrThrow();
    expect(await getContents()).toEqual([{ assetId: oldAsset.id }]);

    await sql`CREATE FUNCTION test_fail_album_asset_delete() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'intentional reconciliation failure'; END;
    $$`.execute(database);
    await sql`CREATE TRIGGER test_fail_album_asset_delete BEFORE DELETE ON album_asset
      FOR EACH ROW EXECUTE FUNCTION test_fail_album_asset_delete()`.execute(database);

    try {
      await expect(sut.handleSync({ id: album.id })).rejects.toThrow('intentional reconciliation failure');
      expect(await getContents()).toEqual([{ assetId: oldAsset.id }]);
      expect(await getCover()).toEqual({ albumThumbnailAssetId: oldAsset.id });
      expect(ctx.getMock(EventRepository).emit).not.toHaveBeenCalled();
    } finally {
      await sql`DROP TRIGGER test_fail_album_asset_delete ON album_asset`.execute(database);
    }

    await sut.handleSync({ id: album.id });
    expect(await getContents()).toEqual([{ assetId: newAsset.id }]);
    expect(await getCover()).toEqual({ albumThumbnailAssetId: newAsset.id });

    await sut.upsertRule(album.id, { ownerIds: [] });
    await sut.handleSync({ id: album.id });
    expect(await getContents()).toEqual([]);
    expect(await getCover()).toEqual({ albumThumbnailAssetId: null });
  });
});
