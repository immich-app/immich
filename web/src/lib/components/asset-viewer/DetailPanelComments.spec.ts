import DetailPanelComments from '#lib/components/asset-viewer/DetailPanelComments.svelte';
import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { renderWithTooltips } from '#test/unit/helpers.ts';
import { expect } from 'vitest';
import { page, userEvent } from 'vitest/browser';

test('shows existing comments', async ({ data, settle }) => {
  await authManager.load();
  const asset = factory.asset();
  data.addAssets(asset);
  data.addAssetComment(asset.id, 'Is this Lake Vättern?');

  await renderWithTooltips(DetailPanelComments, { asset, isOwner: true });
  await settle();

  await expect.element(page.getByText('Is this Lake Vättern?')).toBeVisible();
  await expect.element(page.getByText('no_comments_yet')).not.toBeInTheDocument();
});

test('adds a comment with Enter', async ({ data, settle, api }) => {
  await authManager.load();
  const asset = factory.asset();
  data.addAssets(asset);

  await renderWithTooltips(DetailPanelComments, { asset, isOwner: true });
  await settle();
  await expect.element(page.getByText('no_comments_yet')).toBeVisible();

  await page.getByPlaceholder('add_a_comment').fill('  summer 2019  ');
  await userEvent.keyboard('{Enter}');
  await settle();

  expect(api.createAssetComment).toHaveBeenCalledWith({
    params: { id: asset.id },
    body: { comment: 'summer 2019' },
  });
  await expect.element(page.getByText('summer 2019')).toBeVisible();
  await expect.element(page.getByPlaceholder('add_a_comment')).toHaveValue('');
});

test('removes a comment', async ({ data, settle, api }) => {
  await authManager.load();
  const asset = factory.asset();
  data.addAssets(asset);
  const comment = data.addAssetComment(asset.id, 'remove me');

  await renderWithTooltips(DetailPanelComments, { asset, isOwner: true });
  await settle();

  await page.getByRole('button', { name: 'comment_options' }).click();
  await page.getByRole('menuitem', { name: 'remove' }).click();
  await settle();

  expect(api.deleteAssetComment).toHaveBeenCalledWith({ params: { id: asset.id, commentId: comment.id } });
  await expect.element(page.getByText('remove me')).not.toBeInTheDocument();
});

test("hides the remove option on other users' comments on someone else's photo", async ({ data, settle }) => {
  await authManager.load();
  const asset = factory.asset();
  data.addAssets(asset);
  data.addAssetComment(asset.id, 'not yours', factory.user());

  await renderWithTooltips(DetailPanelComments, { asset, isOwner: false });
  await settle();

  await expect.element(page.getByText('not yours')).toBeVisible();
  await expect.element(page.getByRole('button', { name: 'comment_options' })).not.toBeInTheDocument();
});
