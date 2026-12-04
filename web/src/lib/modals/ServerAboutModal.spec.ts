import ServerAboutModal from '#lib/modals/ServerAboutModal.svelte';
import { payload } from '#test/common/payloads.ts';
import { test } from '#test/unit/fixtures.ts';
import { expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';

const osm = {
  id: 'osm',
  text: '© OpenStreetMap contributors',
  url: 'https://www.openstreetmap.org/copyright',
  licence: 'ODbL 1.0',
  licenceUrl: 'https://opendatacommons.org/licenses/odbl/1-0/',
  notices: ['This dataset is a derivative database of OpenStreetMap, available under the ODbL 1.0.'],
};

const codePointOpen = {
  id: 'codepoint-open',
  text: 'Ordnance Survey Code-Point Open',
  url: 'https://www.ordnancesurvey.co.uk/products/code-point-open',
  licence: 'OGL v3.0',
  notices: [
    'Contains Ordnance Survey data © Crown copyright and database right 2022.',
    'Contains Royal Mail data © Royal Mail copyright and database right 2022.',
  ],
};

test('credits the sources of the serving place data with their notices', async () => {
  await render(ServerAboutModal, {
    onClose: vi.fn(),
    info: payload.aboutInfo({ geocoderCredits: [osm, codePointOpen] }),
    versions: [],
  });

  const credits = page.getByRole('list', { name: 'place_data' });
  await expect.element(credits.getByRole('link', { name: osm.text })).toHaveAttribute('href', osm.url);
  await expect.element(credits.getByRole('link', { name: osm.licence })).toHaveAttribute('href', osm.licenceUrl);
  await expect
    .element(credits.getByRole('link', { name: codePointOpen.text }))
    .toHaveAttribute('href', codePointOpen.url);
  await expect
    .element(credits.getByRole('listitem').filter({ hasText: codePointOpen.text }))
    .toMatchTextContent(codePointOpen.licence);
  await expect.element(credits.getByRole('link', { name: codePointOpen.licence })).not.toBeInTheDocument();
  for (const notice of [...osm.notices, ...codePointOpen.notices]) {
    await expect.element(credits.getByText(notice)).toBeVisible();
  }
});

test('leaves out place data credits while no dataset is serving', async () => {
  await render(ServerAboutModal, { onClose: vi.fn(), info: payload.aboutInfo(), versions: [] });

  await expect.element(page.getByText('version_history', { exact: true })).toBeVisible();
  await expect.element(page.getByRole('list', { name: 'place_data' })).not.toBeInTheDocument();
});
