import { Kysely } from 'kysely';
import { AssetVisibility } from 'src/enum.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { SearchRepository } from 'src/repositories/search.repository.js';
import { DB } from 'src/schema/index.js';
import { BaseService } from 'src/services/base.service.js';
import { MediumTestContext, newMediumService } from 'test/medium.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

const setup = () => {
  const { ctx } = newMediumService(BaseService, {
    database: defaultDatabase,
    real: [],
    mock: [LoggingRepository],
  });
  return { ctx, sut: ctx.get(SearchRepository) };
};

const vector = (x: number, y: number) => `[${[x, y, ...Array.from({ length: 510 }, () => 0)]}]`;

const newFace = async (ctx: MediumTestContext, ownerId: string, embedding: string, asset = {}, face = {}) => {
  const { asset: created } = await ctx.newAsset({ ownerId, ...asset });
  const { assetFace } = await ctx.newAssetFace({ assetId: created.id, ...face });
  await ctx.database.insertInto('face_search').values({ faceId: assetFace.id, embedding }).execute();
  return assetFace;
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe(SearchRepository.name, () => {
  describe('searchUserFaces', () => {
    it('should return the closest faces of the user, closest first', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { user: other } = await ctx.newUser({ clusterGroupId: user.clusterGroupId });
      const { result: person } = await ctx.newPerson({ ownerId: user.id, name: 'Alice' });

      const near = await newFace(ctx, user.id, vector(1, 0.1), {}, { personGroupId: person.personGroupId });
      const far = await newFace(ctx, user.id, vector(0.1, 1));
      await newFace(ctx, other.id, vector(1, 0));

      const results = await sut.searchUserFaces({ userId: user.id, embedding: vector(1, 0), numResults: 10 });

      expect(results.map(({ id }) => id)).toEqual([near.id, far.id]);
      expect(results[0]).toMatchObject({ assetId: near.assetId, personGroupId: person.personGroupId });
      expect(results[0].distance).toBeLessThan(results[1].distance);
    });

    it('should leave out locked, hidden, trashed, invisible and deleted faces', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const embedding = vector(1, 0);

      const timeline = await newFace(ctx, user.id, embedding);
      const archived = await newFace(ctx, user.id, embedding, { visibility: AssetVisibility.Archive });
      await newFace(ctx, user.id, embedding, { visibility: AssetVisibility.Locked });
      await newFace(ctx, user.id, embedding, { visibility: AssetVisibility.Hidden });
      await newFace(ctx, user.id, embedding, { deletedAt: new Date() });
      await newFace(ctx, user.id, embedding, {}, { isVisible: false });
      await newFace(ctx, user.id, embedding, {}, { deletedAt: new Date() });

      const results = await sut.searchUserFaces({ userId: user.id, embedding, numResults: 10 });

      expect(results.map(({ id }) => id).toSorted()).toEqual([timeline.id, archived.id].toSorted());
    });

    it('should limit the number of results', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      for (let i = 0; i < 3; i++) {
        await newFace(ctx, user.id, vector(1, i));
      }

      await expect(
        sut.searchUserFaces({ userId: user.id, embedding: vector(1, 0), numResults: 2 }),
      ).resolves.toHaveLength(2);
    });
  });
});
