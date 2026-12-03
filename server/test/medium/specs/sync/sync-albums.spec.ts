import { SyncEntityType, SyncRequestType } from 'src/enum.js';
import { SyncTestContext } from 'test/medium.factory.js';
import { getKyselyDB } from 'test/utils.js';

const setup = async () => {
  const db = await getKyselyDB();
  const ctx = new SyncTestContext(db);
  const { auth } = await ctx.newSyncAuthUser();

  await ctx.newAlbum({ ownerId: auth.user.id, isPinned: true });
  await ctx.newAlbum({ ownerId: auth.user.id, isPinned: false });

  return { auth, ctx };
};

describe('album sync', () => {
  it('should send the pinned state in AlbumsV3', async () => {
    const { auth, ctx } = await setup();

    const response = await ctx.syncStream(auth, [SyncRequestType.AlbumsV3]);

    const albums = response.filter(({ type }) => type === SyncEntityType.AlbumV3);
    expect(albums).toHaveLength(2);
    expect(albums.map(({ data }) => data.isPinned).sort((a, b) => Number(a) - Number(b))).toEqual([false, true]);
    expect(response.at(-1)).toEqual(expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }));
  });

  it('should not send the pinned state in AlbumsV2', async () => {
    const { auth, ctx } = await setup();

    const response = await ctx.syncStream(auth, [SyncRequestType.AlbumsV2]);

    const albums = response.filter(({ type }) => type === SyncEntityType.AlbumV2);
    expect(albums).toHaveLength(2);
    for (const album of albums) {
      expect(album.data).not.toHaveProperty('isPinned');
    }
    expect(response.at(-1)).toEqual(expect.objectContaining({ type: SyncEntityType.SyncCompleteV1 }));
  });
});
