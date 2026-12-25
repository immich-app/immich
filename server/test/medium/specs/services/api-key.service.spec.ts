import { Kysely } from 'kysely';
import { Permission } from 'src/enum.js';
import { ApiKeyRepository } from 'src/repositories/api-key.repository.js';
import { CryptoRepository } from 'src/repositories/crypto.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { ResourceRepository } from 'src/repositories/resource.repository.js';
import { DB } from 'src/schema/index.js';
import { ApiKeyService } from 'src/services/api-key.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

// eslint-disable-next-line unicorn/no-unnecessary-parameters
const setup = (db?: Kysely<DB>) => {
  return newMediumService(ApiKeyService, {
    database: db || defaultDatabase,
    real: [ApiKeyRepository, CryptoRepository],
    mock: [ResourceRepository, LoggingRepository],
  });
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe(ApiKeyService.name, () => {
  describe('getById', () => {
    it('should not return an api key of another user', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { user: otherUser } = await ctx.newUser();
      const { apiKey } = await sut.create(factory.auth({ user }), { permissions: [Permission.All] });

      await expect(sut.getById(factory.auth({ user: otherUser }), apiKey.id)).rejects.toThrow('API Key not found');
    });
  });

  describe('update', () => {
    it('should not update an api key of another user', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { user: otherUser } = await ctx.newUser();
      const { apiKey } = await sut.create(factory.auth({ user }), { permissions: [Permission.All] });

      await expect(sut.update(factory.auth({ user: otherUser }), apiKey.id, { name: 'new name' })).rejects.toThrow(
        'API Key not found',
      );
    });
  });

  describe('delete', () => {
    it('should not delete an api key of another user', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { user: otherUser } = await ctx.newUser();
      const { apiKey } = await sut.create(factory.auth({ user }), { permissions: [Permission.All] });

      await expect(sut.delete(factory.auth({ user: otherUser }), apiKey.id)).rejects.toThrow('API Key not found');
      await expect(sut.getById(factory.auth({ user }), apiKey.id)).resolves.toEqual(
        expect.objectContaining({ id: apiKey.id }),
      );
    });
  });

  describe('getAll', () => {
    it('should only return api keys of the user', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { user: otherUser } = await ctx.newUser();
      const { apiKey: apiKey1 } = await sut.create(factory.auth({ user }), { permissions: [Permission.All] });
      const { apiKey: apiKey2 } = await sut.create(factory.auth({ user }), { permissions: [Permission.AssetRead] });
      await sut.create(factory.auth({ user: otherUser }), { permissions: [Permission.All] });

      const apiKeys = await sut.getAll(factory.auth({ user }));

      expect(apiKeys.map(({ id }) => id).toSorted()).toEqual([apiKey1.id, apiKey2.id].toSorted());
    });
  });

  describe('getMine', () => {
    it('should return the api key used to authenticate', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { apiKey } = await sut.create(factory.auth({ user }), { name: 'mine', permissions: [Permission.All] });
      await sut.create(factory.auth({ user }), { name: 'other', permissions: [Permission.All] });
      const auth = factory.auth({ user, apiKey: { id: apiKey.id, permissions: [Permission.All] } });

      await expect(sut.getMine(auth)).resolves.toEqual(expect.objectContaining({ id: apiKey.id, name: 'mine' }));
    });
  });

  describe('rotate', () => {
    it('should not rotate an api key of another user', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { user: otherUser } = await ctx.newUser();
      const { apiKey } = await sut.create(factory.auth({ user }), { permissions: [Permission.All] });

      await expect(sut.rotate(factory.auth({ user: otherUser }), apiKey.id)).rejects.toThrow('API Key not found');
    });

    it('should not rotate a key with permissions the caller does not have', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { apiKey } = await sut.create(factory.auth({ user }), { permissions: [Permission.All] });
      const auth = factory.auth({ user, apiKey: { permissions: [Permission.ApiKeyRotate] } });

      await expect(sut.rotate(auth, apiKey.id)).rejects.toThrow(
        'Cannot rotate an API Key with permissions you do not have',
      );
    });

    it('should replace the secret of an api key', async () => {
      const { sut, ctx } = setup();
      const apiKeyRepo = ctx.get(ApiKeyRepository);
      const crypto = ctx.get(CryptoRepository);
      const { user } = await ctx.newUser();
      const auth = factory.auth({ user });
      const { apiKey, secret } = await sut.create(auth, { permissions: [Permission.All] });

      const rotated = await sut.rotate(auth, apiKey.id);

      expect(rotated.secret).not.toEqual(secret);
      expect(rotated.apiKey).toEqual(
        expect.objectContaining({ id: apiKey.id, name: apiKey.name, permissions: [Permission.All] }),
      );
      await expect(apiKeyRepo.getKey(crypto.hashSha256(secret))).resolves.toBeUndefined();
      await expect(apiKeyRepo.getKey(crypto.hashSha256(rotated.secret))).resolves.toEqual(
        expect.objectContaining({ id: apiKey.id }),
      );
    });
  });
});
