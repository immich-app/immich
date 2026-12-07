import { UUID_REGEX } from '#lib/constants.ts';
import { Route } from '#lib/route.ts';
import type { MockData } from '#test/common/data.ts';
import type { App } from '#test/unit/app.ts';
import { test } from '#test/unit/fixtures.ts';
import {
  ConfigSource,
  GeocoderPhase,
  GeocoderPlaceSearch,
  GeocoderPreset,
  GeocoderSource,
  GeocoderUpdates,
  ManualJobName,
} from '@immich/sdk';
import { describe, expect } from 'vitest';
import { page } from 'vitest/browser';
import Page from './+page.svelte';
import { load } from './+page.ts';

const selection = {
  region: 'planet',
  mode: 'admin-minimal',
  quality: 'simplified',
  poiTier: 'none',
  water: 'none',
  names: 'en',
};
const credit = {
  id: 'osm',
  text: '© OpenStreetMap contributors',
  url: 'https://www.openstreetmap.org/copyright',
  licence: 'ODbL 1.0',
  licenceUrl: 'https://opendatacommons.org/licenses/odbl/1-0/',
  notices: ['This dataset is a derivative database of OpenStreetMap, available under the ODbL 1.0.'],
};

const enableGeocoder = (data: MockData, updates = GeocoderUpdates.Mirror) => {
  data.adminConfig.reverseGeocoding.geocoder.updates = updates;
  data.geocoderStatus = {
    enabled: true,
    desiredPreset: GeocoderPreset.Cities,
    desiredSelection: selection,
    serving: {
      name: 'bundled-2026-12-02',
      source: GeocoderSource.Bundled,
      buildDate: '2026-12-02',
      preset: GeocoderPreset.Cities,
      selection,
      bytes: 201 * 1024 ** 2,
    },
    networkFilesystem: false,
    placeSearch: GeocoderPlaceSearch.Ready,
    phase: GeocoderPhase.Ready,
    credits: [credit],
  };
  data.geocoderPresets = {
    ...data.geocoderPresets,
    catalogDate: '2026-12-03',
    presets: data.geocoderPresets.presets.map((card) => ({
      ...card,
      available: card.preset !== GeocoderPreset.Max,
      selection,
      downloadBytes: 94 * 1024 ** 2,
      diskBytes: 143 * 1024 ** 2,
      updateBytes: 400 * 1024 ** 2,
    })),
    axes: {
      ...data.geocoderPresets.axes,
      region: [
        { value: 'planet', label: 'Planet (entire world)' },
        { value: 'europe', label: 'Europe' },
      ],
    },
  };
};

const preset = (name: string) => page.getByRole('radio', { name, exact: false });
const regeocodeCheckbox = () => page.getByRole('checkbox', { name: 'admin.geocoder_regeocode', exact: true });
const updateNowButton = () => page.getByRole('button', { name: 'admin.geocoder_update_now', exact: true });

