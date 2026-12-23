import { ControlledTransaction, Kysely, sql } from 'kysely';
import { Writable } from 'node:stream';
import { SyncEntityType, SyncRequestType } from 'src/enum.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { PartnerRepository } from 'src/repositories/partner.repository.js';
import { DB } from 'src/schema/index.js';
import { SyncTestContext } from 'test/medium.factory.js';
import { getKyselyDB, wait } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;
let trx: ControlledTransaction<DB> | undefined;

const setup = async () => {
  const ctx = new SyncTestContext(defaultDatabase);
  const { auth, user } = await ctx.newSyncAuthUser();
  const { user: user2 } = await ctx.newUser();
  return { auth, user, user2, ctx };
};

const openTransaction = async () => {
  await wait(2);
  trx = await defaultDatabase.startTransaction().execute();
  return { trx, trxCtx: new SyncTestContext(trx) };
};

const pick = (response: Array<{ type: string; data: any }>, type: SyncEntityType, key: string) =>
  response.filter((item) => item.type === type).map(({ data }) => data[key]);

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

afterEach(async () => {
  if (trx && !trx.isCommitted) {
    await trx.rollback().execute();
  }
  trx = undefined;
});

describe('open transactions', () => {
  it('should sync an upsert that commits after a newer one was synced', async () => {
    const { auth, user, ctx } = await setup();
    const { trx, trxCtx } = await openTransaction();
    const { asset: slow } = await trxCtx.newAsset({ ownerId: user.id });
    await wait(2);
    const { asset: fast } = await ctx.newAsset({ ownerId: user.id });

    const response = await ctx.syncStream(auth, [SyncRequestType.AssetsV2]);
    expect(pick(response, SyncEntityType.AssetV2, 'id')).toEqual([fast.id]);
    await ctx.syncAckAll(auth, response);
    await trx.commit().execute();

    const newResponse = await ctx.syncStream(auth, [SyncRequestType.AssetsV2]);
    expect(pick(newResponse, SyncEntityType.AssetV2, 'id')).toEqual([slow.id, fast.id]);
    await ctx.syncAckAll(auth, newResponse);
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.AssetsV2]);
  });

  it('should sync a delete that commits after a newer one was synced', async () => {
    const { auth, user, ctx } = await setup();
    const { asset: slow } = await ctx.newAsset({ ownerId: user.id });
    const { asset: fast } = await ctx.newAsset({ ownerId: user.id });
    await ctx.syncAckAll(auth, await ctx.syncStream(auth, [SyncRequestType.AssetsV2]));

    const { trx, trxCtx } = await openTransaction();
    await trxCtx.get(AssetRepository).remove({ id: slow.id });
    await wait(2);
    await ctx.get(AssetRepository).remove({ id: fast.id });

    const response = await ctx.syncStream(auth, [SyncRequestType.AssetsV2]);
    expect(pick(response, SyncEntityType.AssetDeleteV1, 'assetId')).toEqual([fast.id]);
    await ctx.syncAckAll(auth, response);
    await trx.commit().execute();

    const newResponse = await ctx.syncStream(auth, [SyncRequestType.AssetsV2]);
    expect(pick(newResponse, SyncEntityType.AssetDeleteV1, 'assetId')).toEqual([slow.id, fast.id]);
    await ctx.syncAckAll(auth, newResponse);
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.AssetsV2]);
  });

  it('should backfill an album that is shared after a newer one was backfilled', async () => {
    const { auth, user, user2, ctx } = await setup();
    const { asset: slowAsset } = await ctx.newAsset({ ownerId: user2.id });
    const { asset: fastAsset } = await ctx.newAsset({ ownerId: user2.id });
    const { album: slow } = await ctx.newAlbum({ ownerId: user2.id }, [slowAsset.id]);
    const { album: fast } = await ctx.newAlbum({ ownerId: user2.id }, [fastAsset.id]);
    await wait(2);
    const { asset } = await ctx.newAsset({ ownerId: user.id });
    await ctx.newAlbum({ ownerId: user.id }, [asset.id]);
    await ctx.syncAckAll(auth, await ctx.syncStream(auth, [SyncRequestType.AlbumToAssetsV1]));

    const { trx, trxCtx } = await openTransaction();
    await trxCtx.newAlbumUser({ albumId: slow.id, userId: user.id });
    await wait(2);
    await ctx.newAlbumUser({ albumId: fast.id, userId: user.id });

    const response = await ctx.syncStream(auth, [SyncRequestType.AlbumToAssetsV1]);
    expect(pick(response, SyncEntityType.AlbumToAssetBackfillV1, 'assetId')).toEqual([fastAsset.id]);
    await ctx.syncAckAll(auth, response);
    await trx.commit().execute();

    const newResponse = await ctx.syncStream(auth, [SyncRequestType.AlbumToAssetsV1]);
    expect(pick(newResponse, SyncEntityType.AlbumToAssetBackfillV1, 'assetId')).toEqual([slowAsset.id, fastAsset.id]);
    await ctx.syncAckAll(auth, newResponse);
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.AlbumToAssetsV1]);
  });

  it('should backfill a partner that is added after the first sync skipped the backfill', async () => {
    const { auth, user, user2, ctx } = await setup();
    const { user: user3 } = await ctx.newUser();
    const { asset: slowAsset } = await ctx.newAsset({ ownerId: user2.id });
    await wait(2);
    const { asset: fastAsset } = await ctx.newAsset({ ownerId: user3.id });

    const { trx, trxCtx } = await openTransaction();
    await trxCtx.newPartner({ sharedById: user2.id, sharedWithId: user.id });
    await wait(2);
    await ctx.newPartner({ sharedById: user3.id, sharedWithId: user.id });

    const response = await ctx.syncStream(auth, [SyncRequestType.PartnerAssetsV2]);
    expect(pick(response, SyncEntityType.PartnerAssetV2, 'id')).toEqual([fastAsset.id]);
    await ctx.syncAckAll(auth, response);
    await trx.commit().execute();

    const newResponse = await ctx.syncStream(auth, [SyncRequestType.PartnerAssetsV2]);
    expect(pick(newResponse, SyncEntityType.PartnerAssetBackfillV2, 'id')).toEqual([slowAsset.id, fastAsset.id]);
    await ctx.syncAckAll(auth, newResponse);
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.PartnerAssetsV2]);
  });

  it('should sync an album asset update that commits after the asset was synced', async () => {
    const { auth, user2, ctx } = await setup();
    const { asset } = await ctx.newAsset({ ownerId: user2.id, originalFileName: 'before.jpg' });
    const { album } = await ctx.newAlbum({ ownerId: user2.id }, [asset.id]);
    await ctx.newAlbumUser({ albumId: album.id, userId: auth.user.id });

    const { trx, trxCtx } = await openTransaction();
    await trxCtx.get(AssetRepository).update({ id: asset.id, originalFileName: 'after.jpg' });

    const response = await ctx.syncStream(auth, [SyncRequestType.AlbumAssetsV2]);
    expect(pick(response, SyncEntityType.AlbumAssetCreateV2, 'originalFileName')).toEqual(['before.jpg']);
    await ctx.syncAckAll(auth, response);
    await trx.commit().execute();

    const newResponse = await ctx.syncStream(auth, [SyncRequestType.AlbumAssetsV2]);
    expect(pick(newResponse, SyncEntityType.AlbumAssetUpdateV2, 'originalFileName')).toEqual(['after.jpg']);
    await ctx.syncAckAll(auth, newResponse);
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.AlbumAssetsV2]);
  });

  it('should sync an insert that was still waiting when a newer one was synced', async () => {
    const { auth, user, user2, ctx } = await setup();
    const { user: user3 } = await ctx.newUser();
    const { trx } = await openTransaction();
    await sql`select pg_advisory_xact_lock(1)`.execute(trx);
    const insert = sql`
      insert into partner ("sharedById", "sharedWithId", "updateId")
      select ${user2.id}, ${user.id}, stamp.id
      from (select immich_uuid_v7() as id offset 0) as stamp, lateral pg_advisory_xact_lock_shared(1)
    `.execute(defaultDatabase);
    await vi.waitUntil(async () => {
      const { rows } = await sql`select from pg_locks where locktype = 'advisory' and not granted`.execute(
        ctx.database,
      );
      return rows.length > 0;
    });
    await wait(2);
    await ctx.newPartner({ sharedById: user3.id, sharedWithId: user.id });

    const response = await ctx.syncStream(auth, [SyncRequestType.PartnersV1]);
    expect(pick(response, SyncEntityType.PartnerV1, 'sharedById')).toEqual([user3.id]);
    await ctx.syncAckAll(auth, response);
    await trx.commit().execute();
    await insert;

    const newResponse = await ctx.syncStream(auth, [SyncRequestType.PartnersV1]);
    expect(pick(newResponse, SyncEntityType.PartnerV1, 'sharedById')).toEqual([user2.id, user3.id]);
  });

  it('should not replay a delete from before the last ack', async () => {
    const { auth, user, user2, ctx } = await setup();
    const { user: user3 } = await ctx.newUser();
    const { user: user4 } = await ctx.newUser();
    await ctx.newPartner({ sharedById: user2.id, sharedWithId: user.id });
    await ctx.newPartner({ sharedById: user3.id, sharedWithId: user.id });

    const { trx, trxCtx } = await openTransaction();
    await trx.selectFrom('partner').select('sharedById').execute();
    await wait(2);
    await ctx.get(PartnerRepository).remove({ sharedById: user2.id, sharedWithId: user.id });
    await ctx.newPartner({ sharedById: user2.id, sharedWithId: user.id });
    await ctx.syncAckAll(auth, await ctx.syncStream(auth, [SyncRequestType.PartnersV1]));

    await trxCtx.newPartner({ sharedById: user4.id, sharedWithId: user.id });
    await ctx.get(PartnerRepository).remove({ sharedById: user3.id, sharedWithId: user.id });
    await ctx.syncAckAll(auth, await ctx.syncStream(auth, [SyncRequestType.PartnersV1]));

    const response = await ctx.syncStream(auth, [SyncRequestType.PartnersV1]);
    expect(pick(response, SyncEntityType.PartnerDeleteV1, 'sharedById')).toEqual([user3.id]);
  });

  it('should ignore a transaction that has not written anything', async () => {
    const { auth, user, ctx } = await setup();
    const { trx } = await openTransaction();
    await trx.selectFrom('asset').select('id').execute();
    await ctx.newAsset({ ownerId: user.id });

    await ctx.syncAckAll(auth, await ctx.syncStream(auth, [SyncRequestType.AssetsV2]));
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.AssetsV2]);
  });

  it('should ignore the first sync of another session', async () => {
    const { auth, user, user2, ctx } = await setup();
    const { auth: auth2 } = await ctx.newSyncAuthUser();
    await ctx.newAsset({ ownerId: user2.id });
    await ctx.newPartner({ sharedById: user2.id, sharedWithId: auth2.user.id });
    await wait(2);

    const stalled = new Writable({ highWaterMark: 1, write: () => {} });
    const firstSync = ctx.sut.stream(auth2, stalled, { types: [SyncRequestType.PartnerAssetsV2] });
    await vi.waitUntil(() => stalled.writableLength > 0);
    await ctx.newAsset({ ownerId: user.id });

    await ctx.syncAckAll(auth, await ctx.syncStream(auth, [SyncRequestType.AssetsV2]));
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.AssetsV2]);

    stalled.destroy();
    await firstSync;
  });
});
