import { exploreGeoSummaryLimit } from '#lib/constants.ts';
import { assetViewerManager } from '#lib/managers/asset-viewer-manager.svelte.ts';
import { userPreferencesManager } from '#lib/managers/user-preferences-manager.svelte.ts';
import { Route } from '#lib/route.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { GeoSummaryGroup } from '@immich/sdk';
import { expect } from 'vitest';
import { page } from 'vitest/browser';
import Page from './+page.svelte';
import { load } from './+page.ts';

test.afterEach(() => {
  userPreferencesManager.memories = { showUpcoming: false, onlyFavorites: false };
});

test('loads only favorite memories when that preference is set', async ({ router, render, settle, api }) => {
  userPreferencesManager.memories = { showUpcoming: false, onlyFavorites: true };
  await router.goto(Route.explore());

  await render(Page, load);
  await settle();

  expect(api.searchMemories).toHaveBeenCalledWith({ params: expect.objectContaining({ isSaved: true }) });
});

test('recently added preview opens the asset', async ({ data, router, render, settle, app, api }) => {
  const asset = factory.asset();
  data.addAssets(asset);
  await router.goto(Route.explore());
  await render(Page, load);
  await settle();

  await app.explore.recentlyAdded.click();
  await settle();

  expect(api.getAssetInfo).toHaveBeenCalledWith({ params: expect.objectContaining({ id: asset.id }) });
  await expect.element(app.explore.assetViewer).toBeInTheDocument();
});

test('recently added preview shows changes made elsewhere', async ({ data, router, render, settle, app }) => {
  const asset = factory.asset();
  data.addAssets(asset);
  await router.goto(Route.explore());
  await render(Page, load);
  await settle();
  await app.explore.recentlyAdded.click();
  await expect.element(app.explore.assetViewer).toBeInTheDocument();
  await app.explore.closeViewerButton.click();
  await expect.element(app.explore.assetViewer).not.toBeInTheDocument();
  data.updateAsset(asset.id, { isFavorite: true });

  await app.explore.recentlyAdded.click();
  await settle();

  await expect.element(app.explore.unfavoriteButton).toBeInTheDocument();
});

test('lists people without asking for hidden ones', async ({ data, router, render, settle, app, api }) => {
  data.addPeople(factory.person({ name: 'Alice' }));
  await router.goto(Route.explore());

  await render(Page, load);
  await settle();

  await expect.element(app.explore.person('Alice')).toBeVisible();
  expect(api.getAllPeople).toHaveBeenCalledWith({ params: { withHidden: false } });
});

test('shows countries, landmarks and the credit once photos have geocoder answers', async ({
  data,
  router,
  render,
  settle,
  app,
  api,
}) => {
  const asset = factory.asset({ exifInfo: { city: 'Paris', country: 'France', location: factory.location() } });
  data.addAssets(asset);
  assetViewerManager.showAssetViewer(false);
  await router.goto(Route.explore());

  await render(Page, load);
  await settle();

  await expect.element(page.getByText('countries', { exact: true })).toBeVisible();
  await expect
    .element(page.getByRole('link', { name: /^France/ }))
    .toHaveAttribute('href', Route.search({ country: 'France' }));
  await expect.element(page.getByRole('link', { name: 'openstreetmap_contributors' })).toBeVisible();

  await page.getByRole('button', { name: /^Eiffel Tower/ }).click();
  await settle();

  expect(api.getAssetInfo).toHaveBeenCalledWith({ params: expect.objectContaining({ id: asset.id }) });
  await expect.element(app.explore.assetViewer).toBeInTheDocument();
});

test('shows the page without waiting for the countries and landmarks', async ({
  data,
  router,
  render,
  settle,
  api,
}) => {
  data.addAssets(factory.asset({ exifInfo: { city: 'Paris', country: 'France', location: factory.location() } }));
  const summary = Promise.withResolvers<void>();
  api.on({
    getGeoSummary: async ({ params }) => {
      await summary.promise;
      return { json: data.geoSummary(params) };
    },
  });
  await router.goto(Route.explore());

  await render(Page, load);

  await expect.element(page.getByText('places', { exact: true })).toBeVisible();
  await expect.element(page.getByText('countries', { exact: true })).not.toBeInTheDocument();

  summary.resolve();
  await settle();

  await expect.element(page.getByText('countries', { exact: true })).toBeVisible();
  expect(api.getGeoSummary).toHaveBeenCalledWith({
    params: { groups: [GeoSummaryGroup.Countries, GeoSummaryGroup.Landmarks], limit: exploreGeoSummaryLimit },
  });
});

test('shows no countries, landmarks or credit without geocoder answers', async ({ data, router, render, settle }) => {
  data.addAssets(factory.asset({ exifInfo: { city: 'Paris', country: 'France' } }));
  await router.goto(Route.explore());

  await render(Page, load);
  await settle();

  await expect.element(page.getByText('countries', { exact: true })).not.toBeInTheDocument();
  await expect.element(page.getByText('landmarks', { exact: true })).not.toBeInTheDocument();
  await expect.element(page.getByRole('link', { name: 'openstreetmap_contributors' })).not.toBeInTheDocument();
});
