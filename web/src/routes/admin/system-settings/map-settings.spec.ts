import en from '#i18n/en.json';
import { queryClient } from '#lib/queries/client.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import { Route } from '#lib/route.ts';
import { delay } from '#lib/utils/asset-utils.ts';
import type { MockData } from '#test/common/data.ts';
import type { MockApi } from '#test/common/dispatcher.ts';
import type { App } from '#test/unit/app.ts';
import { test } from '#test/unit/fixtures.ts';
import { mirrorCatalog, mirrorStatus, unreachableMirrorCatalog } from '#test/unit/geocoder-mirror.ts';
import { movedSince, takeLayout } from '#test/unit/layout.ts';
import {
  ConfigSource,
  GeocoderPhase,
  GeocoderPlaceSearch,
  GeocoderPreset,
  GeocoderSource,
  GeocoderUpdates,
  ManualJobName,
  type GeocoderPresetsResponseDto,
} from '@immich/sdk';
import { addMessages, locale } from 'svelte-i18n';
import { describe, expect, onTestFinished } from 'vitest';
import { page } from 'vitest/browser';
import '../../../app.css';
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
      custom: false,
      bytes: 201 * 1024 ** 2,
    },
    networkFilesystem: false,
    placeSearch: GeocoderPlaceSearch.Ready,
    phase: GeocoderPhase.Ready,
    credits: [credit],
  };
  data.geocoderPresets = {
    ...data.geocoderPresets,
    seedDiskBytes: 143 * 1024 ** 2,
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
      poiTier: [{ value: 'all', label: 'All', count: 19 }],
      region: [
        { value: 'planet', label: 'Planet (entire world)' },
        { value: 'europe', label: 'Europe' },
      ],
    },
  };
};

const preset = (name: string) => page.getByRole('radio', { name, exact: false });
const updateNowButton = () => page.getByRole('button', { name: 'admin.geocoder_update_now', exact: true });

