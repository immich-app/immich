import SlideshowMetadataOverlay from '#lib/components/asset-viewer/SlideshowMetadataOverlay.svelte';
import { slideshowStore } from '#lib/stores/slideshow.store.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';

const place = { city: 'Paris', state: 'Île-de-France', country: 'France' };

test.beforeEach(() => {
  slideshowStore.slideshowShowMetadataOverlay.set(true);
  return () => slideshowStore.slideshowShowMetadataOverlay.set(false);
});

test('puts the landmark on the location line and credits OpenStreetMap', async () => {
  const asset = factory.asset({ exifInfo: { ...place, location: factory.location() } });

  await render(SlideshowMetadataOverlay, { asset });

  await expect.element(page.getByText('Eiffel Tower, Paris, Île-de-France, France')).toBeVisible();
  await expect.element(page.getByRole('link', { name: 'openstreetmap_contributors' })).toBeVisible();
});

test('shows the location line as before without a geocoder answer', async () => {
  const asset = factory.asset({ exifInfo: place });

  await render(SlideshowMetadataOverlay, { asset });

  await expect.element(page.getByText('Paris, Île-de-France, France')).toBeVisible();
  await expect.element(page.getByRole('link', { name: 'openstreetmap_contributors' })).not.toBeInTheDocument();
});
