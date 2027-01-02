import { Kysely } from 'kysely';
import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import { text } from 'node:stream/consumers';
import { AuthDto } from 'src/dtos/auth.dto.js';
import { SyncEntityType, SyncRequestType } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { ClusterGroupRepository } from 'src/repositories/cluster-group.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { OcrRepository } from 'src/repositories/ocr.repository.js';
import { PersonRepository } from 'src/repositories/person.repository.js';
import { ResourceRepository } from 'src/repositories/resource.repository.js';
import { UserRepository } from 'src/repositories/user.repository.js';
import { DB } from 'src/schema/index.js';
import { ClusterGroupService } from 'src/services/cluster-group.service.js';
import { SyncTestContext, newMediumService } from 'test/medium.factory.js';
import { newUuid } from 'test/small.factory.js';
import { getKyselyDB, wait } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

const V1 = [SyncRequestType.AssetFacesV3, SyncRequestType.PendingResetV1];
const V2 = [SyncRequestType.AssetFacesV3, SyncRequestType.PendingResetV2];

const RESET = {
  type: SyncEntityType.SyncPendingResetV1,
  data: { type: SyncRequestType.AssetFacesV3 },
  ack: expect.stringMatching(/^SyncPendingResetV1\|AssetFacesV3\|/),
};
const COMPLETE = expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 });

const faces = (...faceIds: string[]) =>
  faceIds.map((id) =>
    expect.objectContaining({ type: SyncEntityType.AssetFaceV3, data: expect.objectContaining({ id }) }),
  );