/** How many lines the text in an element takes. */
const textLines = (element: Element) => {
  const range = document.createRange();
  range.selectNodeContents(element);
  return new Set([...range.getClientRects()].filter(({ width }) => width > 0).map(({ top }) => Math.round(top))).size;
};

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
    await expect.element(page.getByText('admin.geocoder_serving_date', { exact: true })).toBeVisible();
    await expect.element(page.getByText('admin.geocoder_network_filesystem', { exact: true })).toBeVisible();
    await expect.element(page.getByRole('link', { name: credit.text })).toHaveAttribute('href', credit.url);
    await expect.element(page.getByText(credit.notices[0])).toBeVisible();
  });

  test('shows the planner sizes on every preset once the catalog arrives', async ({ data, render, app, api }) => {
    enableGeocoder(data);
    const pending = Promise.withResolvers<void>();
    api.on({
      getGeocoderPresets: async () => {
        await pending.promise;
        return { json: data.geocoderPresets };
      },
    });
    await render(Page, load);
    await open(app);
    addMessages('en', en);
    await locale.set('en');
    try {
      await expect.element(preset('Cities')).toHaveAccessibleName(/Checking sizes/);
      pending.resolve();
      for (const name of ['Places and landmarks', 'Streets']) {
        await expect
          .element(page.getByRole('radio', { name: new RegExp('^' + name + ' ') }))
          .toHaveAccessibleName(/94\sMiB download\s+143\sMiB on disk\s+400\sMiB free for updates/);
      }
      await expect.element(preset('Maximum quality')).toHaveAccessibleName(/Not offered by the dataset mirror$/);
      await expect
        .element(preset('Cities'))
        .toHaveAccessibleName(/201\sMiB on disk\s+94\sMiB if downloaded again\s+400\sMiB free for updates/);
      await expect.element(preset('Custom')).not.toHaveAccessibleName(/download|Preview:/);

      await expect.element(preset('Maximum quality')).toHaveAccessibleName(/about 19 named places and exact borders/);
      await expect.element(page.getByText(/your system may report them as cached memory/)).toBeVisible();
    } finally {
      pending.resolve();
      await locale.set('dev');
    }
  });

  test.for([
    {
      catalog: 'a landmark count',
      citiesTier: 'landmarks',
      poiTier: [{ value: 'landmarks', label: 'Landmarks', count: 185_066 }],
      description:
        'Countries, states, cities, towns and islands, and about 190,000 of the best-known landmarks. Included with Immich and kept up to date.',
    },
    {
      catalog: 'no landmark count',
      citiesTier: 'landmarks',
      poiTier: [{ value: 'landmarks', label: 'Landmarks' }],
      description: en.admin.geocoder_settings_cities,
    },
    {
      catalog: 'a landmark count of 0',
      citiesTier: 'landmarks',
      poiTier: [{ value: 'landmarks', label: 'Landmarks', count: 0 }],
      description: en.admin.geocoder_settings_cities,
    },
    {
      catalog: 'a landmark count and no points of interest in Cities',
      citiesTier: 'none',
      poiTier: [{ value: 'landmarks', label: 'Landmarks', count: 185_066 }],
      description: en.admin.geocoder_settings_cities,
    },
  ])('describes Cities with $catalog', async ({ citiesTier, poiTier, description }, { data, render, app }) => {
    enableGeocoder(data);
    data.geocoderPresets.axes.poiTier = poiTier;
    const cities = data.geocoderPresets.presets.find((card) => card.preset === GeocoderPreset.Cities)!;
    cities.selection = { ...selection, poiTier: citiesTier };
    await render(Page, load);
    await open(app);
    addMessages('en', en);
    await locale.set('en');
    try {
      await expect.element(page.getByText(description, { exact: true })).toBeVisible();
    } finally {
      await locale.set('dev');
    }
  });

  test('checks the free space for updates of the dataset in use until the server has sized it', async ({
    data,
    render,
    app,
    api,
  }) => {
    enableGeocoder(data);
    let sized = false;
    api.on({
      getGeocoderPresets: () => ({
        json: {
          ...data.geocoderPresets,
          presets: data.geocoderPresets.presets.map((card) =>
            card.preset === GeocoderPreset.Cities && !sized
              ? { ...card, updateBytes: null, updateBytesPending: true }
              : card,
          ),
        },
      }),
    });
    await render(Page, load);
    await open(app);
    addMessages('en', en);
    await locale.set('en');
    try {
      await expect.element(preset('Cities')).toHaveAccessibleName(/Checking sizes… free for updates/);
      sized = true;
      await expect.element(preset('Cities'), { timeout: 5000 }).toHaveAccessibleName(/400\sMiB free for updates/);
      // Once the figure arrives, the page stops asking.
      const requests = api.getGeocoderPresets.calls.length;
      await delay(2500);
      expect(api.getGeocoderPresets.calls).toHaveLength(requests);
    } finally {
      await locale.set('dev');
    }
  });

  test('uses the footprint of a serving live Cities generation in the dataset row', async ({ data, render, app }) => {
    enableGeocoder(data);
    data.geocoderStatus.serving!.source = GeocoderSource.Live;
    await render(Page, load);
    await open(app);
    addMessages('en', en);
    await locale.set('en');
    try {
      await expect.element(preset('Cities')).toHaveAccessibleName(/201\sMiB on disk/);
    } finally {
      await locale.set('dev');
    }
  });

  test('shows Cities when the mirror is unavailable', async ({ render, app }) => {
    await render(Page, load);
    await open(app);
    await expect.element(preset('admin.geocoder_preset_cities')).toBeEnabled();
    await expect.element(preset('admin.geocoder_preset_max')).toBeDisabled();
  });

  test('reports presets that fail to load', async ({ data, render, api, app }) => {
    enableGeocoder(data);
    api.on({ getGeocoderPresets: () => ({ status: 500, json: { message: 'Server error', statusCode: 500 } }) });
    await render(Page, load);
    await open(app);

    await expect.element(page.getByText('admin.geocoder_unreachable', { exact: true })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'try_again' })).toBeVisible();
  });

  test.for(['map', 'mirror'])(
    'saves a %s edit with an unchanged Custom selection during an outage',
    async (edit, { data, render, app, api, settle }) => {
      data.adminConfig.reverseGeocoding.geocoder.customize.region = 'europe';
      await render(Page, load);
      await open(app);
      if (edit === 'mirror') {
        await app.admin.settings.open('advanced');
        await page.getByRole('textbox', { name: 'admin.geocoder_mirror_url_setting' }).fill('https://repaired.example');
      } else {
        await app.admin.settings.open('admin.map_settings');
        await page.getByRole('switch', { name: 'admin.map_enable_description' }).click();
      }
      await expect.element(app.admin.settings.saveButton).toBeEnabled();
      await app.admin.settings.saveButton.click();
      await settle();
      expect(api.updateAdminConfig).toHaveBeenCalled();
      expect(api.updateAdminConfig.calls.at(-1)?.body.reverseGeocoding?.geocoder.customize.region).toBe('europe');
    },
  );

  test('keeps a saved override the catalog does not list', async ({ data, render, app }) => {
    enableGeocoder(data);
    data.adminConfig.reverseGeocoding.geocoder.customize.region = 'test';
    await render(Page, load);
    await open(app);
    await preset('admin.geocoder_custom').click();

    await expect.element(page.getByRole('combobox', { name: 'admin.geocoder_region' })).toHaveValue('test');
    await expect.element(page.getByText('admin.geocoder_region_picked_help', { exact: true })).toBeVisible();
  });

  test('disables a preset the dataset mirror does not offer', async ({ data, render, app }) => {
    enableGeocoder(data);
    await render(Page, load);
    await open(app);

    await expect.element(preset('admin.geocoder_preset_max')).toBeDisabled();
    await expect.element(page.getByText('admin.geocoder_preset_unavailable', { exact: true })).toBeVisible();
    await expect.element(preset('admin.geocoder_preset_standard')).toBeEnabled();
  });

  test('saves the selected dataset and shows its preview', async ({ data, render, settle, api, app }) => {
    enableGeocoder(data);
    await render(Page, load);
    await open(app);
    await preset('admin.geocoder_preset_standard').click();
    await expect.element(preset('admin.geocoder_preset_standard')).toHaveAccessibleName(/admin.geocoder_preview/);
    await app.admin.settings.saveButton.click();
    await settle();
    expect(api.updateAdminConfig).toHaveBeenCalledWith({
      body: expect.objectContaining({
        reverseGeocoding: expect.objectContaining({
          geocoder: expect.objectContaining({ preset: GeocoderPreset.Standard }),
        }),
      }),
    });
    expect(api.createGeocodeRequest).not.toHaveBeenCalled();
  });

  test('marks changes, reveals regions and keeps Custom estimates in the pane', async ({ data, render, app, api }) => {
    enableGeocoder(data);
    data.geocoderPresets.freeBytes = 123 * 1024 ** 2;
    for (const card of data.geocoderPresets.presets) {
      card.updateBytes = Math.round(7.78 * 1024 ** 3);
    }
    const europeFree = Math.round(7.76 * 1024 ** 3);
    api.on({
      getGeocoderPresets: ({ params }) => ({
        json: {
          ...data.geocoderPresets,
          freeBytes: params?.region === 'europe' ? europeFree : data.geocoderPresets.freeBytes,
        },
      }),
    });
    await render(Page, load);
    await open(app);
    await preset('admin.geocoder_custom').click();
    await expect
      .element(preset('admin.geocoder_custom'))
      .not.toHaveAccessibleName(/geocoder_preview|geocoder_preset_download/);
    await expect.element(page.getByText('unsaved_change').first()).toBeVisible();
    const world = page.getByRole('checkbox', { name: 'admin.geocoder_world' });
    await expect.element(world).toBeChecked();
    await world.click();
    await expect.element(page.getByRole('combobox', { name: 'admin.geocoder_region' })).toHaveValue('europe');
    await expect.element(page.getByText('admin.geocoder_wont_fit')).toBeVisible();
    await expect.element(page.getByText('admin.geocoder_after_save')).toBeVisible();
    addMessages('en', en);
    await locale.set('en');
    try {
      await expect.element(page.getByText('7.7 GiB free on this server')).toBeVisible();
      const warning = document.querySelector<HTMLElement>('[data-pane=custom] [role=alert]')!;
      await expect
        .poll(() => warning.textContent?.replaceAll(/\s+/g, ' '))
        .toContain('Updates need about 7.8 GiB free, and your server has 7.7 GiB free.');
      expect(warning.textContent).toContain('7.8\u{A0}GiB');
      expect(warning.textContent).toContain('7.7\u{A0}GiB');
    } finally {
      await locale.set('dev');
    }
  });

  test('counts the points of interest and bodies of water of the picked region', async ({ data, render, app }) => {
    enableGeocoder(data);
    data.geocoderPresets.axes.poiTier = [
      { value: 'all', label: 'All', count: 19, countByRegion: { planet: 19, europe: 7 } },
    ];
    data.geocoderPresets.axes.water = [{ value: 'major', label: 'Major', count: 30, countByRegion: { planet: 30 } }];
    await render(Page, load);
    await open(app);
    await preset('admin.geocoder_custom').click();
    addMessages('en', en);
    await locale.set('en');
    const options = (axis: string) =>
      [
        ...document.querySelectorAll<HTMLOptionElement>(`[data-pane=custom] select[id$="-${CSS.escape(axis)}"] option`),
      ].map(({ text }) => text.trim());
    try {
      await expect.poll(() => options('poiTier')).toContain('All (about 19)');
      await expect.poll(() => options('water')).toContain('Seas, oceans and large lakes (about 30)');
      await page.getByRole('checkbox', { name: 'Whole world' }).click();
      await expect.poll(() => options('poiTier')).toContain('All (about 7)');
      expect(options('water')).toContain('Seas, oceans and large lakes');
    } finally {
      await locale.set('dev');
    }
  });

  test('offers landmarks only with cities and towns and moves it to major when the level of detail changes', async ({
    data,
    render,
    settle,
    app,
    api,
  }) => {
    enableGeocoder(data);
    const cities = { ...selection, poiTier: 'landmarks' };
    const standard = { ...selection, mode: 'admin', poiTier: 'major', names: 'all' };
    data.geocoderPresets.presets[0].selection = cities;
    data.geocoderPresets.presets[1].selection = standard;
    data.geocoderPresets.axes = {
      ...data.geocoderPresets.axes,
      mode: ['admin-minimal', 'admin'].map((value) => ({ value, label: value })),
      poiTier: ['none', 'landmarks', 'major'].map((value) => ({ value, label: value })),
    };
    data.geocoderPresets.constraints = [
      { when: { mode: 'admin-minimal' }, requires: { poiTier: 'landmarks' } },
      { when: { poiTier: 'landmarks' }, requires: { mode: 'admin-minimal' } },
    ];
    await render(Page, load);
    await open(app);
    await preset('admin.geocoder_custom').click();
    const level = page.getByRole('combobox', { name: 'admin.geocoder_level' });
    const points = page.getByRole('combobox', { name: 'admin.geocoder_points_of_interest' });
    const values = () => [...(points.element() as HTMLSelectElement).options].map((option) => option.value);
    await expect.element(points).toHaveValue('major');
    expect(values()).toEqual(['none', 'major']);

    await page.getByRole('combobox', { name: 'admin.geocoder_start_from' }).selectOptions(GeocoderPreset.Cities);
    await expect.element(points).toHaveValue('landmarks');
    expect(values()).toEqual(['landmarks']);
    const pointsLabel = () => document.querySelector(`label[for="${CSS.escape(points.element().id)}"]`)?.textContent;
    expect(pointsLabel()).not.toContain('unsaved_change');

    await level.selectOptions('admin');
    await expect.element(points).toHaveValue('major');
    expect(values()).toEqual(['none', 'major']);
    expect(pointsLabel()).toContain('unsaved_change');

    await app.admin.settings.saveButton.click();
    await settle();
    expect(api.updateAdminConfig).toHaveBeenCalledWith({
      body: expect.objectContaining({
        reverseGeocoding: expect.objectContaining({
          geocoder: expect.objectContaining({
            preset: GeocoderPreset.Cities,
            customize: expect.objectContaining({ mode: 'admin', poiTier: 'major' }),
          }),
        }),
      }),
    });
  });

  test('hides the levels of detail a boundary precision set by an environment variable rules out', async ({
    data,
    render,
    app,
  }) => {
    enableGeocoder(data);
    data.adminConfig.reverseGeocoding.geocoder.customize.quality = 'exact';
    data.adminConfigFields = [
      {
        key: 'reverseGeocoding.geocoder.customize.quality',
        envName: 'IMMICH_CONFIG_REVERSE_GEOCODING_GEOCODER_CUSTOMIZE_QUALITY',
        value: 'exact',
        sources: [{ source: ConfigSource.Env, value: 'exact' }],
        isEditable: false,
      },
    ];
    data.geocoderPresets.presets[1].selection = { ...selection, mode: 'admin', poiTier: 'major', quality: 'exact' };
    data.geocoderPresets.axes = {
      ...data.geocoderPresets.axes,
      mode: ['admin-minimal', 'admin'].map((value) => ({ value, label: value })),
      quality: ['simplified', 'exact'].map((value) => ({ value, label: value })),
      poiTier: ['landmarks', 'major'].map((value) => ({ value, label: value })),
    };
    data.geocoderPresets.constraints = [{ when: { mode: 'admin-minimal' }, requires: { quality: 'simplified' } }];
    await render(Page, load);
    await open(app);
    await preset('admin.geocoder_custom').click();
    await page.getByRole('combobox', { name: 'admin.geocoder_start_from' }).selectOptions(GeocoderPreset.Standard);
    const level = page.getByRole('combobox', { name: 'admin.geocoder_level' });
    await expect.element(level).toHaveValue('admin');
    expect([...(level.element() as HTMLSelectElement).options].map((option) => option.value)).toEqual(['admin']);
  });

  // Cities and towns only goes with simplified boundaries, and the environment sets exact ones.
  const exactSetByEnvironment = (data: MockData) => {
    enableGeocoder(data);
    data.adminConfig.reverseGeocoding.geocoder.customize.quality = 'exact';
    data.adminConfigFields = [
      {
        key: 'reverseGeocoding.geocoder.customize.quality',
        envName: 'IMMICH_CONFIG_REVERSE_GEOCODING_GEOCODER_CUSTOMIZE_QUALITY',
        value: 'exact',
        sources: [{ source: ConfigSource.Env, value: 'exact' }],
        isEditable: false,
      },
    ];
    data.geocoderPresets.presets[0].custom = true;
    for (const card of data.geocoderPresets.presets.slice(1)) {
      card.selection = { ...selection, mode: 'admin', poiTier: 'major', quality: 'exact' };
    }
    data.geocoderPresets.axes = {
      ...data.geocoderPresets.axes,
      mode: ['admin-minimal', 'admin'].map((value) => ({ value, label: value })),
      quality: ['simplified', 'exact'].map((value) => ({ value, label: value })),
      poiTier: ['none', 'major'].map((value) => ({ value, label: value })),
    };
    data.geocoderPresets.constraints = [{ when: { mode: 'admin-minimal' }, requires: { quality: 'simplified' } }];
  };

  test.for([
    { way: 'opening on a saved Cities', act: () => Promise.resolve() },
    {
      way: 'starting from Cities',
      setup: (data: MockData) => void (data.adminConfig.reverseGeocoding.geocoder.preset = GeocoderPreset.Streets),
      act: async () => {
        await preset('admin.geocoder_custom').click();
        await page.getByRole('combobox', { name: 'admin.geocoder_start_from' }).selectOptions(GeocoderPreset.Cities);
      },
    },
    {
      way: 'choosing Custom where it starts from Cities',
      setup: (data: MockData) => {
        data.adminConfig.reverseGeocoding.geocoder.preset = GeocoderPreset.Streets;
        data.geocoderPresets.presets[1].available = false;
      },
      act: () => preset('admin.geocoder_custom').click(),
    },
  ])(
    'never combines a boundary precision set by an environment variable with a level of detail it rules out, $way',
    async ({ setup, act }, { data, render, app }) => {
      exactSetByEnvironment(data);
      setup?.(data);
      await render(Page, load);
      await open(app);
      await act();
      const level = page.getByRole('combobox', { name: 'admin.geocoder_level' });
      await expect.element(level).toHaveValue('admin');
      expect([...(level.element() as HTMLSelectElement).options].map((option) => option.value)).toEqual(['admin']);
      await expect.element(page.getByRole('combobox', { name: 'admin.geocoder_precision' })).toHaveValue('exact');
      expect(document.body.textContent).not.toContain('admin.geocoder_selection_unpublished');
    },
  );

  test('draws a boundary precision set by an environment variable disabled, with its note in its field', async ({
    data,
    render,
    app,
  }) => {
    exactSetByEnvironment(data);
    await render(Page, load);
    await open(app);
    const precision = page.getByRole('combobox', { name: 'admin.geocoder_precision' });
    await expect.element(precision).toBeDisabled();
    const level = page.getByRole('combobox', { name: 'admin.geocoder_level' }).element();
    const look = (element: Element) => {
      const { cursor, backgroundColor } = getComputedStyle(element);
      return { cursor, backgroundColor };
    };
    const locked = look(precision.element());
    expect(locked.cursor).toBe('not-allowed');
    expect(locked.backgroundColor).not.toBe(look(level).backgroundColor);
    // The text drawn over the select too.
    expect(look(precision.element().previousElementSibling!).backgroundColor).toBe(locked.backgroundColor);
    const field = precision.element().closest('.field')!;
    expect(field.textContent).toContain('IMMICH_CONFIG_REVERSE_GEOCODING_GEOCODER_CUSTOMIZE_QUALITY');
    expect(level.closest('.field')!.textContent).not.toContain('IMMICH_CONFIG_REVERSE_GEOCODING_GEOCODER');
    // The variable's name wraps within the field rather than scrolling its note sideways.
    for (const element of field.querySelectorAll('*')) {
      expect(element.scrollWidth, element.getAttribute('class') ?? '').toBeLessThanOrEqual(
        element.clientWidth || Infinity,
      );
    }
  });

  test('locks both dataset controls for the full Settings save', async ({ data, render, app, api, settle }) => {
    enableGeocoder(data);
    const pending = Promise.withResolvers<void>();
    api.on({
      updateAdminConfig: async () => {
        await pending.promise;
        return { json: data.adminConfig };
      },
    });
    await render(Page, load);
    await open(app);
    await preset('admin.geocoder_preset_standard').click();
    await app.admin.settings.saveButton.click();
    try {
      await expect.element(preset('admin.geocoder_preset_cities')).toBeDisabled();
      await expect.element(page.getByRole('switch', { name: 'admin.geocoder_nightly' })).toBeDisabled();
    } finally {
      pending.resolve();
    }
    await settle();
    expect(api.updateAdminConfig).toHaveBeenCalledWith({
      body: expect.objectContaining({
        reverseGeocoding: expect.objectContaining({
          geocoder: expect.objectContaining({ preset: GeocoderPreset.Standard, updates: GeocoderUpdates.Mirror }),
        }),
      }),
    });
  });

  test('turns off nightly updates and saves the bundled Cities selection', async ({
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
    await page.getByRole('switch', { name: 'admin.geocoder_nightly' }).click();
    await expect.element(preset('admin.geocoder_preset_cities')).toBeChecked();
    await expect.element(preset('admin.geocoder_preset_standard')).toBeDisabled();
    await app.admin.settings.saveButton.click();
    await settle();
    expect(api.updateAdminConfig).toHaveBeenCalledWith({
      body: expect.objectContaining({
        reverseGeocoding: expect.objectContaining({
          geocoder: expect.objectContaining({ updates: GeocoderUpdates.Off, preset: GeocoderPreset.Cities }),
        }),
      }),
    });
  });

  test('sizes the presets with the Customise overrides', async ({ data, render, settle, api, app }) => {
    enableGeocoder(data);
    await render(Page, load);
    await open(app);
    await preset('admin.geocoder_custom').click();

    await page.getByRole('checkbox', { name: 'admin.geocoder_world' }).click();
    await settle();

    await expect.poll(() => api.getGeocoderPresets.calls.some((call) => call.params?.region === 'europe')).toBe(true);
    await expect.element(page.getByText('admin.geocoder_region_picked_help', { exact: true })).toBeVisible();
  });

  test('refuses to save a Custom selection the mirror cannot install', async ({ data, render, app, api }) => {
    enableGeocoder(data);
    const refused = 'The mirror has no search index sizes for this selection';
    api.on({
      getGeocoderPresets: ({ params }) => ({
        json:
          params?.region === 'europe'
            ? {
                ...data.geocoderPresets,
                presets: data.geocoderPresets.presets.map((card) => ({
                  ...card,
                  diskBytes: null,
                  updateBytes: null,
                  error: refused,
                })),
              }
            : data.geocoderPresets,
      }),
    });
    await render(Page, load);
    await open(app);
    await preset('admin.geocoder_custom').click();
    await page.getByRole('checkbox', { name: 'admin.geocoder_world' }).click();

    const pane = document.querySelector('[data-pane=custom]')!;
    await expect.element(page.elementLocator(pane).getByRole('button', { name: 'retry' })).toBeVisible();
    expect(pane.textContent).toContain(refused);
    await expect.element(app.admin.settings.saveButton).toBeDisabled();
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
    await expect.element(page.getByRole('switch', { name: 'admin.geocoder_nightly' })).toBeEnabled();
    await expect.element(page.getByText(envName, { exact: true })).toBeVisible();
  });

  test('keeps dataset options editable with locked nightly updates and preserves a locked Custom axis', async ({
    data,
    render,
    app,
    api,
    settle,
  }) => {
    enableGeocoder(data);
    data.adminConfig.reverseGeocoding.geocoder.customize.region = 'europe';
    for (const card of data.geocoderPresets.presets) {
      card.custom = true;
    }
    data.adminConfigFields = ['updates', 'customize.region'].map((field) => ({
      key: 'reverseGeocoding.geocoder.' + field,
      envName: 'IMMICH_' + field,
      value: field === 'updates' ? 'mirror' : 'europe',
      sources: [{ source: ConfigSource.Env, value: field === 'updates' ? 'mirror' : 'europe' }],
      isEditable: false,
    }));
    await render(Page, load);
    await open(app);
    await expect.element(page.getByRole('switch', { name: 'admin.geocoder_nightly' })).toBeDisabled();
    const base = page.getByRole('combobox', { name: 'admin.geocoder_start_from' });
    await expect.element(base).toBeEnabled();
    await base.selectOptions('standard');
    await expect.element(page.getByRole('combobox', { name: 'admin.geocoder_region' })).toBeDisabled();
    await app.admin.settings.saveButton.click();
    await settle();
    expect(api.updateAdminConfig).toHaveBeenCalled();
    expect(api.updateAdminConfig.calls.at(-1)?.body.reverseGeocoding?.geocoder).toMatchObject({
      preset: 'standard',
      customize: { region: 'europe' },
    });
  });

  test.for(['planet', 'europe'])(
    'can select a preset while preserving the locked region %s',
    async (region, { data, render, app, api, settle }) => {
      enableGeocoder(data);
      data.adminConfig.reverseGeocoding.geocoder.customize.region = region;
      for (const card of data.geocoderPresets.presets) {
        card.custom = region !== 'planet';
      }
      data.adminConfigFields = [
        {
          key: 'reverseGeocoding.geocoder.customize.region',
          envName: 'REGION',
          value: region,
          sources: [{ source: ConfigSource.Env, value: region }],
          isEditable: false,
        },
      ];
      await render(Page, load);
      await open(app);
      await expect.element(preset('admin.geocoder_preset_standard')).toBeEnabled();
      await preset('admin.geocoder_preset_standard').click();
      await expect
        .element(preset(region === 'planet' ? 'admin.geocoder_preset_standard' : 'admin.geocoder_custom'))
        .toBeChecked();
      await app.admin.settings.saveButton.click();
      await settle();
      expect(api.updateAdminConfig).toHaveBeenCalledWith({
        body: expect.objectContaining({
          reverseGeocoding: expect.objectContaining({
            geocoder: expect.objectContaining({
              preset: 'standard',
              customize: expect.objectContaining({ region }),
            }),
          }),
        }),
      });
    },
  );

  test('follows a queued same-preset Custom install until the new selection serves', async ({ data, render, app }) => {
    enableGeocoder(data);
    data.adminConfig.reverseGeocoding.geocoder.customize.region = 'europe';
    data.geocoderStatus.desiredSelection = data.geocoderStatus.serving!.selection;
    data.geocoderStatus.installQueued = true;
    await render(Page, load);
    await open(app);
    await expect.element(page.getByText('admin.geocoder_install_queued')).toBeVisible();
    await expect.element(updateNowButton()).toBeDisabled();
    const installed = { ...selection, region: 'europe' };
    data.geocoderStatus.desiredSelection = installed;
    data.geocoderStatus.serving!.selection = installed;
    data.geocoderStatus.installQueued = false;
    await expect.element(page.getByText('admin.geocoder_ready', { exact: true }), { timeout: 8000 }).toBeVisible();
  }, 12_000);

  const customServing = {
    name: 'live-custom',
    source: GeocoderSource.Live,
    buildDate: '2026-12-03',
    preset: GeocoderPreset.Standard,
    custom: true,
    selection: { ...selection, mode: 'admin', region: 'europe' },
    bytes: 300 * 1024 ** 2,
  };
  const saveCustom = (data: MockData) => {
    data.adminConfig.reverseGeocoding.geocoder.preset = GeocoderPreset.Standard;
    data.adminConfig.reverseGeocoding.geocoder.customize.region = 'europe';
    data.geocoderStatus.desiredPreset = GeocoderPreset.Standard;
    data.geocoderStatus.desiredSelection = customServing.selection;
  };
  test.for<[string, (data: MockData) => void, string]>([
    [
      'queued',
      (data) => {
        saveCustom(data);
        data.geocoderStatus.installQueued = true;
      },
      'Custom is queued for installation.',
    ],
    [
      'downloading',
      (data) => {
        saveCustom(data);
        data.geocoderStatus.lastCheck = '2026-12-03T00:00:00.000Z';
        data.geocoderStatus.phase = GeocoderPhase.Downloading;
        data.geocoderStatus.download = { preset: GeocoderPreset.Standard, custom: true, percent: 10 };
      },
      'Downloading Custom',
    ],
    [
      'installing',
      (data) => {
        saveCustom(data);
        data.geocoderStatus.phase = GeocoderPhase.Verifying;
      },
      'Installing Custom…',
    ],
    [
      'ready',
      (data) => {
        saveCustom(data);
        data.geocoderStatus.serving = customServing;
      },
      'Custom · OpenStreetMap data from',
    ],
    [
      'cancelled in favour of another dataset',
      (data) => {
        data.adminConfig.reverseGeocoding.geocoder.preset = GeocoderPreset.Standard;
        data.geocoderStatus.desiredPreset = GeocoderPreset.Standard;
        data.geocoderStatus.desiredSelection = { ...selection, mode: 'admin' };
        data.geocoderStatus.serving = customServing;
      },
      "Places and landmarks isn't installed yet. Photos use Custom until it is.",
    ],
  ])('names a Custom selection Custom while %s', async ([, arrange, text], { data, render, app }) => {
    enableGeocoder(data);
    arrange(data);
    await render(Page, load);
    await open(app);
    addMessages('en', en);
    await locale.set('en');
    try {
      const status = () => page.getByRole('region', { name: 'Dataset status' }).element().textContent;
      await expect.poll(status).toContain(text);
      expect(status()).not.toContain('Places and landmarks ·');
    } finally {
      await locale.set('dev');
    }
  });

  const fileSetsNames = (data: MockData) => {
    data.adminConfig.reverseGeocoding.geocoder.preset = GeocoderPreset.Standard;
    data.adminConfig.reverseGeocoding.geocoder.customize.names = selection.names;
    data.adminConfigFields = [
      {
        key: 'reverseGeocoding.geocoder.customize.names',
        envName: 'IMMICH_CONFIG_REVERSE_GEOCODING_GEOCODER_CUSTOMIZE_NAMES',
        value: selection.names,
        sources: [{ source: ConfigSource.File, value: selection.names }],
        isEditable: false,
      },
    ];
    data.geocoderStatus.desiredPreset = GeocoderPreset.Standard;
    data.geocoderStatus.desiredSelection = selection;
  };
  test.for<[string, (data: MockData) => void, string]>([
    [
      'queued',
      (data) => (data.geocoderStatus.installQueued = true),
      'Places and landmarks is queued for installation.',
    ],
    [
      'downloading',
      (data) => {
        data.geocoderStatus.lastCheck = '2026-12-03T00:00:00.000Z';
        data.geocoderStatus.phase = GeocoderPhase.Downloading;
        data.geocoderStatus.download = { preset: GeocoderPreset.Standard, custom: false, percent: 10 };
      },
      'Downloading Places and landmarks',
    ],
    [
      'ready',
      (data) => {
        data.geocoderStatus.serving = {
          ...data.geocoderStatus.serving!,
          name: 'live-standard',
          source: GeocoderSource.Live,
          preset: GeocoderPreset.Standard,
          custom: false,
        };
      },
      'Places and landmarks · OpenStreetMap data from',
    ],
  ])(
    'names a preset whose option the config file sets to the preset value after the preset while %s',
    async ([, arrange, text], { data, render, app }) => {
      enableGeocoder(data);
      fileSetsNames(data);
      arrange(data);
      await render(Page, load);
      await open(app);
      addMessages('en', en);
      await locale.set('en');
      try {
        await expect.element(preset('Places and landmarks')).toBeChecked();
        const status = () => page.getByRole('region', { name: 'Dataset status' }).element().textContent;
        await expect.poll(status).toContain(text);
        expect(status()).not.toContain('Custom');
      } finally {
        await locale.set('dev');
      }
    },
  );

  test('names a preset Custom when the server finds an option the config file sets differs from it', async ({
    data,
    render,
    app,
  }) => {
    enableGeocoder(data);
    fileSetsNames(data);
    data.geocoderPresets.presets.find((card) => card.preset === GeocoderPreset.Standard)!.custom = true;
    await render(Page, load);
    await open(app);
    await expect.element(preset('admin.geocoder_custom')).toBeChecked();
  });

  test('lists the Custom options from the least detail and the regions by name', async ({ data, render, app }) => {
    enableGeocoder(data);
    data.geocoderPresets.axes.region.push({ value: 'asia', label: 'Asia' }, { value: 'africa', label: 'Africa' });
    data.geocoderPresets.axes.mode = [
      { value: 'full', label: 'Full' },
      { value: 'admin', label: 'Admin' },
      { value: 'admin-minimal', label: 'Admin minimal' },
    ];
    await render(Page, load);
    await open(app);
    await preset('admin.geocoder_custom').click();
    addMessages('en', en);
    await locale.set('en');
    const options = (axis: string) =>
      [
        ...document.querySelectorAll<HTMLOptionElement>(`[data-pane=custom] select[id$="-${CSS.escape(axis)}"] option`),
      ].map(({ value }) => value);
    try {
      await page.getByRole('checkbox', { name: 'Whole world' }).click();
      await expect.poll(() => options('region')).toEqual(['africa', 'asia', 'europe']);
      expect(options('mode')).toEqual(['admin-minimal', 'admin', 'full']);
    } finally {
      await locale.set('dev');
    }
  });

  test('names the picked region in the region help', async ({ data, render, app }) => {
    enableGeocoder(data);
    data.geocoderPresets.axes.region.push({ value: 'asia', label: 'Asia' });
    await render(Page, load);
    await open(app);
    await preset('admin.geocoder_custom').click();
    addMessages('en', en);
    await locale.set('en');
    const help = (text: string) => page.getByText(text, { exact: true });
    try {
      await expect.element(help('Untick to pick one region. Photos taken outside it get no place name.')).toBeVisible();
      await page.getByRole('checkbox', { name: 'Whole world' }).click();
      await expect
        .element(help('Photos taken outside Europe will get no place name, including photos from trips abroad.'))
        .toBeVisible();
      await expect
        .element(help('Untick to pick one region. Photos taken outside it get no place name.'))
        .not.toBeInTheDocument();
      await page.getByRole('combobox', { name: 'Region' }).selectOptions('asia');
      await expect
        .element(help('Photos taken outside Asia will get no place name, including photos from trips abroad.'))
        .toBeVisible();
    } finally {
      await locale.set('dev');
    }
  });

  test('shows the background download note only while a change is unsaved', async ({
    data,
    render,
    settle,
    api,
    app,
  }) => {
    enableGeocoder(data);
    await render(Page, load);
    await open(app);
    await preset('admin.geocoder_custom').click();
    await expect.element(page.getByText('admin.geocoder_after_save')).toBeVisible();
    await app.admin.settings.saveButton.click();
    await settle();
    expect(api.updateAdminConfig).toHaveBeenCalledWith({
      body: expect.objectContaining({
        reverseGeocoding: expect.objectContaining({
          geocoder: expect.objectContaining({ preset: GeocoderPreset.Standard }),
        }),
      }),
    });
    await expect.element(page.getByText('unsaved_change')).not.toBeInTheDocument();
    await expect.element(page.getByText('admin.geocoder_after_save')).not.toBeInTheDocument();
  });

  test.for<[string, boolean, string]>([
    ['a Custom dataset', true, 'the dataset in use now'],
    ['Cities', false, 'Cities'],
  ])(
    'says what new photos use until a new Custom choice is ready while %s serves them',
    async ([, custom, dataset], { data, render, app }) => {
      enableGeocoder(data);
      if (custom) {
        data.geocoderStatus.serving = customServing;
        saveCustom(data);
      }
      await render(Page, load);
      await open(app);
      await (
        custom ? page.getByRole('checkbox', { name: 'admin.geocoder_world' }) : preset('admin.geocoder_custom')
      ).click();
      addMessages('en', en);
      await locale.set('en');
      try {
        await expect
          .element(
            page.getByText(
              `After you save, the new data downloads in the background. Until it's ready, new photos use ${dataset}.`,
            ),
          )
          .toBeVisible();
      } finally {
        await locale.set('dev');
      }
    },
  );

  test.for<[string, (data: MockData, api: MockApi) => void]>([
    ['is loading', (_, api) => api.on({ getGeocoderStatus: () => new Promise(() => {}) })],
    [
      'has failed',
      (_, api) => api.on({ getGeocoderStatus: () => ({ status: 500, json: { message: 'failed', statusCode: 500 } }) }),
    ],
    ['says nothing serves photos', (data) => void (data.geocoderStatus.serving = null)],
  ])(
    'says new photos keep the dataset in use now rather than naming Cities while the status %s',
    async ([, arrange], { data, api, render, app }) => {
      enableGeocoder(data);
      arrange(data, api);
      await render(Page, load);
      await open(app);
      await preset('admin.geocoder_custom').click();
      await expect.element(page.getByText('admin.geocoder_after_save_in_use', { exact: true })).toBeVisible();
      await expect.element(page.getByText('admin.geocoder_after_save', { exact: true })).not.toBeInTheDocument();
    },
  );

  test('names the selected and serving datasets after cancellation and can restart the install', async ({
    data,
    render,
    app,
    api,
    settle,
  }) => {
    enableGeocoder(data);
    data.adminConfig.reverseGeocoding.geocoder.preset = GeocoderPreset.Standard;
    data.geocoderStatus.desiredPreset = GeocoderPreset.Standard;
    await render(Page, load);
    await open(app);
    addMessages('en', en);
    await locale.set('en');
    try {
      await expect
        .element(page.getByText("Places and landmarks isn't installed yet. Photos use Cities until it is."))
        .toBeVisible();
      await page.getByRole('button', { name: 'Install Places and landmarks' }).click();
      await settle();
      expect(api.createJob).toHaveBeenCalledWith({ body: { name: ManualJobName.GeocoderUpdate } });
    } finally {
      await locale.set('dev');
    }
  });

  test('lines up the text and dropdown indicator of every dark Custom field', async ({ data, render, app }) => {
    enableGeocoder(data);
    document.documentElement.classList.add('dark');
    try {
      await render(Page, load);
      await open(app);
      await preset('admin.geocoder_custom').click();
      const controls = [...document.querySelectorAll<HTMLSelectElement>('.settings-fields select')];
      expect(controls.length).toBeGreaterThan(1);
      const textStart = (control: HTMLSelectElement) => {
        const range = document.createRange();
        range.selectNodeContents(control.previousElementSibling!);
        const text = range.getBoundingClientRect();
        expect(text.width).toBeGreaterThan(0);
        return text.left - control.getBoundingClientRect().left;
      };
      const start = textStart(controls[0]);
      for (const control of controls) {
        expect(control.previousElementSibling?.getAttribute('aria-hidden')).toBe('true');
        expect(textStart(control)).toBeCloseTo(start, 0);
        expect(getComputedStyle(control).opacity).toBe('1');
        expect(getComputedStyle(control).appearance).toBe(getComputedStyle(controls[0]).appearance);
      }
    } finally {
      document.documentElement.classList.remove('dark');
    }
  });

  const formsStackingContext = (element: Element, style: CSSStyleDeclaration) => {
    const parent = element.parentElement ? getComputedStyle(element.parentElement).display : '';
    const item = /flex|grid/.test(parent);
    return (
      (style.zIndex !== 'auto' && (style.position !== 'static' || item)) ||
      style.isolation === 'isolate' ||
      Number(style.opacity) < 1 ||
      style.transform !== 'none' ||
      ['fixed', 'sticky'].includes(style.position)
    );
  };
  const pageLayer = (element: Element) => {
    let layer = 0;
    for (let node: Element | null = element; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (formsStackingContext(node, style)) {
        layer = style.zIndex === 'auto' ? 0 : Number(style.zIndex);
      }
    }
    return layer;
  };

  test('draws the text of every Custom field in the page layer, under menus layered above it', async ({
    data,
    render,
    app,
  }) => {
    enableGeocoder(data);
    await render(Page, load);
    await open(app);
    await preset('admin.geocoder_custom').click();
    await Promise.all(document.getAnimations().map((animation) => animation.finished));
    const texts = [...document.querySelectorAll<HTMLSelectElement>('.settings-fields select')].map(
      (control) => control.previousElementSibling!,
    );
    expect(texts.length).toBeGreaterThan(1);
    for (const text of texts) {
      expect(pageLayer(text)).toBeLessThanOrEqual(0);
    }
  });

  test('offers a retry instead of an install for a saved selection the mirror cannot resolve', async ({
    data,
    render,
    app,
  }) => {
    enableGeocoder(data);
    data.geocoderStatus.desiredSelection = null;
    await render(Page, load);
    await open(app);
    await expect.element(page.getByText('admin.geocoder_ready', { exact: true })).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'retry', exact: true })).toBeEnabled();
    await expect.element(page.getByText('admin.geocoder_unreachable', { exact: true })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'admin.geocoder_install_dataset' })).not.toBeInTheDocument();
  });

  test('says in the interface language that the mirror does not publish a saved combination', async ({
    data,
    render,
    app,
    api,
  }) => {
    enableGeocoder(data);
    Object.assign(data.adminConfig.reverseGeocoding.geocoder.customize, { mode: 'admin-minimal', quality: 'exact' });
    data.geocoderPresets.constraints = [{ when: { mode: 'admin-minimal' }, requires: { quality: 'simplified' } }];
    const unpublished = 'The mirror does not publish this combination of options';
    api.on({
      getGeocoderPresets: ({ params }) => ({
        json: params?.mode
          ? {
              ...data.geocoderPresets,
              presets: data.geocoderPresets.presets.map((card) => ({
                ...card,
                selection: null,
                diskBytes: null,
                updateBytes: null,
                error: unpublished,
              })),
            }
          : data.geocoderPresets,
      }),
    });
    await render(Page, load);
    await open(app);
    await expect
      .poll(() => document.querySelector('[data-pane=custom]')?.textContent)
      .toContain('admin.geocoder_selection_unpublished');
    expect(document.body.textContent).not.toContain(unpublished);
  });

  test('says in the interface language in the status that the mirror does not publish the saved combination', async ({
    data,
    render,
    app,
  }) => {
    enableGeocoder(data);
    Object.assign(data.geocoderStatus, { phase: GeocoderPhase.Error, selectionUnpublished: true });
    await render(Page, load);
    await open(app);
    const status = page.getByRole('region', { name: 'admin.geocoder_status' });
    await expect.element(status.getByText('admin.geocoder_selection_unpublished')).toBeVisible();
    await expect.element(status.getByText('admin.geocoder_ready')).not.toBeInTheDocument();
  });

  test('names the missing dataset when updates are off and the selection cannot be resolved', async ({
    data,
    render,
    app,
  }) => {
    enableGeocoder(data, GeocoderUpdates.Off);
    data.geocoderStatus.desiredSelection = null;
    await render(Page, load);
    await open(app);
    await expect.element(page.getByText('admin.geocoder_not_installed', { exact: true })).toBeVisible();
    await expect.element(page.getByText('admin.geocoder_unreachable', { exact: true })).not.toBeInTheDocument();
  });

  test('describes a check within the last minute as just now', async ({ data, render, app }) => {
    enableGeocoder(data);
    data.geocoderStatus.lastCheck = new Date(Date.now() - 30_000).toISOString();
    await render(Page, load);
    await open(app);
    addMessages('en', en);
    await locale.set('en');
    try {
      await expect.element(page.getByText('Last checked for updates just now')).toBeVisible();
    } finally {
      await locale.set('dev');
    }
  });

  test('waits for the catalog before starting a new Custom draft', async ({ data, render, app, api }) => {
    enableGeocoder(data);
    data.adminConfig.reverseGeocoding.geocoder.customize.region = 'europe';
    const pending = Promise.withResolvers<void>();
    api.on({
      getGeocoderPresets: async () => {
        await pending.promise;
        return { json: data.geocoderPresets };
      },
    });
    try {
      await render(Page, load);
      await open(app);
      await expect.element(preset('admin.geocoder_custom')).toBeDisabled();
      await expect.element(app.admin.settings.saveButton).toBeEnabled();
      pending.resolve();
      await expect.element(preset('admin.geocoder_custom')).toBeEnabled();
    } finally {
      pending.resolve();
    }
  });

  test.for([GeocoderPhase.Ready, GeocoderPhase.Verifying])(
    'describes the actual installation state during %s',
    async (phase, { data, render, app }) => {
      enableGeocoder(data);
      data.geocoderStatus.desiredPreset = GeocoderPreset.Standard;
      data.geocoderStatus.phase = phase;
      await render(Page, load);
      await open(app);
      await expect
        .element(
          page.getByText(phase === GeocoderPhase.Ready ? 'admin.geocoder_not_installed' : 'admin.geocoder_installing', {
            exact: true,
          }),
        )
        .toBeVisible();
      await expect.element(page.getByText('admin.geocoder_ready', { exact: true })).not.toBeInTheDocument();
      if (phase === GeocoderPhase.Ready)
        await expect.element(page.getByRole('button', { name: 'admin.geocoder_install_dataset' })).toBeEnabled();
    },
  );

  test('shows a dataset that will not fit in the colours of the SSD recommended badge in dark mode', async ({
    data,
    render,
    app,
  }) => {
    enableGeocoder(data);
    data.geocoderPresets.freeBytes = 100 * 1024 ** 2;
    document.documentElement.classList.add('dark');
    try {
      await render(Page, load);
      await open(app);
      const message = page.getByText('admin.geocoder_shortfall').first();
      await expect.element(message).toBeVisible();
      let box: HTMLElement | null = message.element() as HTMLElement;
      while (box && getComputedStyle(box).backgroundColor === 'rgba(0, 0, 0, 0)') {
        box = box.parentElement;
      }
      const colours = (element: Element) => {
        const { backgroundColor, color, borderTopColor, borderTopWidth } = getComputedStyle(element);
        return { backgroundColor, color, borderTopColor, borderTopWidth };
      };
      const badge = page.getByText('admin.geocoder_ssd_recommended', { exact: true }).element();
      expect(colours(box!)).toEqual(colours(badge));
    } finally {
      document.documentElement.classList.remove('dark');
    }
  });

  test.for(['light', 'dark'])(
    "sets the won't fit alert in the type and text colour of the design in %s mode",
    async (theme, { data, render, app }) => {
      enableGeocoder(data);
      data.geocoderPresets.freeBytes = 100 * 1024 ** 2;
      document.documentElement.classList.toggle('dark', theme === 'dark');
      try {
        await render(Page, load);
        await open(app);
        await preset('admin.geocoder_custom').click();
        const alert = page.elementLocator(document.querySelector('[data-pane=custom]')!).getByRole('alert');
        const title = alert.getByText('admin.geocoder_wont_fit', { exact: true });
        const body = alert.getByText('admin.geocoder_wont_fit_detail', { exact: true });
        await expect.element(title).toBeVisible();
        await expect.element(body).toBeVisible();
        const type = (element: Element) => {
          const { fontSize, lineHeight, fontWeight, color } = getComputedStyle(element);
          return { fontSize, lineHeight, fontWeight, color };
        };
        const color = theme === 'dark' ? 'rgb(229, 231, 235)' : 'rgb(0, 0, 0)';
        expect(type(title.element())).toEqual({ fontSize: '16px', lineHeight: '24px', fontWeight: '600', color });
        expect(type(body.element())).toEqual({ fontSize: '14px', lineHeight: '20px', fontWeight: '400', color });
        expect(body.element().getBoundingClientRect().top - title.element().getBoundingClientRect().bottom).toBe(4);
        expect(alert.element().querySelector('svg')!.getBoundingClientRect().width).toBe(24);
      } finally {
        document.documentElement.classList.remove('dark');
      }
    },
  );

  test('keeps a Custom field with the unsaved change badge level with its neighbour', async ({ data, render, app }) => {
    const original = [window.innerWidth, window.innerHeight] as const;
    enableGeocoder(data);
    data.geocoderPresets.axes.mode = [
      { value: 'admin-minimal', label: 'Admin minimal' },
      { value: 'admin', label: 'Admin' },
    ];
    data.geocoderPresets.axes.quality = [{ value: 'simplified', label: 'Simplified' }];
    try {
      await page.viewport(1280, 900);
      await render(Page, load);
      await open(app);
      await preset('admin.geocoder_custom').click();
      const detail = page.getByRole('combobox', { name: 'admin.geocoder_level' });
      const precision = page.getByRole('combobox', { name: 'admin.geocoder_precision' });
      await detail.selectOptions('admin');
      const badge = (control: typeof detail) =>
        control.element().closest('.field')!.querySelector('label')!.textContent!.includes('unsaved_change');
      await expect.poll(() => badge(detail)).toBe(true);
      expect(badge(precision)).toBe(false);
      const top = (control: typeof detail) => control.element().getBoundingClientRect().top;
      expect(detail.element().closest('.field')!.getBoundingClientRect().top).toBe(
        precision.element().closest('.field')!.getBoundingClientRect().top,
      );
      expect(top(detail)).toBe(top(precision));
    } finally {
      await page.viewport(...original);
    }
  });

  test('keeps the dataset list in place when the unsaved change badge joins its label', async ({
    data,
    render,
    app,
  }) => {
    const original = [window.innerWidth, window.innerHeight] as const;
    enableGeocoder(data);
    await page.viewport(1280, 900);
    await render(Page, load);
    await open(app);
    addMessages('en', en);
    await locale.set('en');
    try {
      const list = page.getByRole('radiogroup', { name: 'Dataset' });
      const cities = preset('Cities');
      await expect.element(cities).toBeChecked();
      const offset = () =>
        cities.element().closest('label')!.getBoundingClientRect().top - list.element().getBoundingClientRect().top;
      const before = offset();
      await expect.element(list.getByText('Unsaved change')).not.toBeInTheDocument();
      await preset('Places and landmarks').click();
      await expect.element(list.getByText('Unsaved change')).toBeVisible();
      expect(offset()).toBe(before);
    } finally {
      await locale.set('dev');
      await page.viewport(...original);
    }
  });

  test.for([1280, 390])('shows the full selected Custom option at %i pixels', async (width, { data, render, app }) => {
    const original = [window.innerWidth, window.innerHeight] as const;
    const label = 'Seas, oceans and large lakes (about 98K)';
    enableGeocoder(data);
    data.geocoderPresets.axes.water = [{ value: 'regional-lakes', label }];
    data.adminConfig.reverseGeocoding.geocoder.customize.water = 'regional-lakes';
    try {
      await page.viewport(width, 900);
      await render(Page, load);
      await open(app);
      const field = page.getByRole('combobox', { name: 'admin.geocoder_water' });
      await expect.element(field).toHaveValue('regional-lakes');
      const text = field.element().parentElement!.querySelector<HTMLElement>('[aria-hidden="true"]');
      expect(text?.textContent?.trim()).toBe(label);
      expect(text!.scrollWidth).toBeLessThanOrEqual(text!.clientWidth + 1);
      expect(text!.getBoundingClientRect().width).toBeLessThanOrEqual(width);
    } finally {
      await page.viewport(...original);
    }
  });

  test('shows every counted Custom option whole on one line when it is selected at 1280 × 760', async ({
    data,
    render,
    app,
  }) => {
    const original = [window.innerWidth, window.innerHeight] as const;
    enableGeocoder(data);
    data.geocoderPresets.axes.poiTier = [
      { value: 'none', label: 'None' },
      { value: 'landmarks', label: 'Landmarks', count: 185_066 },
      { value: 'major', label: 'Major', count: 719_111 },
      { value: 'notable', label: 'Notable', count: 3_559_796 },
      { value: 'all', label: 'All', count: 24_235_024 },
    ];
    data.geocoderPresets.axes.water = [
      { value: 'none', label: 'None' },
      { value: 'major', label: 'Major', count: 93_485 },
      { value: 'all', label: 'All', count: 1_245_008 },
      { value: 'all-exact', label: 'All, exact shores', count: 1_245_008 },
    ];
    await page.viewport(1280, 760);
    try {
      await render(Page, load);
      await open(app);
      await preset('admin.geocoder_custom').click();
      addMessages('en', en);
      await locale.set('en');
      for (const [axis, count] of [
        ['poiTier', 5],
        ['water', 4],
      ] as const) {
        const control = document.querySelector<HTMLSelectElement>(
          `[data-pane=custom] select[id$="-${CSS.escape(axis)}"]`,
        )!;
        const text = control.previousElementSibling as HTMLElement;
        await expect.poll(() => control.options.length).toBe(count);
        for (const option of control.options) {
          await page.elementLocator(control).selectOptions(option.value);
          await expect.poll(() => text.textContent?.trim()).toBe(option.text);
          // Settings wraps a long option rather than cutting it, so a second line is how one fails to fit.
          expect(textLines(text), option.text).toBe(1);
        }
      }
    } finally {
      await locale.set('dev');
      await page.viewport(...original);
    }
  });

  test('names a selected option in full where onboarding names it short', async ({ data, render, app }) => {
    enableGeocoder(data);
    data.geocoderPresets.axes.mode = ['admin-minimal', 'full'].map((value) => ({ value, label: value }));
    data.geocoderPresets.axes.water = [
      { value: 'none', label: 'None' },
      { value: 'major', label: 'Major' },
    ];
    await render(Page, load);
    await open(app);
    await preset('admin.geocoder_custom').click();
    addMessages('en', en);
    await locale.set('en');
    try {
      for (const [axis, value, label] of [
        ['mode', 'full', 'Streets and house numbers'],
        ['water', 'major', 'Seas, oceans and large lakes'],
      ] as const) {
        const control = document.querySelector<HTMLSelectElement>(
          `[data-pane=custom] select[id$="-${CSS.escape(axis)}"]`,
        )!;
        await page.elementLocator(control).selectOptions(value);
        await expect.poll(() => control.previousElementSibling?.textContent?.trim()).toBe(label);
        expect(control.title).toBe(label);
      }
    } finally {
      await locale.set('dev');
    }
  });

  test('rounds the space each dataset needs up to the figure its row shows', async ({ data, render, app }) => {
    enableGeocoder(data);
    Object.assign(data.geocoderPresets.presets[1], {
      downloadBytes: 307_518_143,
      diskBytes: Math.round(1023.96 * 1024 ** 2),
      updateBytes: 1_123_787_809,
    });
    await render(Page, load);
    await open(app);
    addMessages('en', en);
    await locale.set('en');
    try {
      for (const figure of ['293.3 MiB download', '1 GiB on disk', '1.1 GiB free for updates']) {
        await expect.element(page.getByText(figure, { exact: true })).toBeVisible();
      }
    } finally {
      await locale.set('dev');
    }
  });

  test('states a shortfall that the shown requirement and free space add up to', async ({ data, render, app }) => {
    enableGeocoder(data);
    data.geocoderPresets.freeBytes = Math.round(13.38 * 1024 ** 3);
    data.geocoderPresets.presets[2].updateBytes = Math.round(16.95 * 1024 ** 3);
    await render(Page, load);
    await open(app);
    addMessages('en', en);
    await locale.set('en');
    try {
      await expect.element(page.getByText('13.3 GiB free on this server')).toBeVisible();
      await expect.element(page.getByText('17 GiB free for updates', { exact: true }).first()).toBeVisible();
      await expect.element(page.getByText('The update needs 3.7 GiB more free space.')).toBeVisible();
    } finally {
      await locale.set('dev');
    }
  });

  test('warns wherever the shown requirement is above the shown free space', async ({ data, render, app }) => {
    enableGeocoder(data);
    data.geocoderPresets.freeBytes = Math.round(16.97 * 1024 ** 3);
    for (const card of data.geocoderPresets.presets) {
      card.updateBytes = Math.round(16.95 * 1024 ** 3);
    }
    await render(Page, load);
    await open(app);
    await preset('admin.geocoder_custom').click();
    addMessages('en', en);
    await locale.set('en');
    try {
      await expect.element(page.getByText('16.9 GiB free on this server')).toBeVisible();
      await expect.element(page.getByText('The update needs 0.1 GiB more free space.').first()).toBeVisible();
      const pane = document.querySelector('[data-pane=custom]')!;
      await expect
        .element(page.elementLocator(pane).getByRole('alert'))
        .toMatchTextContent(/Updates need about 17 GiB free, and your server has 16\.9 GiB free\./);
      expect(pane.querySelectorAll('dd')[2].classList).toContain('text-danger');
    } finally {
      await locale.set('dev');
    }
  });

  test('keeps each size with its unit and wraps a dataset row only between its sizes', async ({
    data,
    render,
    app,
  }) => {
    enableGeocoder(data);
    Object.assign(data.geocoderPresets.presets[1], {
      downloadBytes: 307_518_143,
      diskBytes: 13_134_718_943,
      updateBytes: 18_253_500_619,
    });
    await render(Page, load);
    await open(app);
    addMessages('en', en);
    await locale.set('en');
    try {
      const sizes = ['293.3 MiB download', '12.3 GiB on disk', '17 GiB free for updates'];
      const items = sizes.map((text) => page.getByText(text, { exact: true }));
      await expect.element(items[0]).toBeVisible();
      const row = items[0].element().closest('.flex-wrap')!;
      expect(items.map((item) => item.element().closest('.flex-wrap'))).toEqual([row, row, row]);
      expect(items.map((item) => item.element().textContent)).toEqual(sizes.map((text) => text.replace(' ', '\u{A0}')));
      const { display, flexWrap, columnGap } = getComputedStyle(row);
      expect({ display, flexWrap, columnGap }).toEqual({ display: 'flex', flexWrap: 'wrap', columnGap: '6px' });
      const separators = [...row.querySelectorAll('[aria-hidden="true"]')].filter((child) => child.textContent);
      expect(separators.map((child) => [child.textContent, child.getAttribute('aria-hidden')])).toEqual([
        ['·', 'true'],
        ['·', 'true'],
      ]);
      const served = page.getByText('201 MiB on disk', { exact: true }).elements();
      expect(served.map((item) => item.textContent)).toEqual(['201\u{A0}MiB on disk', '201\u{A0}MiB on disk']);
      for (const item of served) {
        expect(getComputedStyle(item.closest('.flex-wrap')!).flexWrap).toBe('wrap');
      }
    } finally {
      await locale.set('dev');
    }
  });

  test('reads a download in the unit its disk use takes', async ({ data, render, app }) => {
    enableGeocoder(data);
    Object.assign(data.geocoderPresets.presets[1], { downloadBytes: 1000 * 1024 ** 2, diskBytes: 1000 * 1024 ** 2 });
    await render(Page, load);
    await open(app);
    addMessages('en', en);
    await locale.set('en');
    try {
      await expect.element(page.getByText('1 GiB on disk', { exact: true })).toBeVisible();
      await expect.element(page.getByText('1 GiB download', { exact: true })).toBeVisible();
    } finally {
      await locale.set('dev');
    }
  });

  test('keeps each separator at the end of the line before a size line breaks, at every width', async ({
    data,
    render,
    app,
  }) => {
    enableGeocoder(data);
    Object.assign(data.geocoderPresets.presets[2], {
      downloadBytes: 2_397_661_665,
      diskBytes: 3_863_993_264,
      updateBytes: 5_461_207_117,
    });
    await render(Page, load);
    await open(app);
    addMessages('en', en);
    await locale.set('en');
    try {
      await expect.element(page.getByText('2.2 GiB download', { exact: true })).toBeVisible();
      const separators = [
        ...document.querySelectorAll<HTMLElement>(
          '[role="radiogroup"] [aria-hidden="true"], section [aria-hidden="true"]',
        ),
      ].filter((element) => element.textContent === '·');
      const lines = [...new Set(separators.map((separator) => separator.closest<HTMLElement>('.flex-wrap')!))];
      // The Cities, Places, Streets and Maximum quality rows, and the status line.
      expect(lines).toHaveLength(5);
      for (const line of lines) {
        const marks = separators.filter((separator) => line.contains(separator));
        let wrapped = false;
        for (let width = 80; width <= 400; width++) {
          line.style.width = `${width}px`;
          for (const mark of marks) {
            const before = mark.previousElementSibling!;
            expect(Math.round(mark.getBoundingClientRect().top), `${line.textContent} at ${width}px`).toBe(
              Math.round(before.getBoundingClientRect().top),
            );
          }
          wrapped ||= new Set([...line.children].map((child) => child.getBoundingClientRect().top)).size > 1;
        }
        line.style.width = '';
        expect(wrapped, line.textContent!).toBe(true);
      }
    } finally {
      await locale.set('dev');
    }
  });

  test('states a failed update shortfall as the dataset rows round its requirement and free space', async ({
    data,
    render,
    app,
  }) => {
    enableGeocoder(data);
    const requiredBytes = Math.round(16.95 * 1024 ** 3);
    Object.assign(data.geocoderStatus, {
      phase: GeocoderPhase.Error,
      requiredBytes,
      shortfall: requiredBytes - Math.round(13.38 * 1024 ** 3),
    });
    await render(Page, load);
    await open(app);
    addMessages('en', en);
    await locale.set('en');
    try {
      await expect.element(page.getByText('The update needs 3.7 GiB more free space.')).toBeVisible();
    } finally {
      await locale.set('dev');
    }
  });

  test('refreshes the free space once an install finishes', async ({ data, render, app }) => {
    enableGeocoder(data);
    data.geocoderStatus.phase = GeocoderPhase.Downloading;
    data.geocoderStatus.download = { preset: GeocoderPreset.Standard, percent: 64 };
    data.geocoderPresets.freeBytes = Math.round(13.7 * 1024 ** 3);
    await render(Page, load);
    await open(app);
    addMessages('en', en);
    await locale.set('en');
    try {
      await expect.element(page.getByText('13.7 GiB free on this server')).toBeVisible();
      data.geocoderStatus.phase = GeocoderPhase.Ready;
      data.geocoderStatus.download = undefined;
      data.geocoderPresets.freeBytes = Math.round(13.4 * 1024 ** 3);
      await expect.element(page.getByText('13.4 GiB free on this server'), { timeout: 8000 }).toBeVisible();
    } finally {
      await locale.set('dev');
    }
  }, 12_000);

  test('displays measured download progress and cancels the observed transfer', async ({
    data,
    render,
    api,
    app,
    settle,
  }) => {
    enableGeocoder(data);
    const lastCheck = '2026-12-03T00:00:00.000Z';
    data.geocoderStatus.lastCheck = lastCheck;
    data.geocoderStatus.phase = GeocoderPhase.Downloading;
    data.geocoderStatus.download = {
      preset: GeocoderPreset.Standard,
      percent: 64,
      downloadedBytes: 201,
      totalBytes: 314,
      remainingSeconds: 60,
    };
    await render(Page, load);
    await open(app);
    await expect.element(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '64');
    await expect.element(page.getByText('admin.geocoder_transfer_remaining')).toBeVisible();
    await page.getByRole('button', { name: 'admin.geocoder_cancel_download' }).click();
    await settle();
    expect(api.cancelGeocoderDownload).toHaveBeenCalledWith({ body: { lastCheck } });
  });

  test('recovers a missing nightly figure on a manual check of the same build', async ({
    data,
    render,
    app,
    api,
    settle,
  }) => {
    enableGeocoder(data);
    await render(Page, load);
    await open(app);
    await expect.element(page.getByText('admin.geocoder_settings_nightly', { exact: true })).toBeVisible();
    data.geocoderPresets.presets.at(-1)!.nightlyBytes = 4000;
    await updateNowButton().click();
    await settle();
    expect(api.createJob).toHaveBeenCalled();
    expect(api.getGeocoderPresets.calls.some(({ params }) => params?.refreshNightly === true)).toBe(true);
    await expect.element(page.getByText('admin.geocoder_settings_nightly_sizes', { exact: true })).toBeVisible();
  });

  test('sends its own nightly refresh while the catalog is still loading', async ({ data, render, app, api }) => {
    enableGeocoder(data);
    await render(Page, load);
    await open(app);
    await expect.element(page.getByText('admin.geocoder_settings_nightly', { exact: true })).toBeVisible();
    const pending = Promise.withResolvers<void>();
    api.on({
      getGeocoderPresets: async ({ params }) => {
        if (!params?.refreshNightly) {
          await pending.promise;
        }
        return { json: data.geocoderPresets };
      },
    });
    try {
      void queryClient.invalidateQueries({ queryKey: QueryKeys.geocoderPresets() });
      await expect.poll(() => queryClient.isFetching({ queryKey: QueryKeys.geocoderPresets() })).toBeGreaterThan(0);
      data.geocoderPresets.presets.at(-1)!.nightlyBytes = 4000;
      await updateNowButton().click();
      await expect.poll(() => api.getGeocoderPresets.calls.some(({ params }) => params?.refreshNightly)).toBe(true);
      expect(api.createJob).toHaveBeenCalled();
      await expect.element(page.getByText('admin.geocoder_settings_nightly_sizes', { exact: true })).toBeVisible();
    } finally {
      pending.resolve();
    }
    await expect.element(page.getByText('admin.geocoder_settings_nightly_sizes', { exact: true })).toBeVisible();
  });

  test('keeps checking the catalog through a manual check before its first load', async ({
    data,
    render,
    app,
    api,
  }) => {
    enableGeocoder(data);
    const firstLoad = Promise.withResolvers<void>();
    const refresh = Promise.withResolvers<void>();
    api.on({
      getGeocoderPresets: async ({ params }) => {
        await (params?.refreshNightly ? refresh.promise : firstLoad.promise);
        return { json: data.geocoderPresets };
      },
    });
    try {
      await render(Page, load);
      await open(app);
      await updateNowButton().click();
      await expect.poll(() => api.createJob.calls.length > 0 && queryClient.isMutating() === 0).toBe(true);
      expect(api.createJob).toHaveBeenCalled();
      await expect.element(page.getByText('admin.geocoder_unreachable', { exact: true })).not.toBeInTheDocument();
      await expect.element(preset('admin.geocoder_preset_standard')).toBeEnabled();
      firstLoad.resolve();
      await expect.poll(() => api.getGeocoderPresets.calls.some(({ params }) => params?.refreshNightly)).toBe(true);
      data.geocoderPresets.presets.at(-1)!.nightlyBytes = 4000;
      refresh.resolve();
      await expect.element(page.getByText('admin.geocoder_settings_nightly_sizes', { exact: true })).toBeVisible();
    } finally {
      firstLoad.resolve();
      refresh.resolve();
    }
  });

  test('leaves the nightly refresh out of later catalog reads', async ({ data, render, app, api, settle }) => {
    enableGeocoder(data);
    await render(Page, load);
    await open(app);
    await expect.element(page.getByText('admin.geocoder_settings_nightly', { exact: true })).toBeVisible();
    await updateNowButton().click();
    await settle();
    expect(api.createJob).toHaveBeenCalled();
    expect(api.getGeocoderPresets.calls.filter(({ params }) => params?.refreshNightly)).toHaveLength(1);
    const before = api.getGeocoderPresets.calls.length;
    await queryClient.invalidateQueries({ queryKey: QueryKeys.geocoderPresets() });
    await settle();
    const later = api.getGeocoderPresets.calls.slice(before);
    expect(later.some(({ params }) => params?.updates === GeocoderUpdates.Mirror)).toBe(true);
    expect(later.filter(({ params }) => params?.refreshNightly)).toEqual([]);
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

  const viewportHeight = 2400;
  const catalogLater = (data: MockData, api: MockApi, catalog: () => GeocoderPresetsResponseDto = mirrorCatalog) => {
    enableGeocoder(data);
    data.geocoderStatus = mirrorStatus();
    const answer = Promise.withResolvers<void>();
    onTestFinished(() => answer.resolve());
    api.on({
      getGeocoderPresets: async () => {
        await answer.promise;
        return { json: catalog() };
      },
    });
    return answer;
  };
  const inEnglish = async (width: number, run: () => Promise<void>) => {
    const original = [window.innerWidth, window.innerHeight] as const;
    await page.viewport(width, viewportHeight);
    try {
      await run();
    } finally {
      await locale.set('dev');
      await page.viewport(...original);
    }
  };
  const showInEnglish = async (app: App) => {
    await open(app);
    addMessages('en', en);
    await locale.set('en');
    await expect.element(preset('Cities')).toBeVisible();
  };

  test.for([1280, 390])(
    'keeps the counted descriptions their size when the catalog arrives, at %i pixels',
    async (width, { data, api, render, app, settle }) => {
      const answer = catalogLater(data, api);
      await inEnglish(width, async () => {
        await render(Page, load);
        await showInEnglish(app);
        const descriptions = ['Cities', 'Maximum quality'].map((name) =>
          preset(name).element().closest('label')!.querySelector(':scope .grow > :nth-child(2)')!,
        );
        const before = await takeLayout(...descriptions);

        answer.resolve();
        await settle();

        await expect.element(preset('Cities')).toHaveAccessibleName(/about 190,000 of the best-known landmarks/);
        expect(await movedSince(before)).toEqual([]);
      });
    },
  );

  test.for([1280, 390])(
    'keeps the nightly sentence its room when the catalog arrives, at %i pixels',
    async (width, { data, api, render, app, settle }) => {
      const answer = catalogLater(data, api);
      await inEnglish(width, async () => {
        await render(Page, load);
        await showInEnglish(app);
        const toggle = page.getByRole('switch', { name: 'Download nightly updates' }).element();
        const sentence = document.querySelector(`#${CSS.escape(toggle.getAttribute('aria-describedby')!)}`)!;
        const before = await takeLayout(sentence.parentElement!);

        answer.resolve();
        await settle();

        expect(sentence.textContent).toMatch(/Each night's download is under/);
        expect(await movedSince(before)).toEqual([]);
      });
    },
  );

  test('shows the dataset list only with its status and credits', async ({ data, api, render, app }) => {
    enableGeocoder(data);
    const status = Promise.withResolvers<void>();
    onTestFinished(() => status.resolve());
    api.on({
      getGeocoderStatus: async () => {
        await status.promise;
        return { json: data.geocoderStatus };
      },
    });
    const shown = render(Page, load).then(() => open(app));
    await expect.poll(() => api.getGeocoderStatus.calls.length).toBeGreaterThan(0);
    const listBeforeStatus = page.getByRole('radiogroup').query();
    status.resolve();
    await shown;

    expect(listBeforeStatus).toBeNull();
    await expect.element(preset('admin.geocoder_preset_cities')).toBeVisible();
    await expect.element(page.getByText('admin.geocoder_serving_date', { exact: true })).toBeVisible();
    await expect.element(page.getByRole('link', { name: credit.text })).toBeVisible();
  });

  test.for([1280, 390])(
    'keeps each dataset row in place when the catalog arrives, at %i pixels',
    async (width, { data, api, render, app, settle }) => {
      const answer = catalogLater(data, api);
      await inEnglish(width, async () => {
        await render(Page, load);
        await showInEnglish(app);
        const before = await takeLayout(...document.querySelectorAll('[role="radiogroup"] label'));

        answer.resolve();
        await settle();

        await expect.element(preset('Places and landmarks')).toHaveAccessibleName(/293\.3\sMiB download/);
        expect(await movedSince(before)).toEqual([]);
      });
    },
  );

  test.for([1280, 390])(
    'keeps every box of the section in place when the mirror is unreachable, at %i pixels',
    async (width, { data, api, render, app, settle }) => {
      const answer = catalogLater(data, api, unreachableMirrorCatalog);
      await inEnglish(width, async () => {
        await render(Page, load);
        await showInEnglish(app);
        const section = preset('Cities').element().closest('.flex.flex-col.gap-4')!;
        const before = await takeLayout(section);

        answer.resolve();
        await settle();

        await expect.element(page.getByText("Couldn't reach the dataset mirror")).toBeVisible();
        expect(await movedSince(before)).toEqual([]);
      });
    },
  );

  const section = () => preset('Cities').element().closest('.flex.flex-col.gap-4')!;

  test.for([
    { width: 1280, mirror: 'answers', catalog: mirrorCatalog },
    { width: 390, mirror: 'answers', catalog: mirrorCatalog },
    { width: 1280, mirror: 'is unreachable', catalog: unreachableMirrorCatalog },
    { width: 390, mirror: 'is unreachable', catalog: unreachableMirrorCatalog },
  ])(
    'keeps every box of the section in place when the mirror $mirror, at $width pixels',
    async ({ width, catalog }, { data, api, render, app, settle }) => {
      const answer = catalogLater(data, api, catalog);
      await inEnglish(width, async () => {
        await render(Page, load);
        await showInEnglish(app);
        const before = await takeLayout(section());

        answer.resolve();
        await settle();

        await expect.element(page.getByText('© OpenStreetMap contributors')).toBeVisible();
        expect(await movedSince(before)).toEqual([]);
      });
    },
  );

  test.for([1280, 390])(
    'keeps every box of the section in place while the free space for updates is sized, at %i pixels',
    async (width, { data, api, render, app, settle }) => {
      let sized = false;
      const answer = catalogLater(data, api, () => {
        const catalog = mirrorCatalog();
        if (!sized) {
          Object.assign(catalog.presets[0], { updateBytes: null, updateBytesPending: true });
        }
        return catalog;
      });
      await inEnglish(width, async () => {
        await render(Page, load);
        await showInEnglish(app);
        const before = await takeLayout(section());

        answer.resolve();
        await settle();
        await expect.element(preset('Cities')).toHaveAccessibleName(/Checking sizes…/);
        const checking = await movedSince(before);
        sized = true;
        await queryClient.refetchQueries({ queryKey: QueryKeys.geocoderPresets() });
        await settle();

        await expect.element(preset('Cities')).toHaveAccessibleName(/377\.9\sMiB free for updates/);
        expect({ checking, sized: await movedSince(before) }).toEqual({ checking: [], sized: [] });
      });
    },
  );

  test.for([1280, 390])(
    'keeps every box of the section in place while Custom checks the sizes of a region, at %i pixels',
    async (width, { data, api, render, app, settle }) => {
      enableGeocoder(data);
      data.geocoderStatus = mirrorStatus();
      const estimate = Promise.withResolvers<void>();
      onTestFinished(() => estimate.resolve());
      api.on({
        getGeocoderPresets: async ({ params }) => {
          if (!params?.region || params.region === 'planet') {
            return { json: mirrorCatalog() };
          }
          await estimate.promise;
          return { json: { ...mirrorCatalog(), freeBytes: 533_845_000_000 } };
        },
      });
      await inEnglish(width, async () => {
        await render(Page, load);
        await showInEnglish(app);
        await settle();
        await preset('Custom').click();
        await settle();
        await page.getByRole('checkbox', { name: 'Whole world' }).click();
        await expect
          .poll(() => api.getGeocoderPresets.calls.some(({ params }) => params?.region === 'europe'))
          .toBe(true);
        const before = await takeLayout(section());

        estimate.resolve();
        await settle();

        expect(await movedSince(before)).toEqual([]);
      });
    },
  );
});