describe('reverse geocoding settings', () => {
  test.beforeEach(async ({ router }) => {
    await router.goto(Route.systemSettings());
  });

  const open = async (app: App) => {
    await app.admin.settings.open('admin.map_gps_settings');
    await app.admin.settings.open('admin.map_reverse_geocoding_settings');
  };

  test('hides the dataset settings while reverse geocoding is off', async ({ data, render, api, app }) => {
    data.adminConfig.reverseGeocoding.enabled = false;
    await render(Page, load);
    await open(app);

    await expect
      .element(page.getByRole('switch', { name: 'admin.map_reverse_geocoding_enable_description' }))
      .not.toBeChecked();
    await expect.element(preset('admin.geocoder_preset_cities')).not.toBeInTheDocument();
    expect(api.getGeocoderStatus).not.toHaveBeenCalled();
  });

  test('shows the included preset, the serving dataset and its credits', async ({ data, render, app }) => {
    enableGeocoder(data);
    data.geocoderStatus.networkFilesystem = true;
    await render(Page, load);
    await open(app);

    await expect.element(preset('admin.geocoder_preset_cities')).toBeChecked();
    await expect.element(page.getByText('admin.geocoder_included', { exact: true })).toBeVisible();
    await expect.element(page.getByText('admin.geocoder_serving', { exact: true })).toBeVisible();
    await expect.element(page.getByText('admin.geocoder_network_filesystem', { exact: true })).toBeVisible();
    await expect.element(page.getByRole('link', { name: credit.text })).toHaveAttribute('href', credit.url);
    await expect.element(page.getByText(credit.notices[0])).toBeVisible();
  });

  test('offers every preset with the bundled size before the first dataset check', async ({ render, app }) => {
    await render(Page, load);
    await open(app);

    await expect.element(page.getByText('admin.geocoder_preset_disk', { exact: true })).toBeVisible();
    await expect.element(page.getByText('admin.geocoder_preset_sizes_unknown', { exact: true }).first()).toBeVisible();
    await expect.element(preset('admin.geocoder_preset_max')).toBeEnabled();
  });

  test('reports presets that fail to load', async ({ data, render, api, app }) => {
    enableGeocoder(data);
    api.on({ getGeocoderPresets: () => ({ status: 500, json: { message: 'Server error', statusCode: 500 } }) });
    await render(Page, load);
    await open(app);

    await expect.element(page.getByText('errors.failed_to_load_geocoder_presets', { exact: true })).toBeVisible();
  });

  test('keeps a saved override the catalog does not list', async ({ data, render, app }) => {
    enableGeocoder(data);
    data.adminConfig.reverseGeocoding.geocoder.customize.region = 'test';
    await render(Page, load);
    await open(app);
    await app.admin.settings.open('admin.geocoder_customize');

    await expect.element(page.getByRole('combobox', { name: 'admin.geocoder_region' })).toHaveValue('test');
    await expect.element(page.getByText('admin.geocoder_region_warning', { exact: true })).toBeVisible();
  });

  test('disables a preset the dataset mirror does not offer', async ({ data, render, app }) => {
    enableGeocoder(data);
    await render(Page, load);
    await open(app);

    await expect.element(preset('admin.geocoder_preset_max')).toBeDisabled();
    await expect.element(page.getByText('admin.geocoder_preset_unavailable', { exact: true })).toBeVisible();
    await expect.element(preset('admin.geocoder_preset_standard')).toBeEnabled();
  });

  test('requests a re-geocode of the saved selection after saving a new preset', async ({
    data,
    render,
    settle,
    api,
    app,
  }) => {
    enableGeocoder(data);
    await render(Page, load);
    await open(app);
    await expect.element(regeocodeCheckbox()).not.toBeInTheDocument();

    await preset('admin.geocoder_preset_standard').click();
    await regeocodeCheckbox().click();
    await app.admin.settings.saveButton.click();
    await settle();

    expect(api.updateAdminConfig).toHaveBeenCalledWith({
      body: expect.objectContaining({
        reverseGeocoding: expect.objectContaining({
          geocoder: expect.objectContaining({ preset: GeocoderPreset.Standard }),
        }),
      }),
    });
    expect(api.createGeocodeRequest).toHaveBeenCalledWith({
      body: {
        requestId: expect.stringMatching(UUID_REGEX),
        preset: GeocoderPreset.Standard,
        customize: data.adminConfig.reverseGeocoding.geocoder.customize,
      },
    });
    await expect.element(regeocodeCheckbox()).not.toBeInTheDocument();
  });

  test('saves a new preset without a re-geocode unless one is requested', async ({
    data,
    render,
    settle,
    api,
    app,
  }) => {
    enableGeocoder(data);
    await render(Page, load);
    await open(app);

    await preset('admin.geocoder_preset_streets').click();
    await app.admin.settings.saveButton.click();
    await settle();

    expect(api.updateAdminConfig).toHaveBeenCalled();
    expect(api.createGeocodeRequest).not.toHaveBeenCalled();
  });

  test('does not request a re-geocode when the preset is changed back before saving', async ({
    data,
    render,
    settle,
    api,
    app,
  }) => {
    enableGeocoder(data);
    await render(Page, load);
    await open(app);

    await preset('admin.geocoder_preset_standard').click();
    await regeocodeCheckbox().click();
    await preset('admin.geocoder_preset_cities').click();
    await app.admin.settings.saveButton.click();
    await settle();

    expect(api.createGeocodeRequest).not.toHaveBeenCalled();
  });

  test('warns that a downloaded preset needs dataset updates', async ({ data, render, app }) => {
    enableGeocoder(data, GeocoderUpdates.Off);
    await render(Page, load);
    await open(app);

    await expect
      .element(page.getByText('admin.geocoder_preset_needs_updates', { exact: true }))
      .not.toBeInTheDocument();
    await preset('admin.geocoder_preset_standard').click();
    await expect.element(page.getByText('admin.geocoder_preset_needs_updates', { exact: true })).toBeVisible();
  });

  test('does not warn about a downloaded preset that is already serving', async ({ data, render, app }) => {
    enableGeocoder(data, GeocoderUpdates.Off);
    data.adminConfig.reverseGeocoding.geocoder.preset = GeocoderPreset.Streets;
    data.geocoderStatus.desiredPreset = GeocoderPreset.Streets;
    data.geocoderStatus.serving = {
      name: 'live-2026-12-03',
      source: GeocoderSource.Live,
      buildDate: '2026-12-03',
      preset: GeocoderPreset.Streets,
      selection,
      bytes: 400 * 1024 ** 2,
    };
    await render(Page, load);
    await open(app);

    await expect.element(preset('admin.geocoder_preset_streets')).toBeChecked();
    await expect.element(page.getByText('admin.geocoder_serving', { exact: true })).toBeVisible();
    await expect
      .element(page.getByText('admin.geocoder_preset_needs_updates', { exact: true }))
      .not.toBeInTheDocument();
  });

  test('sizes the presets with the Customise overrides', async ({ data, render, settle, api, app }) => {
    enableGeocoder(data);
    await render(Page, load);
    await open(app);
    await app.admin.settings.open('admin.geocoder_customize');

    await page.getByRole('combobox', { name: 'admin.geocoder_region' }).selectOptions('Europe');
    await settle();

    expect(api.getGeocoderPresets).toHaveBeenCalledWith({ params: { region: 'europe' } });
    await expect.element(page.getByText('admin.geocoder_region_warning', { exact: true })).toBeVisible();
    await expect.element(regeocodeCheckbox()).toBeVisible();
  });

  test('locks the preset cards set by an environment variable', async ({ data, render, app }) => {
    enableGeocoder(data);
    const envName = 'IMMICH_CONFIG_REVERSE_GEOCODING_GEOCODER_PRESET';
    data.adminConfigFields = [
      {
        key: 'reverseGeocoding.geocoder.preset',
        envName,
        value: GeocoderPreset.Cities,
        sources: [{ source: ConfigSource.Env, value: GeocoderPreset.Cities }],
        isEditable: false,
      },
    ];
    await render(Page, load);
    await open(app);

    await expect.element(preset('admin.geocoder_preset_standard')).toBeDisabled();
    await expect.element(page.getByText(envName, { exact: true })).toBeVisible();
  });

  test('checks for a dataset update from the status line', async ({ data, render, settle, api, app }) => {
    enableGeocoder(data);
    await render(Page, load);
    await open(app);

    await updateNowButton().click();
    await settle();

    expect(api.createJob).toHaveBeenCalledWith({ body: { name: ManualJobName.GeocoderUpdate } });
  });

  test.for([
    ['dataset updates are off', GeocoderUpdates.Off, GeocoderPhase.Ready],
    ['an update is running', GeocoderUpdates.Mirror, GeocoderPhase.Downloading],
  ] as const)('disables Update now while %s', async ([, updates, phase], { data, render, app }) => {
    enableGeocoder(data, updates);
    data.geocoderStatus.phase = phase;
    await render(Page, load);
    await open(app);

    await expect.element(updateNowButton()).toBeDisabled();
  });

  test('shows a re-geocode request waiting for its dataset', async ({ data, render, app }) => {
    enableGeocoder(data);
    data.geocoderStatus.geocodeRequest = {
      requestId: '5f6c1b7e-3b0a-4c39-9a3e-0f7d6b8a1c2d',
      preset: GeocoderPreset.Standard,
      requestedAt: '2026-12-03T10:00:00.000Z',
    };
    await render(Page, load);
    await open(app);

    await expect.element(page.getByText('admin.geocoder_regeocode_pending', { exact: true })).toBeVisible();
  });
});
