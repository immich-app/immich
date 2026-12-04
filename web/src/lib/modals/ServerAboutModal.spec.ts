import ServerAboutModal from '#lib/modals/ServerAboutModal.svelte';
import { test } from '#test/unit/fixtures.ts';
import { renderWithTooltips } from '#test/unit/helpers.ts';
import { expect, vi } from 'vitest';
import { page } from 'vitest/browser';

const info = {
  version: 'v3.5.0',
  versionUrl: 'https://github.com/immich-app/immich/releases/tag/v3.5.0',
  licensed: false,
};

test('lists the place name sources of the serving geocoder dataset', async () => {
  await renderWithTooltips(ServerAboutModal, {
    onClose: vi.fn(),
    versions: [],
    info: {
      ...info,
      geocoderCredits: [
        {
          id: 'osm',
          text: '© OpenStreetMap contributors',
          url: 'https://www.openstreetmap.org/copyright',
          licence: 'ODbL 1.0',
          licenceUrl: 'https://opendatacommons.org/licenses/odbl/1-0/',
        },
        {
          id: 'codepoint-open',
          text: 'Ordnance Survey Code-Point Open',
          url: 'https://www.ordnancesurvey.co.uk/products/code-point-open',
          licence: 'OGL v3.0',
          notices: [
            'Contains Ordnance Survey data © Crown copyright and database right 2022.',
            'Contains Royal Mail data © Royal Mail copyright and database right 2022.',
          ],
        },
      ],
    },
  });

  await expect
    .element(page.getByRole('link', { name: '© OpenStreetMap contributors' }))
    .toHaveAttribute('href', 'https://www.openstreetmap.org/copyright');
  await expect
    .element(page.getByRole('link', { name: 'ODbL 1.0' }))
    .toHaveAttribute('href', 'https://opendatacommons.org/licenses/odbl/1-0/');
  await expect.element(page.getByText('OGL v3.0')).toBeVisible();
  await expect
    .element(page.getByText('Contains Ordnance Survey data © Crown copyright and database right 2022.'))
    .toBeVisible();
  await expect
    .element(page.getByText('Contains Royal Mail data © Royal Mail copyright and database right 2022.'))
    .toBeVisible();
});

test('shows no place name sources without a serving geocoder dataset', async () => {
  await renderWithTooltips(ServerAboutModal, { onClose: vi.fn(), versions: [], info });

  await expect.element(page.getByText('place_name_sources')).not.toBeInTheDocument();
});
