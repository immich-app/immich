import en from '#i18n/en.json';
import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import AlbumOptionsModal from '#lib/modals/AlbumOptionsModal.svelte';
import { getAllAlbumsQuery } from '#lib/queries/album.query.ts';
import { queryClient } from '#lib/queries/client.ts';
import type { MockData } from '#test/common/data.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { addMessages, init } from 'svelte-i18n';
import { beforeAll, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';

beforeAll(async () => {
  addMessages('en', { items_count: en.items_count });
  await init({ fallbackLocale: 'en', initialLocale: 'en' });
});

const setupSharedAlbum = async (data: MockData) => {
  data.user.name = 'Alice';
  await authManager.load();
  const editor = factory.user({ name: 'Bob' });
  const viewer = factory.user({ name: 'Charlie' });
  const assets = [
    factory.asset({ ownerId: data.user.id }),
    factory.asset({ ownerId: data.user.id }),
    factory.asset({ ownerId: editor.id }),
  ];
  const album = factory.album({
    albumUsers: factory.albumUsers({ owner: data.user, editors: [editor], viewers: [viewer] }),
  });
  data.addAssets(assets).addAlbums(album).addToAlbum(album.id, assets);
  const [listAlbum] = data.albumList();
  queryClient.setQueryData(getAllAlbumsQuery().queryKey, [listAlbum]);
  return listAlbum;
};

test('shows per-user contribution counts in a shared album', async ({ data, settle, api, app }) => {
  const album = await setupSharedAlbum(data);

  await render(AlbumOptionsModal, { album, onClose: () => {} });
  await settle();

  expect(api.getAlbumContributions).toHaveBeenCalledWith({ params: { id: album.id } });
  await expect.element(app.albumOptions.text('2 items')).toBeVisible();
  await expect.element(app.albumOptions.text('1 item')).toBeVisible();
  await expect.element(app.albumOptions.text('0 items')).not.toBeInTheDocument();
});

test('keeps contribution counts after changing a setting', async ({ data, settle, api, app }) => {
  const album = await setupSharedAlbum(data);
  await render(AlbumOptionsModal, { album, onClose: () => {} });
  await settle();
  const refetch = Promise.withResolvers<void>();
  api.on({
    getAlbumContributions: async () => {
      await refetch.promise;
      return { status: 200, json: data.albumContributions(album.id) };
    },
  });

  await app.albumOptions.commentsSwitch.click();

  await expect.poll(() => api.getAlbumContributions.calls).toHaveLength(2);
  await expect.element(app.albumOptions.text('2 items')).toBeVisible();
  refetch.resolve();
  await settle();
  expect(api.updateAlbumInfo).toHaveBeenCalledWith({
    params: { id: album.id },
    body: { isActivityEnabled: false },
  });
});

test('does not show contribution counts for a non-shared album', async ({ data, settle, api, app }) => {
  data.user.name = 'Alice';
  await authManager.load();
  const asset = factory.asset({ ownerId: data.user.id });
  const album = factory.album({ albumUsers: factory.albumUsers({ owner: data.user }) });
  data.addAssets(asset).addAlbums(album).addToAlbum(album.id, asset);

  await render(AlbumOptionsModal, { album, onClose: () => {} });
  await settle();

  await expect.element(app.albumOptions.text('Alice')).toBeVisible();
  await expect.element(app.albumOptions.text('1 item')).not.toBeInTheDocument();
  expect(api.getAlbumContributions).not.toHaveBeenCalled();
});
