import en from '#i18n/en.json';
import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import AlbumOptionsModal from '#lib/modals/AlbumOptionsModal.svelte';
import { getAllAlbumsQuery } from '#lib/queries/album.query.ts';
import { queryClient } from '#lib/queries/client.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { addMessages, init } from 'svelte-i18n';
import { beforeAll, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';

beforeAll(async () => {
  addMessages('en', { items_count: en.items_count });
  await init({ fallbackLocale: 'en', initialLocale: 'en' });
});

test('shows per-user contribution counts in a shared album', async ({ data, settle, api }) => {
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

  await render(AlbumOptionsModal, { album: listAlbum, onClose: () => {} });
  await settle();

  expect(api.getAlbumInfo).toHaveBeenCalledWith({ params: { id: album.id } });
  await expect.element(page.getByText('2 items', { exact: true })).toBeVisible();
  await expect.element(page.getByText('1 item', { exact: true })).toBeVisible();
  await expect.element(page.getByText('0 items', { exact: true })).not.toBeInTheDocument();
});

test('does not show contribution counts for a non-shared album', async ({ data, settle }) => {
  data.user.name = 'Alice';
  await authManager.load();
  const asset = factory.asset({ ownerId: data.user.id });
  const album = factory.album({ albumUsers: factory.albumUsers({ owner: data.user }) });
  data.addAssets(asset).addAlbums(album).addToAlbum(album.id, asset);

  await render(AlbumOptionsModal, { album, onClose: () => {} });
  await settle();

  await expect.element(page.getByText('Alice', { exact: true })).toBeVisible();
  await expect.element(page.getByText('1 item', { exact: true })).not.toBeInTheDocument();
});
