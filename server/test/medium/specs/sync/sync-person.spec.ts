import { Kysely } from 'kysely';
import { SyncEntityType, SyncRequestType } from 'src/enum.js';
import { ClusterGroupRepository } from 'src/repositories/cluster-group.repository.js';
import { PersonRepository } from 'src/repositories/person.repository.js';
import { DB } from 'src/schema/index.js';
import { SyncTestContext } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

// eslint-disable-next-line unicorn/no-unnecessary-parameters
const setup = async (db?: Kysely<DB>) => {
  const ctx = new SyncTestContext(db || defaultDatabase);
  const { auth, user, session } = await ctx.newSyncAuthUser();
  return { auth, user, session, ctx };
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe(SyncEntityType.PersonV1, () => {
  it('should detect and sync the first person', async () => {
    const { auth, ctx } = await setup();
    const { person } = await ctx.newPerson({ ownerId: auth.user.id });

    const response = await ctx.syncStream(auth, [SyncRequestType.PeopleV1]);
    expect(response).toEqual([
      {
        ack: expect.any(String),
        data: expect.objectContaining({
          id: person.personGroupId,
          name: person.name,
          isHidden: person.isHidden,
          birthDate: person.birthDate,
          faceAssetId: person.faceAssetId,
          isFavorite: person.isFavorite,
          ownerId: auth.user.id,
          color: person.color,
        }),
        type: 'PersonV1',
      },
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);

    await ctx.syncAckAll(auth, response);
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.PeopleV1]);
  });

  it('should detect and sync a deleted person', async () => {
    const { auth, ctx } = await setup();
    const personRepo = ctx.get(PersonRepository);
    const { person } = await ctx.newPerson({ ownerId: auth.user.id });
    await personRepo.delete([person.personGroupId], person.ownerId);

    const response = await ctx.syncStream(auth, [SyncRequestType.PeopleV1]);
    expect(response).toEqual([
      {
        ack: expect.any(String),
        data: {
          personId: person.personGroupId,
        },
        type: 'PersonDeleteV1',
      },
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);

    await ctx.syncAckAll(auth, response);
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.PeopleV1]);
  });

  it('should not sync a person or person delete for an unrelated user', async () => {
    const { auth, ctx } = await setup();
    const personRepo = ctx.get(PersonRepository);
    const { user: user2 } = await ctx.newUser();
    const { session } = await ctx.newSession({ userId: user2.id });
    const { person } = await ctx.newPerson({ ownerId: user2.id });
    const auth2 = factory.auth({ session, user: user2 });

    expect(await ctx.syncStream(auth2, [SyncRequestType.PeopleV1])).toEqual([
      expect.objectContaining({ type: SyncEntityType.PersonV1 }),
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.PeopleV1]);

    await personRepo.delete([person.personGroupId], person.ownerId);

    expect(await ctx.syncStream(auth2, [SyncRequestType.PeopleV1])).toEqual([
      expect.objectContaining({ type: SyncEntityType.PersonDeleteV1 }),
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.PeopleV1]);
  });

  it('should sync a delete for the old id when a person moves to another group', async () => {
    const { auth, user, ctx } = await setup();
    const personRepo = ctx.get(PersonRepository);
    const { user: user2 } = await ctx.newUser({ clusterGroupId: user.clusterGroupId });
    const { session } = await ctx.newSession({ userId: user2.id });
    const auth2 = factory.auth({ session, user: user2 });
    const { person } = await ctx.newPerson({ ownerId: auth.user.id });
    await ctx.newPerson({ ownerId: user2.id, personGroupId: person.personGroupId });
    const { id: newPersonGroupId } = await personRepo.createGroup(auth.user.id);

    await ctx.syncAckAll(auth, await ctx.syncStream(auth, [SyncRequestType.PeopleV1]));
    await ctx.syncAckAll(auth2, await ctx.syncStream(auth2, [SyncRequestType.PeopleV1]));

    await personRepo.updateGroupId({
      ownerId: auth.user.id,
      oldPersonGroupId: person.personGroupId,
      newPersonGroupId,
    });

    const response = await ctx.syncStream(auth, [SyncRequestType.PeopleV1]);
    expect(response).toEqual([
      { ack: expect.any(String), data: { personId: person.personGroupId }, type: SyncEntityType.PersonDeleteV1 },
      expect.objectContaining({
        data: expect.objectContaining({ id: newPersonGroupId }),
        type: SyncEntityType.PersonV1,
      }),
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);

    await ctx.syncAckAll(auth, response);
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.PeopleV1]);
    await ctx.assertSyncIsComplete(auth2, [SyncRequestType.PeopleV1]);
  });

  it('should sync a person that moved back to its old group after the deletes', async () => {
    const { auth, ctx } = await setup();
    const personRepo = ctx.get(PersonRepository);
    const { person } = await ctx.newPerson({ ownerId: auth.user.id });
    const { id: otherGroupId } = await personRepo.createGroup(auth.user.id);

    await ctx.syncAckAll(auth, await ctx.syncStream(auth, [SyncRequestType.PeopleV1]));

    const ownerId = auth.user.id;
    await personRepo.updateGroupId({
      ownerId,
      oldPersonGroupId: person.personGroupId,
      newPersonGroupId: otherGroupId,
    });
    await personRepo.updateGroupId({
      ownerId,
      oldPersonGroupId: otherGroupId,
      newPersonGroupId: person.personGroupId,
    });

    expect(await ctx.syncStream(auth, [SyncRequestType.PeopleV1])).toEqual([
      expect.objectContaining({ type: SyncEntityType.PersonDeleteV1 }),
      expect.objectContaining({ type: SyncEntityType.PersonDeleteV1 }),
      expect.objectContaining({
        data: expect.objectContaining({ id: person.personGroupId }),
        type: SyncEntityType.PersonV1,
      }),
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);
  });

  it('should only sync a delete for a shared person to the user who changes cluster group', async () => {
    const { auth, user, ctx } = await setup();
    const personRepo = ctx.get(PersonRepository);
    const { user: user2 } = await ctx.newUser({ clusterGroupId: user.clusterGroupId });
    const { session } = await ctx.newSession({ userId: user2.id });
    const auth2 = factory.auth({ session, user: user2 });
    const { person } = await ctx.newPerson({ ownerId: auth.user.id });
    await ctx.newPerson({ ownerId: user2.id, personGroupId: person.personGroupId });
    const { person: unshared } = await ctx.newPerson({ ownerId: auth.user.id });

    await ctx.syncAckAll(auth, await ctx.syncStream(auth, [SyncRequestType.PeopleV1]));
    await ctx.syncAckAll(auth2, await ctx.syncStream(auth2, [SyncRequestType.PeopleV1]));

    const { id: newClusterId } = await ctx.get(ClusterGroupRepository).create();
    await personRepo.reassignCluster({ userId: auth.user.id, newClusterId });

    const people = await Array.fromAsync(personRepo.getAll({ ownerId: auth.user.id }));
    const moved = people.find(({ personGroupId }) => personGroupId !== unshared.personGroupId);
    expect(moved?.personGroupId).not.toBe(person.personGroupId);

    const response = await ctx.syncStream(auth, [SyncRequestType.PeopleV1]);
    expect(response).toEqual([
      { ack: expect.any(String), data: { personId: person.personGroupId }, type: SyncEntityType.PersonDeleteV1 },
      expect.objectContaining({
        data: expect.objectContaining({ id: moved?.personGroupId }),
        type: SyncEntityType.PersonV1,
      }),
      expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }),
    ]);

    await ctx.syncAckAll(auth, response);
    await ctx.assertSyncIsComplete(auth, [SyncRequestType.PeopleV1]);
    await ctx.assertSyncIsComplete(auth2, [SyncRequestType.PeopleV1]);
  });
});
