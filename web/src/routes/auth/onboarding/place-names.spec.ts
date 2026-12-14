import de from '#i18n/de.json';
import en from '#i18n/en.json';
import es from '#i18n/es.json';
import ru from '#i18n/ru.json';
import { queryClient } from '#lib/queries/client.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import { getServerConfigQuery } from '#lib/queries/server-info.query.ts';
import { Route } from '#lib/route.ts';
import { localeSetting } from '#lib/stores/preferences.store.ts';
import { formatAxisValue } from '#lib/utils/geocoder-display.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import type { MockData } from '#test/common/data.ts';
import type { MockApi } from '#test/common/dispatcher.ts';
import { test } from '#test/unit/fixtures.ts';
import { mirrorCatalog, unreachableMirrorCatalog } from '#test/unit/geocoder-mirror.ts';
import { movedSince, takeLayout } from '#test/unit/layout.ts';
import type { MockConsole } from '#test/unit/mocks/logger.ts';
import {
  ConfigSource,
  GeocoderPreset,
  GeocoderUpdates,
  type GeocoderAxisValueDto,
  type GeocoderPresetsResponseDto,
} from '@immich/sdk';
import { toastManager } from '@immich/ui';
import { addMessages, locale } from 'svelte-i18n';
import { expect, onTestFinished, vi } from 'vitest';
import { page } from 'vitest/browser';
import '../../../app.css';
import Page from './+page.svelte';
import { load } from './+page.ts';

const radio = (id: string) => page.getByRole('radio', { name: new RegExp(id) });
const next = () => page.getByRole('button', { name: 'mobile_app' });
test.beforeEach(async ({ data, router }) => {
  data.isOnboarded = false;
  data.serverConfig.isOnboarded = false;
  data.adminOnboardingSteps = ['geocoder'];
  data.adminConfig.reverseGeocoding.geocoder.updates = GeocoderUpdates.Mirror;
  data.geocoderPresets.catalogDate = '2026-12-02';
  for (const card of data.geocoderPresets.presets) {
    card.available = true;
    card.downloadBytes = 25;
    card.updateBytes = 100;
    card.selection = {
      region: 'planet',
      mode: 'admin',
      quality: 'simplified',
      poiTier: 'major',
      names: 'all',
      water: 'none',
    };
  }
  data.geocoderPresets.axes.region = [
    { value: 'planet', label: 'World' },
    { value: 'europe', label: 'Europe' },
  ];
  await queryClient.refetchQueries({ queryKey: getServerConfigQuery().queryKey, exact: true });
  await router.goto(Route.onboarding({ step: 'geocoder' }));
});

test('keeps all panes in the layout and exposes the selected one', async ({ render }) => {
  await render(Page, load);
  const group = page.getByRole('radiogroup', { name: 'admin.geocoder_preset_setting' });
  await expect.element(group).toBeVisible();
  await expect.element(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '8');
  const panes = [...document.querySelectorAll<HTMLElement>('[aria-live="polite"] [data-pane]')];
  expect(panes).toHaveLength(5);
  const card = document.querySelector('#onboarding-card')!;
  const initial = card.getBoundingClientRect().height;
  for (const pane of panes) {
    await group.getByRole('radio').nth(panes.indexOf(pane)).click();
    expect(panes.filter((item) => getComputedStyle(item).visibility === 'visible')).toEqual([pane]);
    expect(new Set(panes.map((item) => item.getBoundingClientRect().top)).size).toBe(1);
    expect(card.getBoundingClientRect().height).toBe(initial);
  }
  expect(page.getByRole('combobox').all()).toHaveLength(7);
});

test('pads the card by 24 pixels on a phone and keeps its height across datasets', async ({ render, settle }) => {
  const original = [window.innerWidth, window.innerHeight] as const;
  await page.viewport(390, 2000);
  try {
    await render(Page, load);
    await settle();
    const group = page.getByRole('radiogroup', { name: 'admin.geocoder_preset_setting' });
    await expect.element(group).toBeVisible();
    const card = document.querySelector<HTMLElement>('#onboarding-card')!;
    const { paddingInlineStart, paddingInlineEnd } = getComputedStyle(card);
    expect([paddingInlineStart, paddingInlineEnd]).toEqual(['24px', '24px']);
    const height = card.getBoundingClientRect().height;
    for (const radio of group.getByRole('radio').all()) {
      await radio.click();
      expect(card.getBoundingClientRect().height).toBe(height);
    }
  } finally {
    await page.viewport(...original);
  }
});

/** How many lines the text in an element takes. */
const textLines = (element: Element) => {
  const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const lines = new Set<number>();
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const { top, width } of range.getClientRects()) {
      if (width > 0) {
        lines.add(Math.round(top));
      }
    }
  }
  return lines.size;
};

test.for([
  { language: 'es', messages: es, width: 390, labels: ['Copias de seguridad', 'Aplicación móvil'] },
  { language: 'ru', messages: ru, width: 390, labels: ['Резервное копирование', 'Мобильное приложение'] },
  { language: 'en', messages: en, width: 390, labels: ['Backups', 'Mobile App'] },
  { language: 'en', messages: en, width: 320, labels: ['Backups', 'Mobile App'] },
])(
  'keeps each footer button on one line in $language at $width pixels',
  async ({ language, messages, width, labels }, { render, settle }) => {
    const original = [window.innerWidth, window.innerHeight] as const;
    await page.viewport(width, 2000);
    addMessages(language, messages);
    await locale.set(language);
    try {
      await render(Page, load);
      await settle();
      const buttons = [
        ...document.querySelector('#onboarding-card')!.lastElementChild!.querySelectorAll('button'),
      ].filter((button) => button.checkVisibility({ visibilityProperty: true }));
      expect(buttons.map((button) => button.textContent?.trim())).toEqual(labels);
      for (const button of buttons) {
        expect(textLines(button), button.textContent!).toBe(1);
      }
    } finally {
      await locale.set('dev');
      await page.viewport(...original);
    }
  },
);

// The option lists of the design, with the counts its region board shows.
const designAxes = () => ({
  region: [
    'planet',
    'africa',
    'antarctica',
    'asia',
    'central-america',
    'europe',
    'north-america',
    'oceania',
    'south-america',
  ].map((value) => ({ value, label: value })),
  mode: ['admin-minimal', 'admin', 'no-addresses', 'full'].map((value) => ({ value, label: value })),
  poiTier: [
    { value: 'none', label: 'None' },
    { value: 'major', label: 'Major', count: 900_000 },
    { value: 'notable', label: 'Notable', count: 3_800_000 },
    { value: 'all', label: 'All', count: 24_500_000 },
  ],
  water: [
    { value: 'none', label: 'None' },
    { value: 'major', label: 'Major', count: 98_000 },
    { value: 'all', label: 'All', count: 1_240_000 },
    { value: 'all-exact', label: 'All, exact' },
  ],
  quality: [
    { value: 'simplified', label: 'Simplified', precisionMeters: 37.5 },
    { value: 'exact', label: 'Exact' },
  ],
  names: [
    { value: 'en', label: 'en' },
    { value: 'all', label: 'all' },
  ],
});

const textWidth = (element: Element) => {
  const range = document.createRange();
  range.selectNodeContents(element);
  return range.getBoundingClientRect().width;
};

/** A computed length in pixels, or 0 for a keyword such as a column gap of normal. */
const pixels = (element: Element, property: string) => {
  const value = element.computedStyleMap().get(property);
  return value instanceof CSSUnitValue ? value.value : 0;
};

/** Whether an element's text is wider than its content box, below a pixel as the browser decides on an ellipsis. */
const overflows = (element: Element) =>
  textWidth(element) >
  element.getBoundingClientRect().width - pixels(element, 'padding-left') - pixels(element, 'padding-right');

/** Whether a Custom field's name sits beside its select or above it. */
const fieldLayout = (control: HTMLSelectElement) =>
  control.closest('.field')!.firstElementChild!.getBoundingClientRect().bottom <= control.getBoundingClientRect().top
    ? 'above'
    : 'beside';

const shortNames: Record<string, string> = {
  'Streets and house numbers': 'House numbers',
  'Seas, oceans and large lakes': 'Seas and large lakes',
};

