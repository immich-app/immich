import DetailPanelLocation from '#lib/components/asset-viewer/DetailPanelLocation.svelte';
import { openStreetMapCopyrightUrl } from '#lib/constants.ts';
import { Route } from '#lib/route.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { renderWithTooltips } from '#test/unit/helpers.ts';
import { expect, vi } from 'vitest';
import { page } from 'vitest/browser';

const geocodedExif = {
  latitude: 48.8584,
  longitude: 2.2945,
  city: 'Paris',
  state: 'Île-de-France',
  country: 'France',
};

const credit = () => page.getByRole('link', { name: 'openstreetmap_contributors' });

test('shows the landmark first, then linked place names, the full address and the credit', async () => {
  const location = factory.location();
  const asset = factory.asset({ exifInfo: { ...geocodedExif, location } });

  await renderWithTooltips(DetailPanelLocation, { asset, isOwner: true });

  await expect.element(page.getByText('Eiffel Tower', { exact: true })).toBeVisible();
  await expect
    .element(page.getByRole('link', { name: 'Paris', exact: true }))
    .toHaveAttribute('href', Route.search({ country: 'France', state: 'Île-de-France', city: 'Paris' }));
  await expect
    .element(page.getByRole('link', { name: 'France', exact: true }))
    .toHaveAttribute('href', Route.search({ country: 'France' }));
  await expect.element(page.getByText(location.answer.displayName!)).toBeVisible();
  await expect.element(credit()).toHaveAttribute('href', openStreetMapCopyrightUrl);
  await expect.element(page.getByRole('button', { name: 'edit_location' })).toBeVisible();
});

test('copies the full address', async () => {
  const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  const location = factory.location();
  const asset = factory.asset({ exifInfo: { ...geocodedExif, location } });
  await renderWithTooltips(DetailPanelLocation, { asset, isOwner: false });

  await page.getByRole('button', { name: 'copy_to_clipboard' }).click();

  expect(writeText).toHaveBeenCalledWith(location.answer.displayName);
});

test('leaves out the full address for a city level answer', async () => {
  const location = factory.location({
    landmark: null,
    answer: { displayName: 'Paris, Île-de-France, France', address: { city: 'Paris', country: 'France' } },
  });
  const asset = factory.asset({ exifInfo: { ...geocodedExif, location } });

  await renderWithTooltips(DetailPanelLocation, { asset, isOwner: false });

  await expect.element(page.getByRole('link', { name: 'Paris', exact: true })).toBeVisible();
  await expect.element(page.getByRole('button', { name: 'copy_to_clipboard' })).not.toBeInTheDocument();
  await expect.element(credit()).toBeVisible();
});

test('looks as before without a geocoder answer', async () => {
  const asset = factory.asset({ exifInfo: geocodedExif });

  await renderWithTooltips(DetailPanelLocation, { asset, isOwner: true });

  await expect.element(page.getByText('Paris', { exact: true })).toBeVisible();
  await expect.element(page.getByRole('link', { name: 'Paris', exact: true })).not.toBeInTheDocument();
  await expect.element(credit()).not.toBeInTheDocument();
  await expect.element(page.getByTitle('edit_location')).toBeVisible();
});

test('offers to add a location when the geocoder found nothing at the point', async () => {
  const location = factory.location({ landmark: null, countryCode: null, landmarkSource: null, answer: {} });
  const asset = factory.asset({
    exifInfo: { latitude: 0, longitude: -160, city: null, state: null, country: null, location },
  });

  await renderWithTooltips(DetailPanelLocation, { asset, isOwner: true });

  await expect.element(page.getByText('add_a_location')).toBeVisible();
  await expect.element(credit()).not.toBeInTheDocument();
});