const setup = () => {
  const ctx = new SyncTestContext(defaultDatabase);
  const { sut } = newMediumService(ClusterGroupService, {
    database: defaultDatabase,
    real: [AccessRepository, ClusterGroupRepository, PersonRepository, UserRepository],
    mock: [LoggingRepository, EventRepository, ResourceRepository],
  });

  const newMember = async () => {
    const { auth, user } = await ctx.newSyncAuthUser();
    const { asset } = await ctx.newAsset({ ownerId: user.id });
    const { assetFace } = await ctx.newAssetFace({ assetId: asset.id });
    await wait(2);
    return { auth, faceId: assetFace.id, clusterGroupId: user.clusterGroupId };
  };

  const newSyncedMember = async () => {
    const member = await newMember();
    await ctx.syncAckAll(member.auth, await ctx.syncStream(member.auth, V2));
    return member;
  };

  const join = async (auth: AuthDto, clusterGroupId: string) => {
    const request = await ctx.get(ClusterGroupRepository).createRequest({ clusterGroupId, userId: auth.user.id });
    await sut.acceptRequest(auth, request!.id);
  };

  const newSyncedGroup = async () => {
    const [owner, member] = [await newSyncedMember(), await newSyncedMember()];
    await join(member.auth, owner.clusterGroupId);
    for (const { auth } of [owner, member]) {
      await ctx.syncAckAll(auth, await ctx.syncStream(auth, V2));
    }
    return { owner, member };
  };

  const lockCheckpoints = async (auth: AuthDto) => {
    const trx = await defaultDatabase.startTransaction().execute();
    await trx
      .selectFrom('session_sync_checkpoint')
      .select('type')
      .where('sessionId', '=', auth.session!.id)
      .forUpdate()
      .execute();
    return () => trx.commit().execute();
  };

  const syncDuring = async (auth: AuthDto, change: () => Promise<void>) => {
    await wait(2);
    const response = new PassThrough({ highWaterMark: 1 });
    const stream = ctx.sut.stream(auth, response, { types: V2 });
    await once(response, 'readable');
    await change();
    const lines = await text(response);
    await stream;
    return lines
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  };

  return { ctx, sut, join, lockCheckpoints, newMember, newSyncedMember, newSyncedGroup, syncDuring };
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe(SyncRequestType.PendingResetV2, () => {
  it('should send everyone all faces of the group when a user joins', async () => {
    const { ctx, join, newSyncedMember } = setup();
    const [owner, joiner] = [await newSyncedMember(), await newSyncedMember()];

    await join(joiner.auth, owner.clusterGroupId);

    for (const { auth } of [owner, joiner]) {
      const response = await ctx.syncStream(auth, V2);
      expect(response).toEqual([RESET, ...faces(owner.faceId, joiner.faceId), COMPLETE]);
      await ctx.syncAckAll(auth, response);
      await ctx.assertSyncIsComplete(auth, V2);
    }
  });

  it('should reset the members of the group a user leaves by joining another one', async () => {
    const { ctx, join, newSyncedMember, newSyncedGroup } = setup();
    const { owner, member } = await newSyncedGroup();
    const other = await newSyncedMember();

    await join(member.auth, other.clusterGroupId);

    await expect(ctx.syncStream(owner.auth, V2)).resolves.toEqual([RESET, ...faces(owner.faceId), COMPLETE]);
  });

  it('should send everyone only their own faces when a user leaves', async () => {
    const { ctx, sut, newSyncedGroup } = setup();
    const { owner, member } = await newSyncedGroup();

    await sut.leave(member.auth, owner.clusterGroupId);

    for (const { auth, faceId } of [owner, member]) {
      const response = await ctx.syncStream(auth, V2);
      expect(response).toEqual([RESET, ...faces(faceId), COMPLETE]);
      await ctx.syncAckAll(auth, response);
      await ctx.assertSyncIsComplete(auth, V2);
    }
  });

  it('should reset every session of a member', async () => {
    const { ctx, join, newSyncedMember } = setup();
    const [owner, joiner] = [await newSyncedMember(), await newSyncedMember()];
    const { session } = await ctx.newSession({ userId: owner.auth.user.id });
    const auth = { ...owner.auth, session: { ...owner.auth.session!, id: session.id } };
    await ctx.syncAckAll(auth, await ctx.syncStream(auth, V2));

    await join(joiner.auth, owner.clusterGroupId);
    await ctx.syncAckAll(owner.auth, await ctx.syncStream(owner.auth, V2));

    await expect(ctx.syncStream(auth, V2)).resolves.toEqual([RESET, ...faces(owner.faceId, joiner.faceId), COMPLETE]);
  });

  it('should not send anything to users outside both groups', async () => {
    const { ctx, sut, join, newSyncedMember } = setup();
    const [owner, joiner, outsider] = [await newSyncedMember(), await newSyncedMember(), await newSyncedMember()];

    await join(joiner.auth, owner.clusterGroupId);
    await ctx.assertSyncIsComplete(outsider.auth, V2);

    await sut.leave(joiner.auth, owner.clusterGroupId);
    await ctx.assertSyncIsComplete(outsider.auth, V2);
  });

  it('should keep the reset for a client that only supports PendingResetV1', async () => {
    const { ctx, join, newSyncedMember } = setup();
    const [joiner, owner] = [await newSyncedMember(), await newSyncedMember()];
    await join(joiner.auth, owner.clusterGroupId);
    const { asset } = await ctx.newAsset({ ownerId: owner.auth.user.id });
    const { assetFace } = await ctx.newAssetFace({ assetId: asset.id });

    const response = await ctx.syncStream(owner.auth, V1);

    expect(response).toEqual([...faces(assetFace.id), COMPLETE]);
    await ctx.syncAckAll(owner.auth, response);
    await ctx.assertSyncIsComplete(owner.auth, V1);
    await expect(ctx.syncStream(owner.auth, V2)).resolves.toEqual([
      RESET,
      ...faces(joiner.faceId, owner.faceId, assetFace.id),
      COMPLETE,
    ]);
  });

  it('should send the reset of every type, but only OCR for PendingResetV1', async () => {
    const { ctx, join, newSyncedMember } = setup();
    const [joiner, owner] = [await newSyncedMember(), await newSyncedMember()];
    await join(joiner.auth, owner.clusterGroupId);
    await ctx.get(OcrRepository).deleteAll();
    const data = { type: SyncRequestType.AssetOcrV1 };

    await expect(ctx.syncStream(owner.auth, [...V1, SyncRequestType.AssetOcrV1])).resolves.toEqual([
      { type: SyncEntityType.SyncPendingResetV1, data, ack: 'SyncPendingResetV1|AssetOcrV1' },
      COMPLETE,
    ]);
    await expect(ctx.syncStream(owner.auth, [...V2, SyncRequestType.AssetOcrV1])).resolves.toEqual([
      { type: SyncEntityType.SyncPendingResetV1, data, ack: expect.any(String) },
      RESET,
      ...faces(joiner.faceId, owner.faceId),
      COMPLETE,
    ]);
  });

  it('should send each reset once to a client that asks for both versions', async () => {
    const { ctx, join, newSyncedMember } = setup();
    const [owner, joiner] = [await newSyncedMember(), await newSyncedMember()];
    await join(joiner.auth, owner.clusterGroupId);
    await ctx.get(OcrRepository).deleteAll();

    const response = await ctx.syncStream(owner.auth, [...V1, ...V2, SyncRequestType.AssetOcrV1]);

    expect(response).toEqual([
      {
        type: SyncEntityType.SyncPendingResetV1,
        data: { type: SyncRequestType.AssetOcrV1 },
        ack: expect.stringMatching(/^SyncPendingResetV1\|AssetOcrV1\|/),
      },
      RESET,
      ...faces(owner.faceId, joiner.faceId),
      COMPLETE,
    ]);
  });

  it('should keep the reset for a client that does not sync faces', async () => {
    const { ctx, join, newSyncedMember } = setup();
    const [owner, joiner] = [await newSyncedMember(), await newSyncedMember()];
    await join(joiner.auth, owner.clusterGroupId);

    await ctx.assertSyncIsComplete(owner.auth, [SyncRequestType.PendingResetV2]);

    await expect(ctx.syncStream(owner.auth, V2)).resolves.toEqual([
      RESET,
      ...faces(owner.faceId, joiner.faceId),
      COMPLETE,
    ]);
  });

  it('should send all faces again when only the reset was acked', async () => {
    const { ctx, join, newSyncedMember } = setup();
    const [owner, joiner] = [await newSyncedMember(), await newSyncedMember()];
    await join(joiner.auth, owner.clusterGroupId);
    const [reset] = await ctx.syncStream(owner.auth, V2);

    await ctx.syncAckAll(owner.auth, [reset]);

    await expect(ctx.syncStream(owner.auth, V2)).resolves.toEqual([...faces(owner.faceId, joiner.faceId), COMPLETE]);
  });

  it('should reset a first sync that is acked after the group changed', async () => {
    const { ctx, join, newMember } = setup();
    const [owner, joiner] = [await newMember(), await newMember()];
    const response = await ctx.syncStream(owner.auth, V2);
    await join(joiner.auth, owner.clusterGroupId);

    await ctx.syncAckAll(owner.auth, response);

    await expect(ctx.syncStream(owner.auth, V2)).resolves.toEqual([
      RESET,
      ...faces(owner.faceId, joiner.faceId),
      COMPLETE,
    ]);
  });

  it('should reset after a stream that was open while the group changed', async () => {
    const { ctx, join, newMember, syncDuring } = setup();
    const [owner, joiner] = [await newMember(), await newMember()];

    const response = await syncDuring(owner.auth, () => join(joiner.auth, owner.clusterGroupId));

    expect(response).toEqual([...faces(owner.faceId), COMPLETE]);
    await ctx.syncAckAll(owner.auth, response);
    await expect(ctx.syncStream(owner.auth, V2)).resolves.toEqual([
      RESET,
      ...faces(owner.faceId, joiner.faceId),
      COMPLETE,
    ]);
  });

  it('should reset again when the group changed while the stream was sending a reset', async () => {
    const { ctx, join, newSyncedMember, syncDuring } = setup();
    const [owner, first, second] = [await newSyncedMember(), await newSyncedMember(), await newSyncedMember()];
    await join(first.auth, owner.clusterGroupId);

    const response = await syncDuring(owner.auth, () => join(second.auth, owner.clusterGroupId));

    expect(response).toEqual([RESET, ...faces(owner.faceId, first.faceId), COMPLETE]);
    await ctx.syncAckAll(owner.auth, response);
    await expect(ctx.syncStream(owner.auth, V2)).resolves.toEqual([
      RESET,
      ...faces(owner.faceId, first.faceId, second.faceId),
      COMPLETE,
    ]);
  });

  it('should reset a user who joins and syncs while someone else is joining', async () => {
    const { ctx, join, lockCheckpoints, newSyncedMember } = setup();
    const [first, second] = [await newSyncedMember(), await newSyncedMember()];
    const { id: clusterGroupId } = await ctx.get(ClusterGroupRepository).create();
    const releaseSecond = await lockCheckpoints(second.auth);
    const secondJoining = join(second.auth, clusterGroupId);
    await wait(200);

    const firstJoining = join(first.auth, clusterGroupId);
    await Promise.race([firstJoining, wait(200)]);
    await ctx.syncAckAll(first.auth, await ctx.syncStream(first.auth, V2));
    await releaseSecond();
    await Promise.all([firstJoining, secondJoining]);

    await expect(ctx.syncStream(first.auth, V2)).resolves.toEqual([
      RESET,
      ...faces(first.faceId, second.faceId),
      COMPLETE,
    ]);
  });

  it('should send all faces of the group to a session created while a user is joining', async () => {
    const { ctx, join, lockCheckpoints, newSyncedMember } = setup();
    const [owner, joiner] = [await newSyncedMember(), await newSyncedMember()];
    const releaseOwner = await lockCheckpoints(owner.auth);
    const joining = join(joiner.auth, owner.clusterGroupId);
    await wait(200);

    const syncing = ctx
      .newSession({ userId: owner.auth.user.id })
      .then(({ session }) =>
        ctx.syncStream({ ...owner.auth, session: { ...owner.auth.session!, id: session.id } }, V2),
      );
    await Promise.race([syncing, wait(200)]);
    await releaseOwner();
    await joining;

    await expect(syncing).resolves.toEqual([...faces(owner.faceId, joiner.faceId), COMPLETE]);
  });

  it('should not reset anyone when moving the user fails', async () => {
    const { ctx, newSyncedMember } = setup();
    const { auth } = await newSyncedMember();

    await expect(
      ctx.get(ClusterGroupRepository).moveUser({ userId: auth.user.id, clusterGroupId: newUuid() }),
    ).rejects.toThrow('violates foreign key constraint');

    await ctx.assertSyncIsComplete(auth, V2);
  });
});