test.for([
  { width: 1280, numberFormat: 'en-US' },
  { width: 1280, numberFormat: 'en-GB' },
  { width: 430, numberFormat: 'en-US' },
  { width: 412, numberFormat: 'en-US' },
  { width: 390, numberFormat: 'en-US' },
])(
  'lays out the seven Custom fields alike at $width pixels, showing every selected option whole in $numberFormat',
  async ({ width, numberFormat }, { data, render }) => {
    const original = [window.innerWidth, window.innerHeight] as const;
    data.geocoderPresets.axes = designAxes();
    await page.viewport(width, width < 760 ? 2000 : 760);
    addMessages('en', en);
    await locale.set('en');
    localeSetting.set(numberFormat);
    try {
      await render(Page, load);
      await radio('Custom').click();
      await expect.element(page.getByRole('combobox', { name: 'Level of detail' })).toHaveValue('admin');
      const controls = [...document.querySelectorAll<HTMLSelectElement>('[data-pane="custom"] select')];
      expect(controls).toHaveLength(7);
      const optionTexts = (field: string) =>
        [...controls.find((control) => control.getAttribute('aria-label') === field)!.options].map(
          (option) => option.text,
        );
      expect(optionTexts('Level of detail')).toEqual([
        'Cities and towns',
        'Suburbs and postcodes',
        'Streets',
        'Streets and house numbers',
      ]);
      // The step names bodies of water as its design does, without the counts Settings gives them.
      expect(optionTexts('Bodies of water')).toEqual([
        'None',
        'Seas, oceans and large lakes',
        'All',
        'All, with exact shores',
      ]);
      const names = controls.map((control) => control.closest('.field')!.firstElementChild!);
      for (const name of names) {
        const { fontSize, fontWeight } = getComputedStyle(name);
        expect({ fontSize, fontWeight }, name.textContent!).toEqual({ fontSize: '12px', fontWeight: '500' });
      }
      for (const control of controls) {
        const { fontSize, paddingTop, paddingBottom, paddingInlineStart, paddingInlineEnd } = getComputedStyle(control);
        expect({ fontSize, paddingTop, paddingBottom, paddingInlineStart, paddingInlineEnd }).toEqual({
          fontSize: '13px',
          paddingTop: '5px',
          paddingBottom: '5px',
          paddingInlineStart: '8px',
          paddingInlineEnd: '8px',
        });
      }
      const layouts = new Set(controls.map((control) => fieldLayout(control)));
      expect(layouts.size).toBe(1);
      if (width === 1280) {
        expect([...layouts]).toEqual(['beside']);
        // Every name on one line.
        for (const name of names) {
          expect(textLines(name), name.textContent!).toBe(1);
        }
        const rowGaps = controls
          .slice(1)
          .map(
            (control, index) => control.getBoundingClientRect().top - controls[index].getBoundingClientRect().bottom,
          );
        expect(new Set(rowGaps)).toEqual(new Set([4]));
      }
      if (layouts.has('beside')) {
        // One column of names, with every select beside it at the same start and width.
        const edges = (elements: Element[], edge: 'left' | 'width') =>
          new Set(elements.map((element) => Math.round(element.getBoundingClientRect()[edge]))).size;
        expect([edges(names, 'left'), edges(controls, 'left'), edges(controls, 'width')]).toEqual([1, 1, 1]);
        for (const [index, name] of names.entries()) {
          expect(name.getBoundingClientRect().right).toBeLessThanOrEqual(controls[index].getBoundingClientRect().left);
        }
      }
      const clipped: string[] = [];
      for (const control of controls) {
        const text = control.previousElementSibling as HTMLElement;
        expect(text.getAttribute('aria-hidden')).toBe('true');
        expect(getComputedStyle(text).textOverflow).toBe('ellipsis');
        const initial = control.value;
        for (const option of control.options) {
          await page.elementLocator(control).selectOptions(option.value);
          await expect.poll(() => text.textContent?.trim()).toBe(shortNames[option.text] ?? option.text);
          expect(control.title).toBe(option.text);
          if (overflows(text)) {
            clipped.push(text.textContent!.trim());
          }
          expect(fieldLayout(control), option.text).toBe([...layouts][0]);
        }
        await page.elementLocator(control).selectOptions(initial);
      }
      expect(clipped).toEqual([]);
    } finally {
      localeSetting.set('default');
      await locale.set('dev');
      await page.viewport(...original);
    }
  },
);

// The points of interest the mirror counts, in the whole world and in each region.
const mirrorPoints = () => [
  { value: 'none', label: 'None' },
  {
    value: 'landmarks',
    label: 'Landmarks',
    count: 185_066,
    countByRegion: { europe: 102_115, asia: 41_027, 'central-america': 1571, antarctica: 154 },
  },
  {
    value: 'major',
    label: 'Major',
    count: 719_111,
    countByRegion: { europe: 338_170, asia: 131_704, 'central-america': 8589, antarctica: 1586 },
  },
  {
    value: 'notable',
    label: 'Notable',
    count: 3_559_796,
    countByRegion: { europe: 1_524_723, asia: 840_338, 'central-america': 47_425, antarctica: 5309 },
  },
  {
    value: 'all',
    label: 'All',
    count: 24_235_024,
    countByRegion: { europe: 10_822_987, asia: 6_077_419, 'central-america': 368_456, antarctica: 5967 },
  },
];

test.for(['planet', 'europe', 'asia', 'central-america', 'antarctica'])(
  'shows every points of interest option of %s whole when selected at 1280 × 760',
  async (region, { data, render }) => {
    const original = [window.innerWidth, window.innerHeight] as const;
    data.geocoderPresets.axes = { ...designAxes(), poiTier: mirrorPoints() };
    await page.viewport(1280, 760);
    addMessages('en', en);
    await locale.set('en');
    try {
      await render(Page, load);
      await radio('Custom').click();
      const regions = page.getByRole('combobox', { name: 'Region' });
      await regions.selectOptions(region);
      await expect.element(regions).toHaveValue(region);
      const control = page.getByRole('combobox', { name: 'Points of interest' }).element() as HTMLSelectElement;
      const text = control.previousElementSibling as HTMLElement;
      expect(control.options).toHaveLength(5);
      for (const option of control.options) {
        await page.elementLocator(control).selectOptions(option.value);
        await expect.poll(() => text.textContent?.trim()).toBe(option.text);
        expect(overflows(text), option.text).toBe(false);
      }
    } finally {
      await locale.set('dev');
      await page.viewport(...original);
    }
  },
);

// The map grows, so each option has to fit the counts it may read later, not only today's.
const countGrowth = 10;

/** Every label an option can read in a number format, for each count up to the given one. */
const countedLabels = (
  option: GeocoderAxisValueDto,
  top: number,
  t: Parameters<typeof formatAxisValue>[2],
  numberFormat: string,
) => {
  const labels = new Set<string>();
  // Three significant digits give every value the label rounds to.
  for (let scale = 1; scale * 100 <= top; scale *= 10) {
    for (let digits = 100; digits < 1000 && digits * scale <= top; digits++) {
      labels.add(formatAxisValue('poiTier', { ...option, count: digits * scale }, t, numberFormat));
    }
  }
  return labels;
};

test.for(['en-US', 'en-GB'])(
  'fits every points of interest option at 1280 × 760 up to ten times its count today, in the %s number format',
  async (numberFormat, { data, render }) => {
    const original = [window.innerWidth, window.innerHeight] as const;
    data.geocoderPresets.axes = { ...designAxes(), poiTier: mirrorPoints() };
    await page.viewport(1280, 760);
    addMessages('en', en);
    await locale.set('en');
    try {
      const t = await getFormatter();
      await render(Page, load);
      await radio('Custom').click();
      const control = page.getByRole('combobox', { name: 'Points of interest' }).element() as HTMLSelectElement;
      await expect.poll(() => control.options.length).toBe(5);
      // A copy of the selected text in the same cell measures each label without changing the selection.
      const text = control.previousElementSibling!.cloneNode() as HTMLElement;
      control.before(text);
      const clipped: string[] = [];
      for (const option of mirrorPoints()) {
        for (const label of countedLabels(option, (option.count ?? 0) * countGrowth, t, numberFormat)) {
          text.textContent = label;
          if (overflows(text)) {
            clipped.push(label);
          }
        }
      }
      text.remove();
      expect(clipped).toEqual([]);
    } finally {
      await locale.set('dev');
      await page.viewport(...original);
    }
  },
);

const upgrade = async (data: MockData) => {
  data.isOnboarded = true;
  data.serverConfig.isOnboarded = true;
  data.legacyPhotoCount = 7;
  await queryClient.refetchQueries({ queryKey: getServerConfigQuery().queryKey, exact: true });
};
const lockedByConfigFile = (data: MockData) =>
  void (data.adminConfigFields = [
    {
      key: 'reverseGeocoding.geocoder.preset',
      envName: 'IMMICH_CONFIG_REVERSE_GEOCODING_GEOCODER_PRESET',
      value: GeocoderPreset.Cities,
      sources: [{ source: ConfigSource.File, value: GeocoderPreset.Cities }],
      isEditable: false,
    },
  ]);

