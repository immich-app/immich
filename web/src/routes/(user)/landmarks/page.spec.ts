import { landmarkRenderBatch } from '#lib/constants.ts';
import { Route } from '#lib/route.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { expect } from 'vitest';
import { page } from 'vitest/browser';
import Page from './+page.svelte';
import { load } from './+page.ts';

const landmarkAsset = (landmark: string, city: string) =>
  factory.asset({ exifInfo: { city, country: 'France', location: factory.location({ landmark }) } });

test('lists a card for each landmark with the credit', async ({ data, router, render, settle }) => {
  data.addAssets([landmarkAsset('Eiffel Tower', 'Paris'), landmarkAsset('Pont du Gard', 'Vers-Pont-du-Gard')]);
  await router.goto(Route.landmarks());

  await render(Page, load);
  await settle();

  await expect.element(page.getByRole('img', { name: 'Eiffel Tower', exact: true })).toBeInTheDocument();
  await expect.element(page.getByRole('img', { name: 'Pont du Gard', exact: true })).toBeInTheDocument();
  await expect.element(page.getByRole('link', { name: 'openstreetmap_contributors' })).toBeVisible();
});

test('builds the cards of a long list as it scrolls', async ({ data, router, render, settle }) => {
  data.addAssets(
    Array.from({ length: landmarkRenderBatch + 1 }, (_, index) => landmarkAsset(`Landmark ${index}`, 'Paris')),
  );
  await router.goto(Route.landmarks());
  await render(Page, load);
  await settle();

  const cards = page.getByRole('img', { name: /^Landmark / });
  await expect.poll(() => cards.elements().length).toBe(landmarkRenderBatch);
  await expect.element(page.getByText(`(${landmarkRenderBatch + 1})`)).toBeVisible();

  cards.elements().at(-1)!.scrollIntoView();

  await expect.poll(() => cards.elements().length).toBe(landmarkRenderBatch + 1);
});

test('filters the landmarks by name or city', async ({ data, router, render, settle }) => {
  data.addAssets([landmarkAsset('Eiffel Tower', 'Paris'), landmarkAsset('Pont du Gard', 'Vers-Pont-du-Gard')]);
  await router.goto(Route.landmarks());
  await render(Page, load);
  await settle();

  await page.getByPlaceholder('search_landmarks').fill('paris');

  await expect.element(page.getByRole('img', { name: 'Eiffel Tower', exact: true })).toBeInTheDocument();
  await expect.element(page.getByRole('img', { name: 'Pont du Gard', exact: true })).not.toBeInTheDocument();
});

test('shows an empty page without landmarks', async ({ data, router, render, settle }) => {
  data.addAssets(factory.asset({ exifInfo: { city: 'Paris', country: 'France' } }));
  await router.goto(Route.landmarks());

  await render(Page, load);
  await settle();

  await expect.element(page.getByText('no_landmarks')).toBeVisible();
  await expect.element(page.getByRole('link', { name: 'openstreetmap_contributors' })).not.toBeInTheDocument();
});

test('opens the cover asset of a landmark', async ({ data, router, render, settle, api, app }) => {
  const asset = landmarkAsset('Eiffel Tower', 'Paris');
  data.addAssets(asset);
  await router.goto(Route.landmarks());
  await render(Page, load);
  await settle();

  await page.getByRole('button', { name: /^Eiffel Tower/ }).click();
  await settle();

  expect(api.getAssetInfo).toHaveBeenCalledWith({ params: expect.objectContaining({ id: asset.id }) });
  await expect.element(app.explore.assetViewer).toBeInTheDocument();
});
