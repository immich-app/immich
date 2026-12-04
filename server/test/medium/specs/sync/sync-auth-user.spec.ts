import { Kysely } from 'kysely';
import { SyncEntityType, SyncRequestType } from 'src/enum.js';
import { UserRepository } from 'src/repositories/user.repository.js';
import { DB } from 'src/schema/index.js';
import { SyncTestContext } from 'test/medium.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

const setup = async (db?: Kysely<DB>) => {
  const ctx = new SyncTestContext(db || defaultDatabase);
  const { auth, user, session } = await ctx.newSyncAuthUser();
  return { auth, user, session, ctx };
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe(SyncEntityType.AuthUserV1, () => {
  it('should sync a user without an oauth id with an empty oauth id', async () => {
    const { auth, ctx } = await setup(await getKyselyDB());

    const response = await ctx.syncStream(auth, [SyncRequestType.AuthUsersV1]);
    expect(response).toEqual([
      expect.objectContaining({ type: SyncEntityType.AuthUserV1, data: expect.objectContaining({ oauthId: '' }) }),
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);

    await ctx.syncAckAll(auth, response);
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.AuthUsersV1]);
  });
});

describe(SyncEntityType.AuthUserV2, () => {
  it('should detect and sync the first user', async () => {
    const { auth, user, ctx } = await setup(await getKyselyDB());

    const response = await ctx.syncStream(auth, [SyncRequestType.AuthUsersV2]);
    expect(response).toEqual([
      {
        ack: expect.any(String),
        data: {
          id: user.id,
          isAdmin: user.isAdmin,
          deletedAt: user.deletedAt,
          name: user.name,
          avatarColor: user.avatarColor,
          email: user.email,
          pinCode: user.pinCode,
          hasProfileImage: false,
          profileChangedAt: (user.profileChangedAt as Date).toISOString(),
          oauthId: user.oauthId,
          quotaSizeInBytes: user.quotaSizeInBytes,
          quotaUsageInBytes: user.quotaUsageInBytes,
          storageLabel: user.storageLabel,
        },
        type: 'AuthUserV2',
      },
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);

    await ctx.syncAckAll(auth, response);
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.AuthUsersV2]);
  });

  it('should sync a user without a name with an empty name', async () => {
    const { auth, user, ctx } = await setup(await getKyselyDB());
    await ctx.get(UserRepository).update(user.id, { name: null });

    const response = await ctx.syncStream(auth, [SyncRequestType.AuthUsersV2]);
    expect(response).toEqual([
      expect.objectContaining({ type: SyncEntityType.AuthUserV2, data: expect.objectContaining({ name: '' }) }),
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);
  });

  it('should sync a change and then another change to that same user', async () => {
    const { auth, user, ctx } = await setup(await getKyselyDB());

    const userRepo = ctx.get(UserRepository);

    const response = await ctx.syncStream(auth, [SyncRequestType.AuthUsersV2]);
    expect(response).toEqual([
      {
        ack: expect.any(String),
        data: expect.objectContaining({
          id: user.id,
          isAdmin: false,
        }),
        type: 'AuthUserV2',
      },
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);

    await ctx.syncAckAll(auth, response);

    await userRepo.update(user.id, { isAdmin: true });

    const newResponse = await ctx.syncStream(auth, [SyncRequestType.AuthUsersV2]);
    expect(newResponse).toEqual([
      {
        ack: expect.any(String),
        data: expect.objectContaining({
          id: user.id,
          isAdmin: true,
        }),
        type: 'AuthUserV2',
      },
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);
  });

  it('should only sync the auth user', async () => {
    const { auth, user, ctx } = await setup(await getKyselyDB());

    await ctx.newUser();

    const response = await ctx.syncStream(auth, [SyncRequestType.AuthUsersV2]);
    expect(response).toEqual([
      {
        ack: expect.any(String),
        data: expect.objectContaining({
          id: user.id,
          isAdmin: false,
        }),
        type: 'AuthUserV2',
      },
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);
  });
});

describe(SyncEntityType.AuthUserV3, () => {
  it('should detect and sync the first user', async () => {
    const { auth, user, ctx } = await setup(await getKyselyDB());

    const response = await ctx.syncStream(auth, [SyncRequestType.AuthUsersV3]);
    expect(response).toEqual([
      {
        ack: expect.any(String),
        data: {
          id: user.id,
          isAdmin: user.isAdmin,
          deletedAt: user.deletedAt,
          name: user.name,
          avatarColor: user.avatarColor,
          email: user.email,
          pinCode: user.pinCode,
          hasProfileImage: false,
          profileChangedAt: (user.profileChangedAt as Date).toISOString(),
          oauthId: user.oauthId,
          quotaSizeInBytes: user.quotaSizeInBytes,
          quotaUsageInBytes: user.quotaUsageInBytes,
          storageLabel: user.storageLabel,
        },
        type: 'AuthUserV3',
      },
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);

    await ctx.syncAckAll(auth, response);
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.AuthUsersV3]);
  });

  it('should sync a user without a name with a null name', async () => {
    const { auth, user, ctx } = await setup(await getKyselyDB());
    await ctx.get(UserRepository).update(user.id, { name: null });

    const response = await ctx.syncStream(auth, [SyncRequestType.AuthUsersV3]);
    expect(response).toEqual([
      expect.objectContaining({ type: SyncEntityType.AuthUserV3, data: expect.objectContaining({ name: null }) }),
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);
  });
});