const citiesCard = (data: MockData) =>
  data.geocoderPresets.presets.find((card) => card.preset === GeocoderPreset.Cities)!;

/** The states the step must fit 1280 × 760 in: a setup before it renders, and an action once it has. */
const fitStates: Record<
  string,
  {
    setup?: (data: MockData, api: MockApi) => void | Promise<void>;
    act?: (fixtures: { data: MockData; api: MockApi; logger: MockConsole }) => Promise<void>;
  }
> = {
  light: {},
  dark: { setup: () => void document.documentElement.classList.add('dark') },
  'right to left': { setup: () => void document.body.setAttribute('dir', 'rtl') },
  'German, in English where it has no translation': {
    setup: async () => {
      addMessages('de', en, de);
      await locale.set('de');
    },
  },
  'Russian, in English where it has no translation': {
    setup: async () => {
      addMessages('ru', en, ru);
      await locale.set('ru');
    },
  },
  'a maximum quality warning with a shortfall': {
    setup: (data) => {
      data.geocoderPresets.freeBytes = 10;
      Object.assign(data.geocoderPresets.presets[3], {
        recommendedMemoryBytes: 2_190_000_000,
        updateSeconds: { ssd: [657, 657], hdd: [1953, 8425] },
      });
    },
  },
  'an upgrade': { setup: upgrade },
  'a config file': { setup: lockedByConfigFile },
  'an upgrade with a config file': {
    setup: async (data) => {
      await upgrade(data);
      lockedByConfigFile(data);
    },
  },
  'an unreachable mirror': { setup: (data) => void (data.geocoderPresets.catalogDate = null) },
  'a config file with an unreachable mirror': {
    setup: (data) => {
      lockedByConfigFile(data);
      data.geocoderPresets.catalogDate = null;
    },
  },
  'an upgrade with a config file and an unreachable mirror': {
    setup: async (data) => {
      await upgrade(data);
      lockedByConfigFile(data);
      data.geocoderPresets.catalogDate = null;
    },
  },
  'an upgrade with an unreachable mirror': {
    setup: async (data) => {
      await upgrade(data);
      data.geocoderPresets.catalogDate = null;
    },
  },
  'an upgrade with an unreachable mirror, after trying again': {
    setup: async (data) => {
      await upgrade(data);
      data.geocoderPresets.catalogDate = null;
    },
    act: async ({ data }) => {
      data.geocoderPresets.catalogDate = '2026-12-02';
      const retry = page.getByRole('button', { name: en.try_again });
      await retry.click();
      await expect.element(retry).not.toBeInTheDocument();
      await expect.element(radio('Streets')).toBeEnabled();
    },
  },
  'a dataset the mirror refuses': {
    setup: (data) =>
      void Object.assign(data.geocoderPresets.presets[1], {
        diskBytes: null,
        updateBytes: null,
        error: 'The mirror has no search index sizes for this selection',
      }),
  },
  'a failed custom estimate': {
    setup: (data, api) =>
      void api.on({
        getGeocoderPresets: ({ params }) => ({
          json: params?.region ? { ...data.geocoderPresets, catalogDate: null } : data.geocoderPresets,
        }),
      }),
  },
  'a failed save': {
    setup: (_, api) =>
      void api.on({ updateAdminConfig: () => ({ status: 500, json: { message: 'failed', statusCode: 500 } }) }),
    act: async ({ api }) => {
      await radio('Streets').click();
      await page.getByRole('button', { name: en.mobile_app }).click();
      await expect.element(page.getByText(en.admin.geocoder_save_failed)).toBeVisible();
      expect(api.updateAdminConfig).toHaveBeenCalled();
    },
  },
};

test.for(Object.keys(fitStates))(
  'fits the card at 1280 × 760 without scrolling, at one height across datasets and regions, with %s',
  async (state, { data, api, render, logger, settle }) => {
    const original = [window.innerWidth, window.innerHeight] as const;
    const { setup, act } = fitStates[state];
    data.geocoderPresets.axes = {
      ...designAxes(),
      poiTier: [
        { value: 'none', label: 'None' },
        { value: 'landmarks', label: 'Landmarks', count: 185_066, countByRegion: { antarctica: 154 } },
        { value: 'major', label: 'Major', count: 900_000, countByRegion: { antarctica: 0 } },
        { value: 'notable', label: 'Notable', count: 3_800_000, countByRegion: { antarctica: 0 } },
        { value: 'all', label: 'All', count: 24_500_000, countByRegion: { antarctica: 2300 } },
      ],
    };
    const cities = citiesCard(data);
    cities.selection = { ...cities.selection!, poiTier: 'landmarks' };
    await page.viewport(1280, 760);
    addMessages('en', en);
    await locale.set('en');
    try {
      await setup?.(data, api);
      await render(Page, load);
      await settle();
      const card = document.querySelector<HTMLElement>('#onboarding-card')!;
      const height = card.getBoundingClientRect().height;
      const fits = (when: string) => {
        expect(card.scrollHeight, `${state}, ${when}`).toBeLessThanOrEqual(card.clientHeight);
        expect(card.getBoundingClientRect().height, `${state}, ${when}`).toBe(height);
        expect(card.getBoundingClientRect().bottom, `${state}, ${when}`).toBeLessThanOrEqual(760);
      };
      fits('as it opens');
      if (act) {
        await act({ data, api, logger });
        await settle();
        fits('after the action');
      }
      for (const choice of page.getByRole('radio').all()) {
        if ((choice.element() as HTMLInputElement).disabled) {
          continue;
        }
        await choice.click();
        fits(choice.element().getAttribute('value')!);
      }
      const region = page.getByRole('combobox', { name: 'Region' });
      if (
        (radio('Custom').element() as HTMLInputElement).disabled ||
        (region.element() as HTMLSelectElement).disabled
      ) {
        return;
      }
      await radio('Custom').click();
      for (const { value } of (region.element() as HTMLSelectElement).options) {
        await region.selectOptions(value);
        await expect.element(region).toHaveValue(value);
        fits(value);
      }
    } finally {
      document.documentElement.classList.remove('dark');
      document.body.removeAttribute('dir');
      await locale.set('dev');
      await page.viewport(...original);
    }
  },
);

test('keeps every Custom field in place and the card its height while a region changes the counts and the sizes', async ({
  data,
  api,
  render,
  settle,
}) => {
  const original = [window.innerWidth, window.innerHeight] as const;
  data.geocoderPresets.axes = {
    ...designAxes(),
    poiTier: [
      { value: 'none', label: 'None' },
      { value: 'major', label: 'Major', count: 900_000, countByRegion: { antarctica: 0 } },
      { value: 'notable', label: 'Notable', count: 3_800_000, countByRegion: { antarctica: 0 } },
      { value: 'all', label: 'All', count: 24_500_000, countByRegion: { antarctica: 2300 } },
    ],
  };
  const estimate = Promise.withResolvers<void>();
  api.on({
    getGeocoderPresets: async ({ params }) => {
      if (params?.region) {
        await estimate.promise;
      }
      return { json: data.geocoderPresets };
    },
  });
  await page.viewport(1280, 760);
  addMessages('en', en);
  await locale.set('en');
  try {
    await render(Page, load);
    await settle();
    await radio('Custom').click();
    const card = document.querySelector('#onboarding-card')!;
    const pane = page.elementLocator(document.querySelector('[data-pane="custom"]')!);
    const points = page.getByRole('combobox', { name: 'Points of interest' }).element() as HTMLSelectElement;
    const layout = () => ({
      fields: [...document.querySelectorAll<HTMLSelectElement>('[data-pane="custom"] select')].map((control) => {
        const { top, left, width } = control.getBoundingClientRect();
        return { top, left, width };
      }),
      height: card.getBoundingClientRect().height,
    });
    await expect.poll(() => [...points.options].map((option) => option.text)).toContain('All (about 24.5M)');
    const world = layout();

    await page.getByRole('combobox', { name: 'Region' }).selectOptions('antarctica');

    await expect.poll(() => [...points.options].map((option) => option.text)).toContain('All (about 2.3K)');
    await expect.element(pane.getByText('Checking sizes…')).toBeVisible();
    expect(layout()).toEqual(world);
    estimate.resolve();
    await expect.element(pane.getByText('Checking sizes…')).not.toBeVisible();
    expect(layout()).toEqual(world);
  } finally {
    await locale.set('dev');
    await page.viewport(...original);
  }
});

