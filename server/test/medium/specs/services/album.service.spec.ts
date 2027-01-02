import { Kysely } from 'kysely';
import { AlbumUserRole } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { AlbumUserRepository } from 'src/repositories/album-user.repository.js';
import { AlbumRepository } from 'src/repositories/album.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MapRepository } from 'src/repositories/map.repository.js';
import { ResourceRepository } from 'src/repositories/resource.repository.js';
import { UserRepository } from 'src/repositories/user.repository.js';
import { Resource } from 'src/resource-paths.js';
import { DB } from 'src/schema/index.js';
import { AlbumService } from 'src/services/album.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

// eslint-disable-next-line unicorn/no-unnecessary-parameters
const setup = (db?: Kysely<DB>) => {
  const { sut, ctx } = newMediumService(AlbumService, {
    database: db || defaultDatabase,
    real: [AccessRepository, AlbumRepository, AlbumUserRepository, AssetRepository, MapRepository, UserRepository],
    mock: [EventRepository, LoggingRepository, ResourceRepository],
  });
  ctx.getMock(EventRepository).emit.mockResolvedValue();
  return { sut, ctx };
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe(AlbumService.name, () => {
  describe('getStatistics', () => {
    it('should count owned, shared and not shared albums for the owner', async () => {
      const { sut, ctx } = setup();
      const { owner } = await ctx.newSharedAlbum();
      await ctx.newAlbum({ ownerId: owner.id });

      await expect(sut.getStatistics(factory.auth({ user: owner }))).resolves.toEqual({
        owned: 2,
        shared: 1,
        notShared: 1,
      });
    });

    it('should count an album shared with a member as shared only', async () => {
      const { sut, ctx } = setup();
      const { sharedWith: viewer } = await ctx.newSharedAlbum({ role: AlbumUserRole.Viewer });

      await expect(sut.getStatistics(factory.auth({ user: viewer }))).resolves.toEqual({
        owned: 0,
        shared: 1,
        notShared: 0,
      });
    });
  });

  describe('getAll', () => {
    it('should list a shared album for its members, but not a stranger', async () => {
      const { sut, ctx } = setup();
      const { album, owner, sharedWith: editor } = await ctx.newSharedAlbum();
      const { user: viewer } = await ctx.newUser();
      const { user: stranger } = await ctx.newUser();
      await sut.addUsers(factory.auth({ user: owner }), album.id, {
        albumUsers: [{ userId: viewer.id, role: AlbumUserRole.Viewer }],
      });

      for (const user of [owner, editor, viewer]) {
        const albums = await sut.getAll(factory.auth({ user }), {});
        expect(albums.map(({ id }) => id)).toEqual([album.id]);
      }
      await expect(sut.getAll(factory.auth({ user: stranger }), {})).resolves.toEqual([]);
    });

    it('should list the albums of an asset for a member, but not a stranger', async () => {
      const { sut, ctx } = setup();
      const { album, asset, sharedWith: viewer } = await ctx.newSharedAlbum({ role: AlbumUserRole.Viewer });
      const { user: stranger } = await ctx.newUser();

      const albums = await sut.getAll(factory.auth({ user: viewer }), { assetId: asset.id });

      expect(albums.map(({ id }) => id)).toEqual([album.id]);
      await expect(sut.getAll(factory.auth({ user: stranger }), { assetId: asset.id })).resolves.toEqual([]);
    });
  });

  describe('get', () => {
    it('should return a shared album with its members to a viewer', async () => {
      const { sut, ctx } = setup();
      const { album, owner, sharedWith: viewer } = await ctx.newSharedAlbum({ role: AlbumUserRole.Viewer });

      const result = await sut.get(factory.auth({ user: viewer }), album.id);

      expect(result.albumUsers.map(({ user, role }) => ({ id: user.id, role }))).toEqual([
        { id: owner.id, role: AlbumUserRole.Owner },
        { id: viewer.id, role: AlbumUserRole.Viewer },
      ]);
      expect(result.contributorCounts).toEqual([{ userId: owner.id, assetCount: 1 }]);
    });

    it('should not return an album to a stranger', async () => {
      const { sut, ctx } = setup();
      const { album } = await ctx.newSharedAlbum();
      const { user: stranger } = await ctx.newUser();

      await expect(sut.get(factory.auth({ user: stranger }), album.id)).rejects.toThrow(
        'Not found or no album.read access',
      );
    });
  });

  describe('getContributions', () => {
    it('should count the assets of each member and leave out trashed assets', async () => {
      const { sut, ctx } = setup();
      const { album, owner, sharedWith: editor } = await ctx.newSharedAlbum();
      const { asset: asset1 } = await ctx.newAsset({ ownerId: editor.id });
      const { asset: asset2 } = await ctx.newAsset({ ownerId: editor.id });
      const { asset: trashedAsset } = await ctx.newAsset({ ownerId: editor.id });
      await sut.addAssets(factory.auth({ user: editor }), album.id, { ids: [asset1.id, asset2.id, trashedAsset.id] });
      await ctx.softDeleteAsset(trashedAsset.id);

      await expect(sut.getContributions(factory.auth({ user: owner }), album.id)).resolves.toEqual([
        { userId: editor.id, assetCount: 2 },
        { userId: owner.id, assetCount: 1 },
      ]);
    });
  });

  describe('getMapMarkers', () => {
    it('should return located album assets to a viewer and leave out trashed assets', async () => {
      const { sut, ctx } = setup();
      const { album, asset, owner, sharedWith: viewer } = await ctx.newSharedAlbum({ role: AlbumUserRole.Viewer });
      const { asset: trashedAsset } = await ctx.newAsset({ ownerId: owner.id });
      const { asset: unlocatedAsset } = await ctx.newAsset({ ownerId: owner.id });
      await sut.addAssets(factory.auth({ user: owner }), album.id, { ids: [trashedAsset.id, unlocatedAsset.id] });
      await ctx.newExif({ assetId: asset.id, latitude: 48.85, longitude: 2.35 });
      await ctx.newExif({ assetId: trashedAsset.id, latitude: 51.5, longitude: -0.12 });
      await ctx.newExif({ assetId: unlocatedAsset.id, city: 'Paris' });
      await ctx.softDeleteAsset(trashedAsset.id);

      const markers = await sut.getMapMarkers(factory.auth({ user: viewer }), album.id);

      expect(markers).toEqual([expect.objectContaining({ id: asset.id, lat: 48.85, lon: 2.35 })]);
    });

    it('should not return markers to a stranger', async () => {
      const { sut, ctx } = setup();
      const { album, asset } = await ctx.newSharedAlbum();
      const { user: stranger } = await ctx.newUser();
      await ctx.newExif({ assetId: asset.id, latitude: 48.85, longitude: 2.35 });

      await expect(sut.getMapMarkers(factory.auth({ user: stranger }), album.id)).rejects.toThrow(
        'Not found or no album.read access',
      );
    });
  });

  describe('addUsers', () => {
    it('should skip a user already in the album without a second invite', async () => {
      const { sut, ctx } = setup();
      const { album, owner, sharedWith } = await ctx.newSharedAlbum();
      const { user: newUser } = await ctx.newUser();
      const emit = ctx.getMock(EventRepository).emit;

      const result = await sut.addUsers(factory.auth({ user: owner }), album.id, {
        albumUsers: [{ userId: sharedWith.id }, { userId: newUser.id, role: AlbumUserRole.Viewer }],
      });

      expect(emit).toHaveBeenCalledTimes(1);
      expect(emit).toHaveBeenCalledWith('AlbumInvite', { id: album.id, userId: newUser.id, senderName: owner.name });
      expect(result.albumUsers.map(({ user }) => user.id).toSorted()).toEqual(
        [owner.id, sharedWith.id, newUser.id].toSorted(),
      );
    });

    it('should not add another owner', async () => {
      const { sut, ctx } = setup();
      const { album, owner } = await ctx.newSharedAlbum();
      const { user } = await ctx.newUser();

      await expect(
        sut.addUsers(factory.auth({ user: owner }), album.id, {
          albumUsers: [{ userId: user.id, role: AlbumUserRole.Owner }],
        }),
      ).rejects.toThrow('Cannot add another owner');
      await expect(ctx.get(AlbumRepository).getUserIds(album.id)).resolves.not.toContain(user.id);
    });

    it('should not let a viewer share the album', async () => {
      const { sut, ctx } = setup();
      const { album, sharedWith: viewer } = await ctx.newSharedAlbum({ role: AlbumUserRole.Viewer });
      const { user } = await ctx.newUser();

      await expect(
        sut.addUsers(factory.auth({ user: viewer }), album.id, { albumUsers: [{ userId: user.id }] }),
      ).rejects.toThrow('Not found or no album.share access');
      await expect(ctx.get(AlbumRepository).getUserIds(album.id)).resolves.not.toContain(user.id);
    });
  });

  describe('removeUser', () => {
    it('should let a viewer leave the album', async () => {
      const { sut, ctx } = setup();
      const { album, owner, sharedWith: viewer } = await ctx.newSharedAlbum({ role: AlbumUserRole.Viewer });

      await sut.removeUser(factory.auth({ user: viewer }), album.id, viewer.id);

      await expect(ctx.get(AlbumRepository).getUserIds(album.id)).resolves.toEqual([owner.id]);
    });

    it('should not let a viewer remove another member', async () => {
      const { sut, ctx } = setup();
      const { album, sharedWith: viewer } = await ctx.newSharedAlbum({ role: AlbumUserRole.Viewer });
      const { user: editor } = await ctx.newUser();
      await ctx.newAlbumUser({ albumId: album.id, userId: editor.id, role: AlbumUserRole.Editor });

      await expect(sut.removeUser(factory.auth({ user: viewer }), album.id, editor.id)).rejects.toThrow(
        'Not found or no album.share access',
      );
      await expect(ctx.get(AlbumRepository).getUserIds(album.id)).resolves.toContain(editor.id);
    });

    it('should not remove the last owner', async () => {
      const { sut, ctx } = setup();
      const { album, owner } = await ctx.newSharedAlbum();

      await expect(sut.removeUser(factory.auth({ user: owner }), album.id, owner.id)).rejects.toThrow(
        'Cannot remove the last album owner',
      );
      await expect(ctx.get(AlbumRepository).getUserIds(album.id)).resolves.toContain(owner.id);
    });
  });

  describe('updateUser', () => {
    it('should let a viewer add assets after being made an editor', async () => {
      const { sut, ctx } = setup();
      const { album, owner, sharedWith: member } = await ctx.newSharedAlbum({ role: AlbumUserRole.Viewer });
      const { asset } = await ctx.newAsset({ ownerId: member.id });
      const memberAuth = factory.auth({ user: member });
      await expect(sut.addAssets(memberAuth, album.id, { ids: [asset.id] })).rejects.toThrow(
        'Not found or no albumAsset.create access',
      );

      await sut.updateUser(factory.auth({ user: owner }), album.id, member.id, { role: AlbumUserRole.Editor });

      await expect(sut.addAssets(memberAuth, album.id, { ids: [asset.id] })).resolves.toEqual([
        { id: asset.id, success: true },
      ]);
    });

    it('should not let an editor demote the owner', async () => {
      const { sut, ctx } = setup();
      const { album, owner, sharedWith: editor } = await ctx.newSharedAlbum();

      await expect(
        sut.updateUser(factory.auth({ user: editor }), album.id, owner.id, { role: AlbumUserRole.Viewer }),
      ).rejects.toThrow('User is owner');
      const result = await sut.get(factory.auth({ user: owner }), album.id);
      expect(result.albumUsers.find(({ user }) => user.id === owner.id)?.role).toBe(AlbumUserRole.Owner);
    });

    it('should not let a viewer change a role', async () => {
      const { sut, ctx } = setup();
      const { album, owner, sharedWith: viewer } = await ctx.newSharedAlbum({ role: AlbumUserRole.Viewer });

      await expect(
        sut.updateUser(factory.auth({ user: viewer }), album.id, viewer.id, { role: AlbumUserRole.Editor }),
      ).rejects.toThrow('Not found or no album.share access');
      const result = await sut.get(factory.auth({ user: owner }), album.id);
      expect(result.albumUsers.find(({ user }) => user.id === viewer.id)?.role).toBe(AlbumUserRole.Viewer);
    });
  });

  describe('delete', () => {
    it.each([AlbumUserRole.Editor, AlbumUserRole.Viewer])('should not let a %s delete the album', async (role) => {
      const { sut, ctx } = setup();
      const { album, owner, sharedWith } = await ctx.newSharedAlbum({ role });

      await expect(sut.delete(factory.auth({ user: sharedWith }), album.id)).rejects.toThrow(
        'Not found or no album.delete access',
      );
      await expect(sut.get(factory.auth({ user: owner }), album.id)).resolves.toMatchObject({ id: album.id });
    });

    it('should let the owner delete the album and hide it from members', async () => {
      const { sut, ctx } = setup();
      const { album, owner, sharedWith } = await ctx.newSharedAlbum();

      await sut.delete(factory.auth({ user: owner }), album.id);

      await expect(sut.getAll(factory.auth({ user: sharedWith }), {})).resolves.toEqual([]);
      await expect(sut.get(factory.auth({ user: owner }), album.id)).rejects.toThrow(
        'Not found or no album.read access',
      );
    });
  });

  describe('update', () => {
    it('should tell the owner and the shared user, but not a stranger', async () => {
      const { sut, ctx } = setup();
      const { album, owner, sharedWith } = await ctx.newSharedAlbum();
      const { user: stranger } = await ctx.newUser();

      await sut.update(factory.auth({ user: owner }), album.id, { albumName: 'Holiday' });

      const send = ctx.getMock(ResourceRepository).send;
      expect(send).toHaveBeenCalledTimes(1);
      const [{ userIds, changed }] = send.mock.calls[0];
      expect(userIds.toSorted()).toEqual([owner.id, sharedWith.id].toSorted());
      expect(userIds).not.toContain(stranger.id);
      expect(changed).toEqual([Resource.album(album)]);
    });
  });

  describe('removeAssets', () => {
    it('should not remove assets from an album of another user', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { user: otherUser } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      const { album } = await ctx.newAlbum({ ownerId: user.id }, [asset.id]);

      await expect(sut.removeAssets(factory.auth({ user: otherUser }), album.id, { ids: [asset.id] })).rejects.toThrow(
        'Not found or no albumAsset.delete access',
      );
      await expect(ctx.get(AlbumRepository).getAssetIds(album.id, [asset.id])).resolves.toContain(asset.id);
    });

    it('should let an editor remove a trashed asset of the owner', async () => {
      const { sut, ctx } = setup();
      const { album, asset, sharedWith: editor } = await ctx.newSharedAlbum();
      await ctx.softDeleteAsset(asset.id);

      await expect(sut.removeAssets(factory.auth({ user: editor }), album.id, { ids: [asset.id] })).resolves.toEqual([
        { id: asset.id, success: true },
      ]);
      await expect(ctx.get(AlbumRepository).getAssetIds(album.id, [asset.id])).resolves.toEqual(new Set());
    });

    it('should not let a viewer remove their own asset', async () => {
      const { sut, ctx } = setup();
      const { album, sharedWith: viewer } = await ctx.newSharedAlbum({ role: AlbumUserRole.Viewer });
      const { asset } = await ctx.newAsset({ ownerId: viewer.id });
      await ctx.newAlbumAsset({ albumId: album.id, assetId: asset.id });

      await expect(sut.removeAssets(factory.auth({ user: viewer }), album.id, { ids: [asset.id] })).rejects.toThrow(
        'Not found or no albumAsset.delete access',
      );
      await expect(ctx.get(AlbumRepository).getAssetIds(album.id, [asset.id])).resolves.toContain(asset.id);
    });
  });

  describe('database triggers', () => {
    it('should cascade delete an album when the owner is deleted', async () => {
      const { ctx } = setup();
      const { user } = await ctx.newUser();
      const { album } = await ctx.newAlbum({ ownerId: user.id });

      await ctx.get(UserRepository).delete({ id: user.id }, true);

      await expect(ctx.database.selectFrom('album').selectAll().where('id', '=', album.id).execute()).resolves.toEqual(
        [],
      );
      await expect(
        ctx.database.selectFrom('album_user').selectAll().where('albumId', '=', album.id).execute(),
      ).resolves.toEqual([]);
    });
  });
});
