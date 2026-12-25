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

const setup = () => {
  const { sut: apiKeyService, ctx } = newMediumService(ApiKeyService, {
    database: defaultDatabase,
    real: [ApiKeyRepository, CryptoRepository],
    mock: [ResourceRepository, LoggingRepository],
  });
  return { ctx, apiKeyService, sut: ctx.get(ApiKeyRepository) };
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe(ApiKeyRepository.name, () => {
  describe('delete', () => {
    it('should not delete an api key of another user', async () => {
      const { ctx, apiKeyService, sut } = setup();
      const { user } = await ctx.newUser();
      const { user: otherUser } = await ctx.newUser();
      const { apiKey } = await apiKeyService.create(factory.auth({ user }), { permissions: [Permission.All] });

      await sut.delete(otherUser.id, apiKey.id);

      await expect(sut.getById(user.id, apiKey.id)).resolves.toEqual(expect.objectContaining({ id: apiKey.id }));
    });
  });
});