/** Where the dropdown arrow the browser draws inside a select starts, in pixels from the select's left edge. */
const arrowStart = async (control: HTMLSelectElement) => {
  const base64 = await page.screenshot({ element: control, save: false });
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (char) => char.codePointAt(0)!)]));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d')!;
  context.drawImage(bitmap, 0, 0);
  const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
  const darkLevel = 3 * 128;
  const dark = (x: number) =>
    Array.from({ length: bitmap.height }, (_, y) => (y * bitmap.width + x) * 4).some(
      (index) => data[index] + data[index + 1] + data[index + 2] < darkLevel,
    );
  let x = bitmap.width - 1;
  while (x > 0 && !dark(x)) {
    x--;
  }
  while (x > 0 && (dark(x - 1) || dark(x - 2))) {
    x--;
  }
  return (x * control.getBoundingClientRect().width) / bitmap.width;
};

test.for([1280, 390])(
  'clips a selected value wider than its select with an ellipsis before the arrow at %i pixels',
  async (width, { data, render }) => {
    const original = [window.innerWidth, window.innerHeight] as const;
    const label = 'Seas, oceans, large lakes, rivers, canals and every named pond in the whole wide world';
    data.geocoderPresets.axes.water = [
      { value: 'none', label: 'None' },
      { value: 'everything', label },
    ];
    await page.viewport(width, width < 760 ? 2000 : 760);
    addMessages('en', en);
    await locale.set('en');
    try {
      await render(Page, load);
      await radio('Custom').click();
      const select = page.getByRole('combobox', { name: 'Bodies of water' });
      await select.selectOptions('everything');
      const control = select.element() as HTMLSelectElement;
      const text = control.previousElementSibling as HTMLElement;
      await expect.poll(() => text.textContent?.trim()).toBe(label);
      const { textOverflow, whiteSpace, overflowX } = getComputedStyle(text);
      expect({ textOverflow, whiteSpace, overflowX }).toEqual({
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        overflowX: 'hidden',
      });
      expect(text.scrollWidth).toBeGreaterThan(text.clientWidth);
      expect(textWidth(text)).toBeGreaterThan(control.getBoundingClientRect().width);
      // The select's title and its open list keep the whole text.
      expect(control.title).toBe(label);
      expect(control.selectedOptions[0].text).toBe(label);
      text.style.visibility = 'hidden';
      const arrow = await arrowStart(control);
      text.style.visibility = '';
      expect(arrow).toBeGreaterThan(control.getBoundingClientRect().width / 2);
      expect(text.getBoundingClientRect().right - control.getBoundingClientRect().left).toBeLessThanOrEqual(arrow);
      // A long option leaves the fields where the pane's width puts them.
      const layouts = [...document.querySelectorAll<HTMLSelectElement>('[data-pane="custom"] select')].map((item) =>
        fieldLayout(item),
      );
      expect(new Set(layouts)).toEqual(new Set([width === 1280 ? 'beside' : 'above']));
    } finally {
      await locale.set('dev');
      await page.viewport(...original);
    }
  },
);

test('switching updates off selects Cities and saves it', async ({ render, api, settle }) => {
  await render(Page, load);
  await radio('preset_streets').click();
  const toggle = page.getByRole('switch');
  const card = document.querySelector('#onboarding-card')!;
  const previousHeight = card.getBoundingClientRect().height;
  await toggle.click();
  await expect.element(toggle).toHaveAttribute('aria-describedby');
  await expect.element(radio('preset_cities')).toBeChecked();
  await expect.element(radio('preset_streets')).toBeDisabled();
  expect(card.getBoundingClientRect().height).toBe(previousHeight);
  await next().click();
  await settle();
  expect(api.updateMyAdminOnboarding).toHaveBeenCalledWith({ body: { stepId: 'geocoder' } });
  expect(api.updateAdminConfig).toHaveBeenCalledWith({
    body: expect.objectContaining({
      reverseGeocoding: expect.objectContaining({
        geocoder: expect.objectContaining({ preset: GeocoderPreset.Cities, updates: GeocoderUpdates.Off }),
      }),
    }),
  });
});

test('allows picking while checking sizes', async ({ render, data, api }) => {
  const pending = Promise.withResolvers<void>();
  api.on({
    getGeocoderPresets: async () => {
      await pending.promise;
      return { json: data.geocoderPresets };
    },
  });
  await render(Page, load);
  await radio('preset_streets').click();
  await expect.element(radio('preset_streets')).toBeChecked();
  const pane = page.elementLocator(document.querySelector('[data-pane="streets"]')!);
  await expect.element(pane.getByText('admin.geocoder_checking_sizes').first()).toBeVisible();
  pending.resolve();
});

test('checks the free space for updates of the dataset in use until the server has sized it', async ({
  data,
  render,
}) => {
  Object.assign(data.geocoderPresets.presets[0], { updateBytes: null, updateBytesPending: true });
  await render(Page, load);
  const pane = page.elementLocator(document.querySelector('[data-pane="cities"]')!);
  await expect.element(pane.getByText('admin.geocoder_checking_sizes')).toBeVisible();
});

test('tells of an unreachable mirror in a step the config file locks and tries it again', async ({ data, render }) => {
  lockedByConfigFile(data);
  data.geocoderPresets.catalogDate = null;
  await render(Page, load);
  await expect.element(page.getByText('admin.geocoder_choice_locked')).toBeVisible();
  const unreachable = page.getByText('admin.geocoder_unreachable', { exact: true });
  await expect.element(unreachable).toBeVisible();
  const card = document.querySelector<HTMLElement>('#onboarding-card')!;
  const height = card.clientHeight;
  data.geocoderPresets.catalogDate = '2026-12-02';
  await page.getByRole('button', { name: 'try_again' }).click();
  await expect.element(unreachable).not.toBeVisible();
  expect(card.clientHeight).toBe(height);
});

test('explains an unreachable mirror and leaves Cities available', async ({ data, render }) => {
  data.geocoderPresets.catalogDate = null;
  await render(Page, load);
  await expect.element(radio('preset_cities')).toBeEnabled();
  await expect.element(radio('preset_standard')).toBeDisabled();
  await expect.element(page.getByRole('button', { name: 'try_again' })).toBeVisible();
});

test.for([
  [1280, 760],
  [390, 2000],
] as const)(
  'keeps the card size when trying again restores the catalog at %j',
  async ([width, height], { data, render, api, settle }) => {
    const original = [window.innerWidth, window.innerHeight] as const;
    await page.viewport(width, height);
    addMessages('en', en);
    await locale.set('en');
    try {
      let online = false;
      api.on({
        getGeocoderPresets: () => ({
          json: {
            ...data.geocoderPresets,
            catalogDate: online ? data.geocoderPresets.catalogDate : null,
            presets: data.geocoderPresets.presets.map((card) => ({ ...card, nightlyBytes: online ? 106_400 : null })),
          },
        }),
      });
      await render(Page, load);
      await settle();
      const retry = page.getByRole('button', { name: 'Try again' });
      await expect.element(retry).toBeVisible();
      const card = document.querySelector<HTMLElement>('#onboarding-card')!;
      const height = card.clientHeight;
      expect(card.scrollHeight).toBe(height);
      online = true;
      await retry.click();
      await expect.element(retry).not.toBeInTheDocument();
      expect(Math.abs(card.clientHeight - height)).toBeLessThanOrEqual(1);
    } finally {
      await locale.set('dev');
      await page.viewport(...original);
    }
  },
);

test('rounds the nightly download of Cities', async ({ data, render }) => {
  data.geocoderPresets.presets = data.geocoderPresets.presets.map((card) => ({ ...card, nightlyBytes: 106_394 }));
  addMessages('en', en);
  await locale.set('en');
  try {
    await render(Page, load);
    await expect.element(page.getByText(/About 100\u{A0}KiB a night for Cities/u)).toBeVisible();
  } finally {
    await locale.set('dev');
  }
});

const citiesDescription = () => document.querySelector('[data-pane="cities"] p')?.textContent?.trim();

test.for([
  { region: 'planet', count: '190,000' },
  { region: 'europe', count: '100,000' },
])(
  'names about $count of the best-known landmarks in the Cities detail when Cities covers $region',
  async ({ region, count }, { data, render }) => {
    data.geocoderPresets.axes.poiTier = mirrorPoints();
    const cities = citiesCard(data);
    cities.selection = { ...cities.selection!, region, poiTier: 'landmarks' };
    addMessages('en', en);
    await locale.set('en');
    try {
      await render(Page, load);
      await expect
        .poll(citiesDescription)
        .toBe(
          `Countries, states, cities, towns and islands, and about ${count} of the best-known landmarks. Included with Immich and kept up to date. Search finds places by their English or local name.`,
        );
    } finally {
      await locale.set('dev');
    }
  },
);

