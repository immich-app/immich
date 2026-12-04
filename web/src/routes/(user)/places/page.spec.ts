import { Route } from '#lib/route.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { expect } from 'vitest';
import { page } from 'vitest/browser';
import Page from './+page.svelte';
import { load } from './+page.ts';

test('lists a card for each city', async ({ data, router, render, settle, app }) => {
  data.addAssets([
    factory.asset({ exifInfo: { city: 'Paris', country: 'France' } }),
    factory.asset({ exifInfo: { city: 'Tokyo', country: 'Japan' } }),
    factory.asset(),
  ]);
  await router.goto(Route.places());

  await render(Page, load);
  await settle();

  await expect.element(app.places.card('Paris')).toBeInTheDocument();
  await expect.element(app.places.card('Tokyo')).toBeInTheDocument();
  await expect.element(page.getByText('France')).not.toBeInTheDocument();
});

test('keeps cities of the same name in different states apart', async ({ data, router, render, settle, app }) => {
  data.addAssets([
    factory.asset({ exifInfo: { city: 'Springfield', state: 'Illinois', country: 'United States' } }),
    factory.asset({ exifInfo: { city: 'Springfield', state: 'Missouri', country: 'United States' } }),
  ]);
  await router.goto(Route.places());

  await render(Page, load);
  await settle();

  await expect.element(app.places.card('Springfield').nth(1)).toBeInTheDocument();
  const hrefs = page
    .getByRole('link', { name: /^Springfield/ })
    .elements()
    .map((link) => link.getAttribute('href'));
  await expect.element(page.getByText('Illinois, United States')).toBeVisible();
  await expect.element(page.getByText('Missouri, United States')).toBeVisible();
  expect(hrefs).toHaveLength(2);
  expect(hrefs).toEqual(
    expect.arrayContaining([
      Route.search({ country: 'United States', state: 'Illinois', city: 'Springfield' }),
      Route.search({ country: 'United States', state: 'Missouri', city: 'Springfield' }),
    ]),
  );
});

test('shows asset counts and the credit once photos have geocoder answers', async ({
  data,
  router,
  render,
  settle,
}) => {
  data.addAssets([
    factory.asset({ exifInfo: { city: 'Paris', country: 'France', location: factory.location() } }),
    factory.asset({ exifInfo: { city: 'Paris', country: 'France' } }),
  ]);
  await router.goto(Route.places());

  await render(Page, load);
  await settle();

  await expect.element(page.getByText('items_count')).toBeVisible();
  await expect.element(page.getByRole('link', { name: 'openstreetmap_contributors' })).toBeVisible();
});

test('shows no counts or credit without geocoder answers', async ({ data, router, render, settle, app }) => {
  data.addAssets(factory.asset({ exifInfo: { city: 'Paris', country: 'France' } }));
  await router.goto(Route.places());

  await render(Page, load);
  await settle();

  await expect.element(app.places.card('Paris')).toBeInTheDocument();
  await expect.element(page.getByText('items_count')).not.toBeInTheDocument();
  await expect.element(page.getByRole('link', { name: 'openstreetmap_contributors' })).not.toBeInTheDocument();
});
