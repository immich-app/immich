import DetailPanelDuplicates from '#lib/components/asset-viewer/DetailPanelDuplicates.svelte';
import { Route } from '#lib/route.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';

test('the suggested asset links to its likely duplicates', async ({ data }) => {
  const assets = [factory.asset(), factory.asset()];
  data.addDuplicates(assets);
  const [{ duplicateId }] = data.duplicateList();

  await render(DetailPanelDuplicates, { asset: assets[0], isOwner: true });

  await expect
    .element(page.getByRole('link', { name: 'asset_has_duplicates', exact: true }))
    .toHaveAttribute('href', Route.duplicatesUtility({ duplicateId }));
  await expect.element(page.getByText('asset_has_duplicates_hint', { exact: true })).toBeVisible();
});

test('another asset of the group is shown as a likely duplicate', async ({ data }) => {
  const assets = [factory.asset(), factory.asset()];
  data.addDuplicates(assets);

  await render(DetailPanelDuplicates, { asset: assets[1], isOwner: true });

  await expect.element(page.getByRole('link', { name: 'asset_duplicate_of', exact: true })).toBeVisible();
  await expect.element(page.getByText('asset_duplicate_of_hint', { exact: true })).toBeVisible();
});

test('duplicates are not loaded for assets of other users', async ({ data, settle, api }) => {
  const assets = [factory.asset(), factory.asset()];
  data.addDuplicates(assets);

  await render(DetailPanelDuplicates, { asset: assets[0], isOwner: false });
  await settle();

  expect(api.getAssetDuplicates).not.toHaveBeenCalled();
  await expect.element(page.getByRole('link')).not.toBeInTheDocument();
});