test.for([
  { catalog: 'the catalog has no points of interest', region: 'planet', tier: 'landmarks', poiTier: [] },
  {
    catalog: 'the catalog has landmarks without a count',
    region: 'planet',
    tier: 'landmarks',
    poiTier: [{ value: 'landmarks', label: 'Landmarks' }],
  },
  {
    catalog: 'the catalog has no landmark count for the region Cities covers',
    region: 'europe',
    tier: 'landmarks',
    poiTier: [{ value: 'landmarks', label: 'Landmarks', count: 185_066, countByRegion: { asia: 41_027 } }],
  },
  {
    catalog: 'the catalog counts no landmarks in the region Cities covers',
    region: 'europe',
    tier: 'landmarks',
    poiTier: [{ value: 'landmarks', label: 'Landmarks', count: 185_066, countByRegion: { europe: 0 } }],
  },
  { catalog: 'Cities has no points of interest', region: 'planet', tier: 'none', poiTier: mirrorPoints() },
  { catalog: 'Cities has the major points of interest', region: 'planet', tier: 'major', poiTier: mirrorPoints() },
])(
  'keeps the Cities detail without a landmark count when $catalog',
  async ({ region, tier, poiTier }, { data, render, settle }) => {
    data.geocoderPresets.axes.poiTier = poiTier;
    const cities = citiesCard(data);
    cities.selection = { ...cities.selection!, region, poiTier: tier };
    addMessages('en', en);
    await locale.set('en');
    try {
      await render(Page, load);
      await settle();
      expect(citiesDescription()).toBe(en.admin.geocoder_detail_cities);
    } finally {
      await locale.set('dev');
    }
  },
);

test('keeps every size in the step with its unit, in sentences as in figures', async ({ data, render }) => {
  data.geocoderPresets.freeBytes = 500 * 1024 ** 2;
  Object.assign(data.geocoderPresets.presets[0], { downloadBytes: 82_173_073, nightlyBytes: 106_357 });
  Object.assign(data.geocoderPresets.presets[3], {
    nightlyBytes: 8_101_885,
    recommendedMemoryBytes: 2_190_000_000,
    updateBytes: 18_253_500_619,
  });
  addMessages('en', en);
  await locale.set('en');
  try {
    await render(Page, load);
    await expect.element(page.getByText(/About 100\u{A0}KiB a night for Cities/u)).toBeVisible();
    const text = document.querySelector('#onboarding-card')!.textContent!;
    for (const sentence of [
      /None \(78\.4.MiB if downloaded again\)/,
      /Best on an SSD with 2\.1.GiB of free memory/,
      /needs 16\.6.GiB more free space/,
      /500.MiB free on this server/,
      /About 100.KiB a night for Cities, under 8.MiB for the largest/,
    ]) {
      expect(text).toMatch(sentence);
    }
    expect(text.match(/\d (?:[KMGT]i)?B\b/g)).toBeNull();
  } finally {
    await locale.set('dev');
  }
});

test('rounds the space a dataset needs up in its figures', async ({ data, render }) => {
  Object.assign(data.geocoderPresets.presets[1], {
    downloadBytes: 307_518_143,
    diskBytes: Math.round(1023.96 * 1024 ** 2),
    updateBytes: 1_123_787_809,
  });
  addMessages('en', en);
  await locale.set('en');
  try {
    await render(Page, load);
    const figures = () =>
      [...document.querySelectorAll('[data-pane="standard"] dd')].slice(0, 3).map((value) => value.textContent?.trim());
    await expect.poll(figures).toEqual(['293.3\u{A0}MiB', '1\u{A0}GiB', '1.1\u{A0}GiB']);
  } finally {
    await locale.set('dev');
  }
});

