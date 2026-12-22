import { BadRequestException } from '@nestjs/common';
import { Kysely } from 'kysely';
import { Permission } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { CryptoRepository } from 'src/repositories/crypto.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { ResourceRepository } from 'src/repositories/resource.repository.js';
import { SessionRepository } from 'src/repositories/session.repository.js';
import { DB } from 'src/schema/index.js';
import { SessionService } from 'src/services/session.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

const setup = () => {
  return newMediumService(SessionService, {
    database: defaultDatabase,
    real: [AccessRepository, CryptoRepository, SessionRepository],
    mock: [LoggingRepository, ResourceRepository],
  });
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe(SessionService.name, () => {
  describe('create', () => {
    it('should store the requested permissions', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { session } = await ctx.newSession({ userId: user.id });

      const { id } = await sut.create(factory.auth({ session, user }), { permissions: [Permission.AssetView] });

      await expect(ctx.get(SessionRepository).getByUserId(user.id)).resolves.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id, parentId: session.id, permissions: [Permission.AssetView] }),
          expect.objectContaining({ id: session.id, permissions: [Permission.All] }),
        ]),
      );
    });

    it('should not create a session with more permissions than the current session', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { session } = await ctx.newSession({ userId: user.id, permissions: [Permission.SessionCreate] });

      await expect(
        sut.create(factory.auth({ session, user }), { permissions: [Permission.All] }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(ctx.get(SessionRepository).getByUserId(user.id)).resolves.toHaveLength(1);
    });

    it('should not create a session for an asset of another user', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { user: otherUser } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: otherUser.id });
      const { session } = await ctx.newSession({ userId: user.id });

      await expect(
        sut.create(factory.auth({ session, user }), { permissions: [Permission.AssetView], assetId: asset.id }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(ctx.get(SessionRepository).getByUserId(user.id)).resolves.toHaveLength(1);
    });

    it('should delete the session of an asset together with the asset', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      const { session } = await ctx.newSession({ userId: user.id });
      const { id } = await sut.create(factory.auth({ session, user }), {
        permissions: [Permission.AssetView],
        assetId: asset.id,
      });

      await expect(ctx.get(SessionRepository).getByUserId(user.id)).resolves.toEqual(
        expect.arrayContaining([expect.objectContaining({ id, assetId: asset.id })]),
      );

      await ctx.database.deleteFrom('asset').where('id', '=', asset.id).execute();

      await expect(ctx.get(SessionRepository).getByUserId(user.id)).resolves.toEqual([
        expect.objectContaining({ id: session.id }),
      ]);
    });
  });
});
