import { Kysely } from 'kysely';
import { UserMetadataKey } from 'src/enum.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { UserRepository } from 'src/repositories/user.repository.js';
import { DB } from 'src/schema/index.js';
import { BaseService } from 'src/services/base.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

const setup = () => {
  const { ctx } = newMediumService(BaseService, {
    database: defaultDatabase,
    real: [],
    mock: [LoggingRepository],
  });
  return { ctx, sut: ctx.get(UserRepository) };
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe(UserRepository.name, () => {
  it('merges concurrent acknowledgements and keeps progress private to each admin', async () => {
    const { ctx, sut } = setup();
    const { user: first } = await ctx.newUser({ isAdmin: true });
    const { user: second } = await ctx.newUser({ isAdmin: true });

    try {
      await expect(
        Promise.all([
          sut.markAdminOnboardingStepSeen(first.id, 'synthetic_step'),
          sut.markAdminOnboardingStepSeen(first.id, 'backup'),
          sut.markAdminOnboardingStepSeen(second.id, 'backup'),
        ]),
      ).resolves.toEqual([true, true, true]);
      await expect(sut.markAdminOnboardingStepSeen(first.id, 'synthetic_step')).resolves.toBe(false);

      await expect(sut.getMetadata(first.id)).resolves.toContainEqual({
        key: UserMetadataKey.AdminOnboarding,
        value: { synthetic_step: true, backup: true },
      });
      await expect(sut.getMetadata(second.id)).resolves.toContainEqual({
        key: UserMetadataKey.AdminOnboarding,
        value: { backup: true },
      });
    } finally {
      await Promise.all([sut.delete(first, true), sut.delete(second, true)]);
    }
  });

  describe('getAdminIds', () => {
    it('should return every admin that is not deleted', async () => {
      const { ctx, sut } = setup();
      const { user: admin1 } = await ctx.newUser({ isAdmin: true });
      const { user: admin2 } = await ctx.newUser({ isAdmin: true });
      await ctx.newUser({ isAdmin: false });
      await ctx.newUser({ isAdmin: true, deletedAt: new Date() });

      const adminIds = await sut.getAdminIds();

      expect(adminIds.toSorted()).toEqual([admin1.id, admin2.id].toSorted());
    });
  });
});