test('states a shortfall that the shown requirement and free space add up to', async ({ data, render }) => {
  data.geocoderPresets.freeBytes = Math.round(13.38 * 1024 ** 3);
  data.geocoderPresets.presets[3].updateBytes = Math.round(16.95 * 1024 ** 3);
  addMessages('en', en);
  await locale.set('en');
  try {
    await render(Page, load);
    const pane = page.elementLocator(document.querySelector('[data-pane="max"]')!);
    await expect.element(pane.getByText('17 GiB', { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText('13.3 GiB free on this server')).toBeVisible();
    await expect.element(pane.getByText('The update needs 3.7 GiB more free space.')).toBeInTheDocument();
  } finally {
    await locale.set('dev');
  }
});

test('warns of a shortfall the shown figures make even where the bytes would fit', async ({ data, render }) => {
  data.geocoderPresets.freeBytes = Math.round(16.97 * 1024 ** 3);
  data.geocoderPresets.presets[3].updateBytes = Math.round(16.95 * 1024 ** 3);
  addMessages('en', en);
  await locale.set('en');
  try {
    await render(Page, load);
    const pane = page.elementLocator(document.querySelector('[data-pane="max"]')!);
    await expect.element(page.getByText('16.9 GiB free on this server')).toBeVisible();
    await expect.element(pane.getByText('17 GiB', { exact: true })).toBeInTheDocument();
    await expect.element(pane.getByText('The update needs 0.1 GiB more free space.')).toBeInTheDocument();
  } finally {
    await locale.set('dev');
  }
});

test('keeps bundled Cities selectable when the planner returns a dataset error', async ({ data, render }) => {
  data.geocoderPresets.presets[0].error = 'Missing update files';
  await render(Page, load);
  await expect.element(radio('preset_cities')).toBeEnabled();
  await expect.element(page.getByText('Missing update files').last()).toBeVisible();
});

test('disables a dataset the mirror cannot install and says why', async ({ data, render }) => {
  const refused = 'The mirror has no search index sizes for this selection';
  Object.assign(data.geocoderPresets.presets[1], { diskBytes: null, updateBytes: null, error: refused });
  await render(Page, load);
  await expect.element(radio('preset_standard')).toBeDisabled();
  await expect.element(page.getByText(refused).first()).toBeVisible();
  await expect.element(radio('preset_streets')).toBeEnabled();
});

test('uses the measured hard-drive range in the maximum quality warning', async ({ data, render }) => {
  data.geocoderPresets.presets[3].recommendedMemoryBytes = 1234;
  data.geocoderPresets.presets[3].updateSeconds = { ssd: [657, 657], hdd: [1953, 8425] };
  await render(Page, load);
  await radio('preset_max').click();
  const warning = page
    .elementLocator(document.querySelector('[data-pane="max"]')!)
    .getByText(/admin\.geocoder_ssd_memory/);
  await expect.element(warning).toBeInTheDocument();
  const warningText = warning.element().textContent;
  expect(warningText).toContain('admin.geocoder_ssd_memory');
  expect(warningText).toContain('admin.geocoder_ssd_warning_hour');
});

test('rounds the free memory the maximum quality warning asks for up', async ({ data, render }) => {
  data.geocoderPresets.presets[3].recommendedMemoryBytes = 2_190_000_000;
  addMessages('en', en);
  await locale.set('en');
  try {
    await render(Page, load);
    const pane = page.elementLocator(document.querySelector('[data-pane="max"]')!);
    await expect.element(pane.getByText(/Best on an SSD with 2\.1\u{A0}GiB of free memory\./u)).toBeInTheDocument();
  } finally {
    await locale.set('dev');
  }
});

test('puts the shortfall in its own paragraph of the maximum quality warning', async ({ data, render }) => {
  data.geocoderPresets.freeBytes = 10;
  await render(Page, load);
  await radio('preset_max').click();
  const pane = page.elementLocator(document.querySelector('[data-pane="max"]')!);
  const shortfall = pane.getByText('admin.geocoder_shortfall');
  await expect.element(shortfall).toBeVisible();
  const advice = pane.getByText(/admin\.geocoder_ssd_/).element();
  const box = advice.closest('.bg-warning-100')!;
  expect(advice.contains(shortfall.element())).toBe(false);
  const paragraphGap = shortfall.element().getBoundingClientRect().top - advice.getBoundingClientRect().bottom;
  expect(paragraphGap).toBe(pixels(box, 'padding-top'));
});

test.for([760, 900, 1024, 1280])(
  'keeps each nightly update duration on one line at %i pixels',
  async (width, { data, render }) => {
    const original = [window.innerWidth, window.innerHeight] as const;
    data.geocoderPresets.presets[3].updateSeconds = { ssd: [657, 657], hdd: [1953, 8425] };
    addMessages('en', en);
    await locale.set('en');
    await page.viewport(width, 760);
    try {
      await render(Page, load);
      await radio('Maximum quality').click();
      const value = page.elementLocator(document.querySelector('[data-pane="max"]')!).getByText(/to over/);
      await expect.element(value).toBeVisible();
      const text = [...value.element().childNodes].find(
        (node): node is Text => node instanceof Text && node.data.includes('to over'),
      )!;
      const match = /(\d+\s+min)\s+to over\s+(\d+\s+h\s+\d+\s+min)/.exec(text.data)!;
      const lines = (duration: string, from: number) => {
        const start = text.data.indexOf(duration, from);
        const range = document.createRange();
        range.setStart(text, start);
        range.setEnd(text, start + duration.length);
        return new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size;
      };
      expect(lines(match[1], match.index)).toBe(1);
      expect(lines(match[2], match.index + match[0].length - match[2].length)).toBe(1);
    } finally {
      await locale.set('dev');
      await page.viewport(...original);
    }
  },
);

const boxOf = (element: Element) => {
  let box: Element | null = element;
  while (box && getComputedStyle(box).backgroundColor === 'rgba(0, 0, 0, 0)') {
    box = box.parentElement;
  }
  return box!;
};
const colours = (element: Element) => {
  const { backgroundColor, color, borderTopColor, borderTopWidth, borderTopStyle } = getComputedStyle(element);
  return { backgroundColor, color, borderTopColor, borderTopWidth, borderTopStyle };
};

test.for(['light', 'dark'])(
  'draws the maximum quality warning in the colours of its SSD recommended badge in %s mode',
  async (theme, { data, render }) => {
    data.geocoderPresets.freeBytes = 10;
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      await render(Page, load);
      await radio('preset_max').click();
      const pane = page.elementLocator(document.querySelector('[data-pane="max"]')!);
      const warning = pane.getByText('admin.geocoder_shortfall');
      await expect.element(warning).toBeVisible();
      const badge = page.getByText('admin.geocoder_ssd_recommended', { exact: true });
      expect(colours(boxOf(warning.element()))).toEqual(colours(badge.element()));
    } finally {
      document.documentElement.classList.remove('dark');
    }
  },
);

test('draws the dark detail panel on the design panel colour with its border', async ({ render }) => {
  document.documentElement.classList.add('dark');
  try {
    await render(Page, load);
    const panel = document.querySelector('[aria-live="polite"]')!;
    await expect.element(page.elementLocator(panel)).toBeVisible();
    const { backgroundColor, borderTopWidth, borderTopStyle, borderTopLeftRadius } = getComputedStyle(panel);
    const pixel = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    pixel.fillStyle = backgroundColor;
    pixel.fillRect(0, 0, 1, 1);
    expect([...pixel.getImageData(0, 0, 1, 1).data]).toEqual([23, 23, 23, 255]);
    expect({ borderTopWidth, borderTopStyle, borderTopLeftRadius }).toEqual({
      borderTopWidth: '1px',
      borderTopStyle: 'solid',
      borderTopLeftRadius: '16px',
    });
  } finally {
    document.documentElement.classList.remove('dark');
  }
});

test('uses the server default URL to identify its mirror', async ({ data, api, render }) => {
  const mirrorUrl = 'https://example.test/datasets';
  data.adminConfig.reverseGeocoding.geocoder.mirrorUrl = mirrorUrl + '/other';
  api.on({
    getAdminConfigDefaults: () => ({
      json: {
        ...data.adminConfig,
        reverseGeocoding: {
          ...data.adminConfig.reverseGeocoding,
          geocoder: { ...data.adminConfig.reverseGeocoding.geocoder, mirrorUrl },
        },
      },
    }),
  });
  await render(Page, load);
  await expect.element(page.getByText(/admin\.geocoder_privacy\s/)).toBeVisible();
});

test('names the local mirror folder and links the data attribution', async ({ data, render }) => {
  data.adminConfig.reverseGeocoding.geocoder.mirrorUrl = 'file:///srv/place%20data';
  await render(Page, load);
  addMessages('en', en);
  await locale.set('en');
  try {
    await expect.element(page.getByText('/srv/place data', { exact: true })).toBeVisible();
    expect(document.querySelector('bdi')?.textContent).toBe('/srv/place data');
    await expect
      .element(page.getByRole('link', { name: 'OpenStreetMap contributors' }))
      .toHaveAttribute('href', 'https://www.openstreetmap.org/copyright');
  } finally {
    await locale.set('dev');
  }
});

test('disables unavailable presets and allows a selection with a disk shortfall', async ({ data, render }) => {
  data.geocoderPresets.presets[1].available = false;
  data.geocoderPresets.freeBytes = 10;
  await render(Page, load);
  await expect.element(radio('preset_standard')).toBeDisabled();
  await radio('preset_streets').click();
  await expect
    .element(
      page.elementLocator(document.querySelector('[data-pane="streets"]')!).getByText('admin.geocoder_shortfall'),
    )
    .toBeVisible();
});

test('disables the controls when an axis is locked', async ({ data, render }) => {
  data.adminConfigFields = [
    {
      key: 'reverseGeocoding.geocoder.customize.region',
      sources: [],
      value: 'planet',
      isEditable: false,
      envName: 'REGION',
    },
  ];
  await render(Page, load);
  const nightly = page.getByRole('switch');
  await expect.element(nightly).toBeDisabled();
  // As Immich's other disabled switches look.
  const { cursor, opacity } = getComputedStyle(nightly.element());
  expect({ cursor, opacity }).toEqual({ cursor: 'not-allowed', opacity: '0.38' });
  await expect.element(radio('preset_cities')).toBeDisabled();
  await expect.element(page.getByText('admin.geocoder_choice_locked')).toBeVisible();
});

test('resets the axes from a preset and saves the planner selection for Europe', async ({
  data,
  api,
  render,
  settle,
}) => {
  data.geocoderPresets.presets[2].selection!.mode = 'no-addresses';
  data.geocoderPresets.axes.mode = [
    { value: 'admin', label: 'Admin' },
    { value: 'no-addresses', label: 'Streets' },
  ];
  api.on({
    getGeocoderPresets: ({ params }) => ({
      json: {
        ...data.geocoderPresets,
        presets: data.geocoderPresets.presets.map((card) => ({
          ...card,
          selection: { ...card.selection!, region: params?.region ?? 'planet' },
          downloadBytes: params?.region ? 123 : 456,
        })),
      },
    }),
  });
  await render(Page, load);
  await radio('geocoder_custom').click();
  await page.getByRole('combobox', { name: 'admin.geocoder_start_from' }).selectOptions(GeocoderPreset.Streets);
  await expect.element(page.getByRole('combobox', { name: 'admin.geocoder_level' })).toHaveValue('no-addresses');
  await page.getByRole('combobox', { name: 'admin.geocoder_region' }).selectOptions('europe');
  await expect.element(page.getByText('123 B', { exact: true })).toBeVisible();
  await next().click();
  await settle();
  expect(api.updateAdminConfig).toHaveBeenCalledWith({
    body: expect.objectContaining({
      reverseGeocoding: expect.objectContaining({
        geocoder: expect.objectContaining({
          preset: GeocoderPreset.Streets,
          customize: expect.objectContaining({ region: 'europe', mode: 'no-addresses' }),
        }),
      }),
    }),
  });
  expect(api.updateMyAdminOnboarding).toHaveBeenCalledWith({ body: { stepId: 'geocoder' } });
});

test('recovers a failed custom estimate with the same options and keeps its height across a shortfall', async ({
  data,
  api,
  render,
}) => {
  let online = false;
  api.on({
    getGeocoderPresets: ({ params }) => ({
      json: params?.region
        ? {
            ...data.geocoderPresets,
            catalogDate: online ? data.geocoderPresets.catalogDate : null,
            freeBytes: 1,
            presets: data.geocoderPresets.presets.map((card) => ({ ...card, available: online, updateBytes: 12_345 })),
          }
        : data.geocoderPresets,
    }),
  });
  await render(Page, load);
  await radio('geocoder_custom').click();
  const pane = page.elementLocator(document.querySelector('[data-pane=custom]')!);
  const height = document.querySelector('#onboarding-card')!.clientHeight;
  await page.getByRole('combobox', { name: 'admin.geocoder_region' }).selectOptions('europe');
  await expect.element(pane.getByRole('button', { name: 'retry' })).toBeVisible();
  online = true;
  await pane.getByRole('button', { name: 'retry' }).click();
  await expect.element(pane.getByText('admin.geocoder_shortfall')).toBeVisible();
  expect(document.querySelector('#onboarding-card')!.clientHeight).toBe(height);
});

test('locks the selection while navigation waits for the custom planner', async ({ data, api, render, settle }) => {
  const pending = Promise.withResolvers<void>();
  api.on({
    getGeocoderPresets: async ({ params }) => {
      if (params?.region) {
        await pending.promise;
      }
      return { json: data.geocoderPresets };
    },
  });
  await render(Page, load);
  await radio('geocoder_custom').click();
  await page.getByRole('combobox', { name: 'admin.geocoder_region' }).selectOptions('europe');
  await next().click();
  try {
    await expect.element(page.getByRole('switch')).toBeDisabled();
    await expect.element(radio('preset_cities')).toBeDisabled();
    await expect.element(page.getByRole('combobox', { name: 'admin.geocoder_region' })).toBeDisabled();
  } finally {
    pending.resolve();
  }
  await settle();
  expect(api.updateAdminConfig).toHaveBeenCalledWith({
    body: expect.objectContaining({
      reverseGeocoding: expect.objectContaining({
        geocoder: expect.objectContaining({ updates: GeocoderUpdates.Mirror }),
      }),
    }),
  });
  expect(api.updateMyAdminOnboarding).toHaveBeenCalledWith({ body: { stepId: 'geocoder' } });
});

test('retries a cached unavailable custom plan when saving again', async ({ data, api, render, settle }) => {
  let online = false;
  api.on({
    getGeocoderPresets: ({ params }) => ({
      json:
        params?.region && !online ? { ...data.geocoderPresets, catalogDate: null, presets: [] } : data.geocoderPresets,
    }),
  });
  await render(Page, load);
  await radio('geocoder_custom').click();
  await page.getByRole('combobox', { name: 'admin.geocoder_region' }).selectOptions('europe');
  await expect
    .element(page.elementLocator(document.querySelector('[data-pane=custom]')!).getByRole('button', { name: 'retry' }))
    .toBeVisible();
  await next().click();
  await expect.element(page.getByText('admin.geocoder_save_failed')).toBeVisible();
  online = true;
  await next().click();
  await settle();
  expect(api.updateAdminConfig).toHaveBeenCalled();
  expect(api.updateMyAdminOnboarding).toHaveBeenCalledWith({ body: { stepId: 'geocoder' } });
});

test('shows a pending save and a failed save in the footer', async ({ data, api, render, settle }) => {
  const pending = Promise.withResolvers<void>();
  api.on({
    updateAdminConfig: async () => {
      await pending.promise;
      return { status: 500, json: { message: 'failed', statusCode: 500 } };
    },
  });
  await render(Page, load);
  await radio('preset_streets').click();
  await next().click();
  await expect.element(page.getByText('admin.geocoder_saving')).toBeVisible();
  pending.resolve();
  await settle();
  await expect.element(page.getByText('admin.geocoder_save_failed')).toBeVisible();
  expect(data.seenAdminOnboardingSteps.has('geocoder')).toBe(false);
  expect(api.updateAdminConfig).toHaveBeenCalled();
});

test.for(['updateAdminConfig', 'updateMyAdminOnboarding'] as const)(
  'reports a failed %s beside the buttons only, without a toast',
  async (request, { api, render, settle }) => {
    const danger = vi.spyOn(toastManager, 'danger');
    try {
      api.on({ [request]: () => ({ status: 500, json: { message: 'failed', statusCode: 500 } }) });
      await render(Page, load);
      await radio('preset_streets').click();
      await next().click();
      await settle();
      await expect.element(page.getByText('admin.geocoder_save_failed')).toBeVisible();
      expect(api.updateAdminConfig).toHaveBeenCalled();
      if (request === 'updateMyAdminOnboarding') {
        expect(api.updateMyAdminOnboarding).toHaveBeenCalled();
      }
      expect(danger).not.toHaveBeenCalled();
    } finally {
      danger.mockRestore();
    }
  },
);

const desktop = [1280, 760] as const;
const phone = [390, 844] as const;
const viewports = [
  { size: '1280 × 760', viewport: desktop },
  { size: '390 pixels', viewport: phone },
];
const catalogLater = (api: MockApi, catalog: () => GeocoderPresetsResponseDto = mirrorCatalog) => {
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
const inEnglish = async (viewport: readonly [number, number], run: () => Promise<void>) => {
  const original = [window.innerWidth, window.innerHeight] as const;
  await page.viewport(...viewport);
  addMessages('en', en);
  await locale.set('en');
  try {
    await run();
  } finally {
    await locale.set('dev');
    await page.viewport(...original);
  }
};

test('keeps the card its height at 1280 × 760 when the catalog arrives', async ({ api, render, settle }) => {
  const answer = catalogLater(api);
  await inEnglish(desktop, async () => {
    await render(Page, load);
    await expect.element(radio('Cities')).toBeVisible();
    const card = document.querySelector('#onboarding-card')!;
    const height = card.getBoundingClientRect().height;

    answer.resolve();
    await settle();

    await expect.element(page.getByText(/free on this server/)).toBeVisible();
    expect(card.getBoundingClientRect().height).toBe(height);
  });
});

test.for(viewports)(
  'keeps each dataset row in place when the catalog arrives, at $size',
  async ({ viewport }, { api, render, settle }) => {
    const answer = catalogLater(api);
    await inEnglish(viewport, async () => {
      await render(Page, load);
      await expect.element(radio('Cities')).toBeVisible();
      const before = await takeLayout(...document.querySelectorAll('[role="radiogroup"] label'));

      answer.resolve();
      await settle();

      await expect.element(radio('Places and landmarks')).toHaveAccessibleName(/293\.3\sMiB/);
      expect(await movedSince(before)).toEqual([]);
    });
  },
);

test.for(viewports)(
  'gives the free space its room beside the dataset label from the first paint, at $size',
  async ({ viewport }, { api, render, settle }) => {
    const answer = catalogLater(api);
    await inEnglish(viewport, async () => {
      await render(Page, load);
      await expect.element(radio('Cities')).toBeVisible();
      const line = document.querySelector('[role="radiogroup"]')!.firstElementChild!;
      expect(line.children).toHaveLength(2);
      const before = await takeLayout(line);

      answer.resolve();
      await settle();

      expect(line.querySelector(':scope > :nth-child(2)')!.textContent).toMatch(/497\.2\sGiB free on this server/);
      expect(await movedSince(before)).toEqual([]);
    });
  },
);

test.for([
  { dataset: 'Cities', pane: 'cities', size: '1280 × 760', viewport: desktop },
  { dataset: 'Maximum quality', pane: 'max', size: '1280 × 760', viewport: desktop },
  { dataset: 'Cities', pane: 'cities', size: '390 pixels', viewport: phone },
  { dataset: 'Maximum quality', pane: 'max', size: '390 pixels', viewport: phone },
])(
  "keeps the $dataset pane's figures in place when the catalog arrives, at $size",
  async ({ dataset, pane, viewport }, { api, render, settle }) => {
    const answer = catalogLater(api);
    await inEnglish(viewport, async () => {
      await render(Page, load);
      await radio(dataset).click();
      const figures = document.querySelector(`[data-pane="${CSS.escape(pane)}"] dl`)!;
      const before = await takeLayout(figures);

      answer.resolve();
      await settle();

      expect(figures.textContent).toMatch(/About/);
      expect(await movedSince(before)).toEqual([]);
    });
  },
);

test.for([
  { dataset: 'Cities', pane: 'cities', size: '1280 × 760', viewport: desktop },
  { dataset: 'Maximum quality', pane: 'max', size: '1280 × 760', viewport: desktop },
  { dataset: 'Cities', pane: 'cities', size: '390 pixels', viewport: phone },
  { dataset: 'Maximum quality', pane: 'max', size: '390 pixels', viewport: phone },
])(
  'keeps the whole $dataset pane in place when the catalog arrives, at $size',
  async ({ dataset, pane, viewport }, { api, render, settle }) => {
    const answer = catalogLater(api);
    await inEnglish(viewport, async () => {
      await render(Page, load);
      await radio(dataset).click();
      const shown = document.querySelector(`[data-pane="${CSS.escape(pane)}"]`)!;
      const before = await takeLayout(shown);

      answer.resolve();
      await settle();

      expect(shown.textContent).toMatch(/about (190,000|24\.2 million)/);
      expect(await movedSince(before)).toEqual([]);
    });
  },
);

test.for([
  { saved: GeocoderPreset.Cities, size: '1280 × 760', viewport: desktop },
  { saved: GeocoderPreset.Cities, size: '390 pixels', viewport: phone },
  { saved: GeocoderPreset.Standard, size: '1280 × 760', viewport: desktop },
])(
  'keeps every box of the card in place when the mirror is unreachable, with $saved saved, at $size',
  async ({ saved, viewport }, { data, api, render, settle }) => {
    data.adminConfig.reverseGeocoding.geocoder.preset = saved;
    const answer = catalogLater(api, unreachableMirrorCatalog);
    await inEnglish(viewport, async () => {
      await render(Page, load);
      await expect.element(radio('Cities')).toBeVisible();
      const card = document.querySelector('#onboarding-card')!;
      const before = await takeLayout(card);

      answer.resolve();
      await settle();

      await expect.element(page.getByText("Couldn't reach the dataset mirror").first()).toBeVisible();
      expect(await movedSince(before)).toEqual([]);
    });
  },
);

test.for(viewports)(
  'keeps the nightly sentence its room when the catalog arrives, at $size',
  async ({ viewport }, { api, render, settle }) => {
    const answer = catalogLater(api);
    await inEnglish(viewport, async () => {
      await render(Page, load);
      await expect.element(radio('Cities')).toBeVisible();
      const sentence = document.querySelector(
        `#${CSS.escape(page.getByRole('switch').element().getAttribute('aria-describedby')!)}`,
      )!;
      const before = await takeLayout(sentence.parentElement!);

      answer.resolve();
      await settle();

      expect(sentence.textContent).toMatch(/a night for Cities/);
      expect(await movedSince(before)).toEqual([]);
    });
  },
);

test.for(viewports)(
  'keeps the Custom pane in place while it checks the sizes of a region, at $size',
  async ({ viewport }, { api, render, settle }) => {
    const estimate = Promise.withResolvers<void>();
    onTestFinished(() => estimate.resolve());
    api.on({
      getGeocoderPresets: async ({ params }) => {
        if (!params?.region) {
          return { json: mirrorCatalog() };
        }
        await estimate.promise;
        return { json: { ...mirrorCatalog(), freeBytes: 533_845_000_000 } };
      },
    });
    await inEnglish(viewport, async () => {
      await render(Page, load);
      await settle();
      await radio('Custom').click();
      const pane = document.querySelector('[data-pane="custom"]')!;
      const checking = page.elementLocator(pane).getByText('Checking sizes…');
      await page.getByRole('combobox', { name: 'Region' }).selectOptions('europe');
      await expect.element(checking).toBeVisible();
      const before = await takeLayout(pane);

      estimate.resolve();
      await settle();

      await expect.element(checking).not.toBeVisible();
      expect(await movedSince(before)).toEqual([]);
    });
  },
);

test.for(viewports)(
  'keeps the upgrade step in place when the photo count arrives, at $size',
  async ({ viewport }, { data, api, render, settle }) => {
    await upgrade(data);
    const count = Promise.withResolvers<void>();
    onTestFinished(() => count.resolve());
    api.on({
      getGeocoderPresets: () => ({ json: mirrorCatalog() }),
      getGeocoderLegacyCount: async () => {
        await count.promise;
        return { json: { count: data.legacyPhotoCount } };
      },
    });
    await inEnglish(viewport, async () => {
      await render(Page, load);
      await expect.element(page.getByText(/free on this server/)).toBeVisible();
      const card = document.querySelector('#onboarding-card')!;
      const before = await takeLayout(card);

      count.resolve();
      await settle();

      await expect.element(page.getByText(/7 photos with GPS data/)).toBeVisible();
      expect(await movedSince(before)).toEqual([]);
    });
  },
);

const loadingStates: Record<
  string,
  {
    viewport: readonly [number, number];
    setup?: (data: MockData) => void | Promise<void>;
    catalog?: () => GeocoderPresetsResponseDto;
    whilePending?: () => Promise<void>;
  }
> = {
  'a new install at 1280 × 760': { viewport: desktop },
  'a new install at 390 pixels': { viewport: phone },
  'an upgrade at 1280 × 760': { viewport: desktop, setup: upgrade },
  'an upgrade at 390 pixels': { viewport: phone, setup: upgrade },
  'an unreachable mirror at 1280 × 760': { viewport: desktop, catalog: unreachableMirrorCatalog },
  'an unreachable mirror at 390 pixels': { viewport: phone, catalog: unreachableMirrorCatalog },
  'an upgrade with an unreachable mirror at 390 pixels': {
    viewport: phone,
    setup: upgrade,
    catalog: unreachableMirrorCatalog,
  },
  'Maximum quality picked while the sizes load': {
    viewport: desktop,
    whilePending: () => radio('Maximum quality').click(),
  },
  'Maximum quality picked while the sizes load at 390 pixels': {
    viewport: phone,
    whilePending: () => radio('Maximum quality').click(),
  },
  'Custom picked while the sizes load': { viewport: desktop, whilePending: () => radio('Custom').click() },
};

test.for(Object.keys(loadingStates))(
  'keeps every box on the page in place when the mirror answers, with %s',
  async (state, { data, api, render, settle }) => {
    const { viewport, setup, catalog = mirrorCatalog, whilePending } = loadingStates[state];
    const answer = catalogLater(api, catalog);
    api.on({
      getGeocoderLegacyCount: async () => {
        await answer.promise;
        return { json: { count: data.legacyPhotoCount } };
      },
    });
    await setup?.(data);
    await inEnglish(viewport, async () => {
      await render(Page, load);
      await expect.element(radio('Cities')).toBeVisible();
      await whilePending?.();
      const before = await takeLayout(document.body);

      answer.resolve();
      await settle();

      expect(await movedSince(before)).toEqual([]);
    });
  },
);

test.for(viewports)(
  'keeps every box on the page in place while the free space for updates is sized, at $size',
  async ({ viewport }, { api, render, settle }) => {
    let sized = false;
    const answer = catalogLater(api, () => {
      const catalog = mirrorCatalog();
      if (!sized) {
        Object.assign(catalog.presets[0], { updateBytes: null, updateBytesPending: true });
      }
      return catalog;
    });
    await inEnglish(viewport, async () => {
      await render(Page, load);
      await expect.element(radio('Cities')).toBeVisible();
      const pane = page.elementLocator(document.querySelector('[data-pane="cities"]')!);
      const before = await takeLayout(document.body);

      answer.resolve();
      await settle();
      await expect.element(pane.getByText(/377\.9\sMiB/)).not.toBeInTheDocument();
      const checking = await movedSince(before);
      sized = true;
      await queryClient.refetchQueries({ queryKey: QueryKeys.geocoderPresets() });
      await settle();

      await expect.element(pane.getByText(/377\.9\sMiB/)).toBeVisible();
      expect({ checking, sized: await movedSince(before) }).toEqual({ checking: [], sized: [] });
    });
  },
);

test.for(viewports)(
  'keeps every box on the page in place while Custom checks the sizes of a region, at $size',
  async ({ viewport }, { api, render, settle }) => {
    const estimate = Promise.withResolvers<void>();
    onTestFinished(() => estimate.resolve());
    api.on({
      getGeocoderPresets: async ({ params }) => {
        if (!params?.region) {
          return { json: mirrorCatalog() };
        }
        await estimate.promise;
        return { json: { ...mirrorCatalog(), freeBytes: 533_845_000_000 } };
      },
    });
    await inEnglish(viewport, async () => {
      await render(Page, load);
      await settle();
      await radio('Custom').click();
      const checking = page
        .elementLocator(document.querySelector('[data-pane="custom"]')!)
        .getByText('Checking sizes…');
      await page.getByRole('combobox', { name: 'Region' }).selectOptions('europe');
      await expect.element(checking).toBeVisible();
      const before = await takeLayout(document.body);

      estimate.resolve();
      await settle();

      await expect.element(checking).not.toBeVisible();
      expect(await movedSince(before)).toEqual([]);
    });
  },
);

test.for([
  { dataset: 'Cities', line: 'Toronto, Ontario, Canada', bold: 'Toronto' },
  {
    dataset: 'Places and landmarks',
    line: 'Kensington Market · Toronto, Ontario, Canada',
    bold: 'Kensington Market',
  },
  { dataset: 'Streets', line: 'Kensington Market · Kensington Avenue', bold: 'Kensington Avenue' },
  { dataset: 'Maximum quality', line: 'Kensington Market · 73 Kensington Avenue', bold: '73 Kensington Avenue' },
])('samples $dataset at Kensington Market in Toronto', async ({ dataset, line, bold }, { render, settle }) => {
  await inEnglish(desktop, async () => {
    await render(Page, load);
    await settle();
    const row = radio(dataset).element().closest('label')!;
    await expect.element(radio(dataset)).toHaveAccessibleName(new RegExp(line));
    expect(row.querySelector('strong')?.textContent).toBe(bold);
  });
});
