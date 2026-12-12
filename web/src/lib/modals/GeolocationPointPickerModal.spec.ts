import { openStreetMapCopyrightUrl } from '#lib/constants.ts';
import GeolocationPointPickerModal from '#lib/modals/GeolocationPointPickerModal.svelte';
import { lang } from '#lib/stores/preferences.store.ts';
import { test } from '#test/unit/fixtures.ts';
import { get } from 'svelte/store';
import { expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';

vi.mock('#lib/components/shared-components/map/Map.svelte', () => ({
  default: () => ({ addClipMapMarker: vi.fn() }),
}));

const place = {
  name: 'Fixture Crossing',
  latitude: 39,
  longitude: -108,
  admin1name: 'Colorado',
  admin2name: 'Mesa County',
};

test('shows the geocoder location line and selects its coordinates', async ({ data }) => {
  data.addPlaces({
    ...place,
    country: 'United States',
    countryCode: 'US',
    type: 'town',
  });
  data.addPlaces({ ...place, name: 'Fixture Museum', country: 'United States', type: 'museum' });
  const onClose = vi.fn();
  await render(GeolocationPointPickerModal, { onClose });

  await page.getByPlaceholder('search_places').fill('Fixture');
  await expect
    .element(page.getByRole('button', { name: 'Fixture Museum, Mesa County, Colorado, United States' }))
    .toBeVisible();
  await page.getByRole('button', { name: 'Fixture Crossing, Mesa County, Colorado, United States' }).click();
  await page.getByRole('button', { name: 'confirm' }).click();
  expect(onClose).toHaveBeenCalledWith({ lat: 39, lng: -108 });
});

test('credits OpenStreetMap beside geocoder results', async ({ data }) => {
  data.addPlaces({ ...place, country: 'United States', countryCode: 'US', type: 'town' });
  await render(GeolocationPointPickerModal, { onClose: vi.fn() });

  await page.getByPlaceholder('search_places').fill('Fixture');

  await expect
    .element(page.getByRole('link', { name: 'openstreetmap_contributors' }))
    .toHaveAttribute('href', openStreetMapCopyrightUrl);
});

test('labels a place without a country from its own parts', async ({ data }) => {
  data.addPlaces(place);
  await render(GeolocationPointPickerModal, { onClose: vi.fn() });

  await page.getByPlaceholder('search_places').fill('Fixture');
  await expect.element(page.getByRole('button', { name: 'Fixture Crossing, Mesa County, Colorado' })).toBeVisible();
  await expect.element(page.getByRole('link', { name: 'openstreetmap_contributors' })).toBeVisible();
});

test('skips missing and repeated parts of a geocoder label', async ({ data }) => {
  data.addPlaces({
    ...place,
    name: 'Paris',
    admin2name: 'Paris',
    admin1name: '',
    country: 'France',
  });
  await render(GeolocationPointPickerModal, { onClose: vi.fn() });

  await page.getByPlaceholder('search_places').fill('Paris');
  await expect.element(page.getByRole('button', { name: 'Paris, France' })).toBeVisible();
});

test('searches places in the interface language', async ({ data, api }) => {
  const previous = get(lang);
  lang.set('nb-NO');
  data.addPlaces({ ...place, country: 'United States', countryCode: 'US', type: 'town' });

  try {
    await render(GeolocationPointPickerModal, { onClose: vi.fn() });

    await page.getByPlaceholder('search_places').fill('Fixture');
    await expect
      .element(page.getByRole('button', { name: 'Fixture Crossing, Mesa County, Colorado, United States' }))
      .toBeVisible();
    expect(api.searchPlaces).toHaveBeenCalledWith({ params: { name: 'Fixture', lang: 'nb-NO,nb,no,en' } });
  } finally {
    lang.set(previous);
  }
});
