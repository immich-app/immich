import { Kysely } from 'kysely';
import { Permission } from 'src/enum.js';
import { ApiKeyRepository } from 'src/repositories/api-key.repository.js';
import { CryptoRepository } from 'src/repositories/crypto.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { ResourceRepository } from 'src/repositories/resource.repository.js';
import { DB } from 'src/schema/index.js';
import { up } from 'src/schema/migrations/1797515777101-RemoveAssetReplacePermission.js';
import { ApiKeyService } from 'src/services/api-key.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

const setup = () => {
  return newMediumService(ApiKeyService, {
    database: defaultDatabase,
    real: [ApiKeyRepository, CryptoRepository],
    mock: [ResourceRepository, LoggingRepository],
  });
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe('RemoveAssetReplacePermission', () => {
  it('should remove asset.replace from api keys', async () => {
    const { sut, ctx } = setup();
    const { user } = await ctx.newUser();
    const auth = factory.auth({ user });
    const { apiKey } = await sut.create(auth, {
      permissions: [Permission.AssetRead, 'asset.replace' as Permission, Permission.AssetUpdate],
    });

    await up(defaultDatabase);

    await expect(sut.getById(auth, apiKey.id)).resolves.toEqual(
      expect.objectContaining({ permissions: [Permission.AssetRead, Permission.AssetUpdate] }),
    );
  });
});
