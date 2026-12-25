import { ForbiddenException } from '@nestjs/common';
import { Kysely } from 'kysely';
import { UserStatus } from 'src/enum.js';
import { AlbumRepository } from 'src/repositories/album.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { ResourceRepository } from 'src/repositories/resource.repository.js';
import { UserRepository } from 'src/repositories/user.repository.js';
import { DB } from 'src/schema/index.js';
import { UserAdminService } from 'src/services/user-admin.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

const setup = () => {
  const { sut, ctx } = newMediumService(UserAdminService, {
    database: defaultDatabase,
    real: [AlbumRepository, UserRepository],
    mock: [EventRepository, JobRepository, LoggingRepository, ResourceRepository],
  });
  ctx.getMock(EventRepository).emit.mockResolvedValue();
  ctx.getMock(ResourceRepository).send.mockReturnValue();
  return { sut, ctx };
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe(UserAdminService.name, () => {
  describe('delete', () => {
    it('should mark the user as deleted', async () => {
      const { sut, ctx } = setup();
      const { user: admin } = await ctx.newUser({ isAdmin: true });
      const { user } = await ctx.newUser();

      await sut.delete(factory.auth({ user: admin }), user.id, {});

      await expect(ctx.get(UserRepository).get(user.id, { withDeleted: true })).resolves.toMatchObject({
        status: UserStatus.Deleted,
        deletedAt: expect.any(Date),
      });
    });

    it('should hide owned albums from the users they were shared with', async () => {
      const { sut, ctx } = setup();
      const { user: admin } = await ctx.newUser({ isAdmin: true });
      const { album, owner, sharedWith } = await ctx.newSharedAlbum();
      const albumRepo = ctx.get(AlbumRepository);
      await expect(albumRepo.getAll(sharedWith.id)).resolves.toEqual([expect.objectContaining({ id: album.id })]);

      await sut.delete(factory.auth({ user: admin }), owner.id, {});

      await expect(albumRepo.getAll(sharedWith.id)).resolves.toEqual([]);
    });

    it('should keep albums the user was only a member of', async () => {
      const { sut, ctx } = setup();
      const { user: admin } = await ctx.newUser({ isAdmin: true });
      const { album, owner, sharedWith } = await ctx.newSharedAlbum();

      await sut.delete(factory.auth({ user: admin }), sharedWith.id, {});

      await expect(ctx.get(AlbumRepository).getAll(owner.id)).resolves.toEqual([
        expect.objectContaining({ id: album.id }),
      ]);
    });

    it('should not allow an admin to delete their own account', async () => {
      const { sut, ctx } = setup();
      const { user: admin } = await ctx.newUser({ isAdmin: true });
      const { album } = await ctx.newAlbum({ ownerId: admin.id });

      await expect(sut.delete(factory.auth({ user: admin }), admin.id, {})).rejects.toBeInstanceOf(ForbiddenException);

      await expect(ctx.get(UserRepository).get(admin.id, {})).resolves.toMatchObject({ status: UserStatus.Active });
      await expect(ctx.get(AlbumRepository).getAll(admin.id)).resolves.toEqual([
        expect.objectContaining({ id: album.id }),
      ]);
    });
  });

  describe('restore', () => {
    it('should make the user active again', async () => {
      const { sut, ctx } = setup();
      const { user: admin } = await ctx.newUser({ isAdmin: true });
      const { user } = await ctx.newUser();
      const auth = factory.auth({ user: admin });
      await sut.delete(auth, user.id, {});

      await sut.restore(auth, user.id);

      await expect(ctx.get(UserRepository).get(user.id, {})).resolves.toMatchObject({
        status: UserStatus.Active,
        deletedAt: null,
      });
    });

    it('should bring back owned albums with their assets and members', async () => {
      const { sut, ctx } = setup();
      const { user: admin } = await ctx.newUser({ isAdmin: true });
      const { album, owner, sharedWith } = await ctx.newSharedAlbum();
      const auth = factory.auth({ user: admin });
      await sut.delete(auth, owner.id, {});

      await sut.restore(auth, owner.id);

      const albumRepo = ctx.get(AlbumRepository);
      const [restored] = await albumRepo.getAll(sharedWith.id);
      expect(restored.id).toBe(album.id);
      expect(restored.albumUsers?.map(({ user }) => user.id).toSorted()).toEqual([owner.id, sharedWith.id].toSorted());
      await expect(albumRepo.getMetadataForIds([album.id])).resolves.toEqual([
        expect.objectContaining({ albumId: album.id, assetCount: 1 }),
      ]);
    });

    it('should not bring back albums of another deleted user', async () => {
      const { sut, ctx } = setup();
      const { user: admin } = await ctx.newUser({ isAdmin: true });
      const { user: member } = await ctx.newUser();
      const { user: restoredUser } = await ctx.newUser();
      const { user: stillDeleted } = await ctx.newUser();
      const { album: restoredAlbum } = await ctx.newAlbum({ ownerId: restoredUser.id });
      const { album: deletedAlbum } = await ctx.newAlbum({ ownerId: stillDeleted.id });
      await ctx.newAlbumUser({ albumId: restoredAlbum.id, userId: member.id });
      await ctx.newAlbumUser({ albumId: deletedAlbum.id, userId: member.id });
      const auth = factory.auth({ user: admin });
      await sut.delete(auth, restoredUser.id, {});
      await sut.delete(auth, stillDeleted.id, {});

      await sut.restore(auth, restoredUser.id);

      await expect(ctx.get(AlbumRepository).getAll(member.id)).resolves.toEqual([
        expect.objectContaining({ id: restoredAlbum.id }),
      ]);
    });
  });
});
