import { landmarkPageSize } from '#lib/constants.ts';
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

test('loads the next page of a long list as it scrolls', async ({ data, router, render, settle, api }) => {
  data.addAssets(
    Array.from({ length: landmarkPageSize + 1 }, (_, index) => landmarkAsset(`Landmark ${index}`, 'Paris')),
  );
  await router.goto(Route.landmarks());
  await render(Page, load);
  await settle();

  const cards = page.getByRole('img', { name: /^Landmark / });
  await expect.poll(() => cards.elements().length).toBe(landmarkPageSize);
  await expect.element(page.getByText(`(${landmarkPageSize + 1})`)).toBeVisible();
  expect(api.getLandmarks.calls).toEqual([{ params: { size: landmarkPageSize } }]);

  cards.elements().at(-1)!.scrollIntoView();

  await expect.poll(() => cards.elements().length).toBe(landmarkPageSize + 1);
  expect(api.getLandmarks).toHaveBeenCalledWith({
    params: { size: landmarkPageSize, cursor: String(landmarkPageSize) },
  });
});

test('waits for a retry after a page fails to load', async ({ data, router, render, settle, api }) => {
  data.addAssets(
    Array.from({ length: landmarkPageSize + 1 }, (_, index) => landmarkAsset(`Landmark ${index}`, 'Paris')),
  );
  await router.goto(Route.landmarks());
  await render(Page, load);
  await settle();
  api.on({ getLandmarks: () => ({ status: 500, json: { message: 'Server error', statusCode: 500 } }) });

  const cards = page.getByRole('img', { name: /^Landmark / });
  cards.elements().at(-1)!.scrollIntoView();
  const retry = page.getByRole('button', { name: 'retry' });
  await expect.element(retry).toBeVisible();
  await settle();

  expect(api.getLandmarks.calls).toHaveLength(2);

  api.on({ getLandmarks: ({ params = {} }) => ({ json: data.landmarks(params) }) });
  await retry.click();

  await expect.poll(() => cards.elements().length).toBe(landmarkPageSize + 1);
  await expect.element(retry).not.toBeInTheDocument();
  expect(api.getLandmarks.calls).toHaveLength(3);
});

test('shows a landmark that a later page repeats once', async ({ data, router, render, settle, api }) => {
  const names = ['Eiffel Tower', 'Louvre', "Musée d'Orsay"];
  const assets = names.map((landmark) => landmarkAsset(landmark, 'Paris'));
  data.addAssets(assets);
  const [eiffel, louvre, orsay] = assets.map(({ id }, index) => ({
    countryCode: 'FR',
    state: null,
    city: 'Paris',
    landmark: names[index],
    assetCount: 1,
    coverAssetId: id,
  }));
  api.on({
    getLandmarks: ({ params = {} }) => ({
      json: params.cursor
        ? { items: [louvre, orsay], total: 3, nextCursor: null }
        : { items: [eiffel, louvre], total: 3, nextCursor: 'next' },
    }),
  });
  await router.goto(Route.landmarks());
  await render(Page, load);
  await settle();

  page.getByRole('img', { name: 'Louvre', exact: true }).element().scrollIntoView();

  await expect.element(page.getByRole('img', { name: "Musée d'Orsay", exact: true })).toBeInTheDocument();
  expect(page.getByRole('img', { name: 'Louvre', exact: true }).elements()).toHaveLength(1);
  expect(page.getByRole('img', { name: 'Eiffel Tower', exact: true }).elements()).toHaveLength(1);
});

test('filters the landmarks by name or city on the server', async ({ data, router, render, settle, api }) => {
  data.addAssets([landmarkAsset('Eiffel Tower', 'Paris'), landmarkAsset('Pont du Gard', 'Vers-Pont-du-Gard')]);
  await router.goto(Route.landmarks());
  await render(Page, load);
  await settle();

  await page.getByPlaceholder('search_landmarks').fill(' paris ');

  await expect.element(page.getByRole('img', { name: 'Pont du Gard', exact: true })).not.toBeInTheDocument();
  await expect.element(page.getByRole('img', { name: 'Eiffel Tower', exact: true })).toBeInTheDocument();
  await expect.element(page.getByText('(1)')).toBeVisible();
  expect(api.getLandmarks).toHaveBeenCalledWith({ params: { query: 'paris', size: landmarkPageSize } });
});

test('loads a repeated search again from the server', async ({ data, router, render, settle, api }) => {
  const eiffel = landmarkAsset('Eiffel Tower', 'Paris');
  data.addAssets([eiffel, landmarkAsset('Louvre', 'Paris'), landmarkAsset('Pont du Gard', 'Vers-Pont-du-Gard')]);
  await router.goto(Route.landmarks());
  await render(Page, load);
  await settle();
  const search = page.getByPlaceholder('search_landmarks');
  const pontDuGard = page.getByRole('img', { name: 'Pont du Gard', exact: true });
  await search.fill('paris');
  await expect.element(pontDuGard).not.toBeInTheDocument();
  await search.fill('');
  await expect.element(pontDuGard).toBeInTheDocument();
  data.deleteAssets([eiffel.id], true);

  await search.fill('paris');

  await expect.element(pontDuGard).not.toBeInTheDocument();
  await expect.element(page.getByRole('img', { name: 'Eiffel Tower', exact: true })).not.toBeInTheDocument();
  await expect.element(page.getByRole('img', { name: 'Louvre', exact: true })).toBeInTheDocument();
  expect(api.getLandmarks.calls).toEqual([
    { params: { size: landmarkPageSize } },
    { params: { query: 'paris', size: landmarkPageSize } },
    { params: { query: 'paris', size: landmarkPageSize } },
  ]);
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
