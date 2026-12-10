import en from '#i18n/en.json';
import {
  axisOptions,
  formatAbout,
  formatAxisValue,
  formatDatasetDate,
  formatDownloadBytes,
  formatFreeBytes,
  formatRequiredBytes,
  formatSelectedAxisValue,
  formatShortfall,
  formatUpdateSeconds,
  hasShortfall,
  isOptionOffered,
  nightlyUpperBound,
  offeredSelection,
  onboardingAxisValues,
  poiTierCount,
  widestFigure,
  widestFreeFigure,
  widestUpdateRange,
  widestUpdateTimes,
  withOfferedOptions,
} from '#lib/utils/geocoder-display.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import type { GeocoderAxesDto, GeocoderAxisValueDto, GeocoderConstraintDto } from '@immich/sdk';
import { addMessages, locale } from 'svelte-i18n';
import { expect, it } from 'vitest';

/** A size as the formatters write it, its number and unit joined by a no-break space. */
const nbsp = (text: string) => text.replace(' ', '\u{A0}');

it.each([
  [[15, 15], 'About 15 s'],
  [[29, 29], 'About 30 s'],
  [[47, 47], 'Under 1 min'],
  [[102, 102], 'About 2 min'],
  [[235, 913], '4 min to 15 min'],
  [[1953, 8425], '33 min to over 2 h 20 min'],
  [[3600, 3600], 'About 1 h'],
])('formats the measured update interval %j', async (seconds, expected) => {
  addMessages('en', en);
  await locale.set('en');
  expect(formatUpdateSeconds(seconds as number[], await getFormatter()).replaceAll('\u{A0}', ' ')).toBe(expected);
});

it('reserves room for the longest update times a dataset can take', async () => {
  addMessages('en', en);
  await locale.set('en');
  const t = await getFormatter();
  expect(widestUpdateTimes(t).map((text) => text.replaceAll('\u{A0}', ' '))).toEqual(['About 59 min', 'Under 1 min']);
  expect(widestUpdateRange(t).replaceAll('\u{A0}', ' ')).toBe('59 min to over 2 h 59 min');
});

it('reserves room for the widest figure a size and the free space can read', () => {
  const widestBytes = Math.floor(999.9 * 1024 ** 2);
  expect([widestFigure('en'), widestFreeFigure('en')]).toEqual([nbsp('999.9 MiB'), nbsp('1,023.9 MiB')]);
  expect([formatDownloadBytes(widestBytes, 'en'), formatRequiredBytes(widestBytes, 'en')]).toEqual([
    widestFigure('en'),
    widestFigure('en'),
  ]);
});

it('reads no size with more digits than the reserved figure', () => {
  const digits = (figure: string) => figure.split('\u{A0}', 1)[0].length;
  const steps = 400;
  const largest = 16 * 1024 ** 4;
  const sizes = Array.from({ length: steps }, (_, step) => Math.round(largest ** ((step + 1) / steps)));
  const longest = (format: (bytes: number, locale: string) => string) =>
    Math.max(...sizes.map((bytes) => digits(format(bytes, 'en'))));
  expect(Math.max(longest(formatDownloadBytes), longest(formatRequiredBytes))).toBe(digits(widestFigure('en')));
  expect(longest(formatFreeBytes)).toBeLessThanOrEqual(digits(widestFreeFigure('en')));
});

it('keeps the spaces inside each duration from breaking, and only those', async () => {
  addMessages('en', en);
  await locale.set('en');
  expect(formatUpdateSeconds([1953, 8425], await getFormatter())).toBe('33\u{A0}min to over 2\u{A0}h\u{A0}20\u{A0}min');
});

it.each([
  [{ count: 19 }, '19'],
  [{ count: 93_485 }, '93,000'],
  [{ count: 185_066 }, '190,000'],
  [{ count: 719_111 }, '720,000'],
  [{ count: 999_999 }, '1 million'],
  [{ count: 3_612_345 }, '3.6 million'],
  [{ count: 24_512_345 }, '24.5 million'],
  [{ bytes: 106_394 }, '100 KiB'],
  [{ bytes: 344_247_910 }, '330 MiB'],
  [{ bytes: 2_040_109_466 }, '1.9 GiB'],
])('rounds the about figure %j to two significant digits below a million', (value, expected) => {
  expect(formatAbout(value, 'en')).toBe('bytes' in value ? nbsp(expected) : expected);
});

it.each([
  [999.5 * 1024, '0.98 MiB'],
  [1_048_575, '1 MiB'],
  [1023.7 * 1024 ** 2, '1 GiB'],
  [995 * 1024 ** 2, '0.97 GiB'],
  [994 * 1024 ** 2, '990 MiB'],
])('moves an about size of %d bytes that rounds to four digits to the next unit', (bytes, expected) => {
  expect(formatAbout({ bytes }, 'en')).toBe(nbsp(expected));
});

const mib = 1024 ** 2;
const gib = 1024 ** 3;

it.each([
  [1_123_787_809, '1.1 GiB'],
  [Math.round(1023.96 * mib), '1 GiB'],
  [1001 * mib, '1 GiB'],
  [1_048_575, '1 MiB'],
  [749_835_707, '715.1 MiB'],
  [13_134_718_943, '12.3 GiB'],
  [18_253_500_619, '17 GiB'],
  [404 * mib, '404 MiB'],
  [Math.round(7.74 * gib), '7.8 GiB'],
])('rounds a requirement of %d bytes up to one decimal in the unit it reads in', (bytes, expected) => {
  expect(formatRequiredBytes(bytes, 'en')).toBe(nbsp(expected));
});

it.each([
  [Math.round(999.95 * mib), '999.9 MiB'],
  [1000 * mib, '1,000 MiB'],
  [Math.round(1023.95 * mib), '1,023.9 MiB'],
  [1024 * mib, '1 GiB'],
  [Math.round(16.97 * gib), '16.9 GiB'],
  [1010 * gib, '1,010 GiB'],
  [1024 * gib, '1 TiB'],
])('rounds free space of %d bytes down, moving to the next unit only once it reads 1 there', (bytes, expected) => {
  expect(formatFreeBytes(bytes, 'en')).toBe(nbsp(expected));
});

it.each([
  [950 * mib, mib],
  [950 * gib, gib],
])('never warns about a requirement of %d bytes with more free space than a free space that fits it', (need, unit) => {
  const free = Array.from({ length: 200 }, (_, index) => need + index * unit);
  expect(free.filter((bytes) => hasShortfall(need, bytes))).toEqual([]);
});

it.each([
  [Math.round(16.95 * gib), Math.round(16.97 * gib), true],
  [Math.round(16.95 * gib), Math.round(17.05 * gib), false],
  [Math.round(404.01 * mib), Math.round(403.99 * mib), true],
  [400 * mib, 400 * mib, false],
  [1000 * mib, Math.round(1023.95 * mib), true],
  [950 * mib, 999 * mib, false],
  [950 * mib, 1010 * mib, false],
])('decides a shortfall of %d bytes over %d free bytes on the figures it shows', (need, free, expected) => {
  expect(hasShortfall(need, free)).toBe(expected);
});

it('rounds an about figure in the user locale', () => {
  expect(formatAbout({ count: 719_111 }, 'de')).toBe('720.000');
  expect(formatAbout({ bytes: 106_394 }, 'de')).toBe(nbsp('100 KiB'));
  expect(formatAbout({ bytes: 2_040_109_466 }, 'de')).toBe(nbsp('1,9 GiB'));
});

it.each([
  ['en', 245_123_456, '245 million'],
  ['en', 1_245_008, '1.2 million'],
  ['ja', 1_245_008, '125万'],
  ['ja', 24_512_345, '2450万'],
  ['ja', 3_612_345, '361万'],
  ['zh', 24_512_345, '2450万'],
  ['ko', 24_512_345, '2450만'],
])('rounds an about count of a million or more in %s before grouping it: %d', (locale, count, expected) => {
  expect(formatAbout({ count }, locale)).toBe(expected);
});

it.each([
  [19, '19'],
  [1234, '1.2K'],
  [93_485, '93K'],
  [185_066, '190K'],
  [719_111, '720K'],
  [999_999, '1M'],
  [3_559_796, '3.6M'],
  [24_512_345, '24.5M'],
  [245_123_456, '245M'],
])(
  'shortens an about count of %d to two significant digits below a million and one decimal above',
  (count, expected) => {
    expect(formatAbout({ count }, 'en', { countDisplay: 'short' })).toBe(expected);
  },
);

it.each([
  ['de', ['720.000', '3,6\u{A0}Mio.', '24,5\u{A0}Mio.']],
  ['ja', ['72万', '361万', '2450万']],
  ['ru', ['720\u{A0}тыс.', '3,6\u{A0}млн', '24,5\u{A0}млн']],
  ['he', ['720K\u{200F}', '3.6M\u{200F}', '24.5M\u{200F}']],
])('shortens an about count in the user locale %s', (locale, expected) => {
  const counts = [719_111, 3_612_345, 24_512_345];
  expect(counts.map((count) => formatAbout({ count }, locale, { countDisplay: 'short' }))).toEqual(expected);
});

it.each([
  [404 * mib, 401 * mib, '404 MiB', '401 MiB'],
  [Math.round(7.74 * gib), Math.round(7.7 * gib), '7.8 GiB', '7.7 GiB'],
  [Math.round(7.78 * gib), Math.round(7.76 * gib), '7.8 GiB', '7.7 GiB'],
  [Math.round(403.9 * mib), 1, '403.9 MiB', '1 B'],
])('shows a requirement of %d bytes above %d bytes of free space', (need, free, needText, freeText) => {
  expect(formatRequiredBytes(need, 'en')).toBe(nbsp(needText));
  expect(formatFreeBytes(free, 'en')).toBe(nbsp(freeText));
});

it.each([
  [Math.round(16.95 * gib), Math.round(13.38 * gib), '17 GiB', '13.3 GiB', '3.7 GiB'],
  [18_253_500_619, Math.round(1.36 * gib), '17 GiB', '1.3 GiB', '15.7 GiB'],
  [1_123_787_809, Math.round(900.55 * mib), '1.1 GiB', '900.5 MiB', '225.9 MiB'],
  [18_253_500_619, 500 * mib, '17 GiB', '500 MiB', '16.6 GiB'],
  [Math.round(404.01 * mib), Math.round(403.99 * mib), '404.1 MiB', '403.9 MiB', '0.2 MiB'],
  [Math.round(16.95 * gib), Math.round(16.97 * gib), '17 GiB', '16.9 GiB', '0.1 GiB'],
])(
  'says a requirement of %d bytes needs the shown figures apart beyond %d free bytes, never less than the true gap',
  (need, free, needText, freeText, shortfallText) => {
    expect(formatRequiredBytes(need, 'en')).toBe(nbsp(needText));
    expect(formatFreeBytes(free, 'en')).toBe(nbsp(freeText));
    expect(formatShortfall(need, free, 'en')).toBe(nbsp(shortfallText));
    const [value, unit] = shortfallText.split(' ', 2);
    expect(Number(value) * 1024 ** ['B', 'KiB', 'MiB', 'GiB'].indexOf(unit)).toBeGreaterThanOrEqual(need - free);
  },
);

it('rounds the nightly bound strictly above the measured download', () => {
  expect(nightlyUpperBound(4 * 1024 ** 2, 'en')).toBe(nbsp('5 MiB'));
  expect(nightlyUpperBound(4200, 'en')).toBe(nbsp('5 KiB'));
});

const mebibyte = 1024 ** 2;

it.each([
  [82_173_073, '78.4 MiB'],
  [999.94 * mebibyte, '999.9 MiB'],
  [999.96 * mebibyte, '1 GiB'],
  [1000 * mebibyte, '1 GiB'],
  [1023 * mebibyte, '1 GiB'],
  [1.26 * 1024 * mebibyte, '1.3 GiB'],
])('reads a download of %d bytes in the unit a requirement takes: %s', (bytes, expected) => {
  expect(formatDownloadBytes(bytes, 'en')).toBe(nbsp(expected));
});

it.each([
  [999.5 * mebibyte, '1 GiB'],
  [1000.5 * mebibyte, '1 GiB'],
  [998.5 * mebibyte, '999 MiB'],
])('reads the nightly bound above %d bytes in the unit a requirement takes: %s', (bytes, expected) => {
  expect(nightlyUpperBound(bytes, 'en')).toBe(nbsp(expected));
});

it('labels known axes with optional numeric metadata and preserves new publisher values', async () => {
  addMessages('en', en);
  await locale.set('en');
  const t = await getFormatter();
  expect(formatAxisValue('poiTier', { value: 'major', label: 'Major (~900K POIs)', count: 719_111 }, t, 'en')).toBe(
    'Major (about 720K)',
  );
  expect(formatAxisValue('poiTier', { value: 'major', label: 'Major (~900K POIs)' }, t, 'en')).toBe('Major');
  expect(formatAxisValue('water', { value: 'none', label: 'None', count: 0 }, t, 'en')).toBe('None');
  expect(formatAxisValue('quality', { value: 'simplified', label: '', precisionMeters: 37.5 }, t, 'en')).toBe(
    'Simplified (about 37 m)',
  );
  expect(formatAxisValue('region', { value: 'fixture', label: 'Local region' }, t, 'en')).toBe('Local region');
});

it('counts the features of the picked region and leaves out a count the region lacks', async () => {
  addMessages('en', en);
  await locale.set('en');
  const t = await getFormatter();
  const major = { value: 'major', label: 'Major', count: 19, countByRegion: { planet: 19, europe: 7 } };
  expect(formatAxisValue('poiTier', major, t, 'en', 'europe')).toBe('Major (about 7)');
  expect(formatAxisValue('poiTier', major, t, 'en', 'planet')).toBe('Major (about 19)');
  expect(formatAxisValue('poiTier', major, t, 'en', 'asia')).toBe('Major');
  expect(formatAxisValue('water', { value: 'major', label: 'Major', count: 30 }, t, 'en', 'europe')).toBe(
    'Seas, oceans and large lakes',
  );
});

it.each([
  ['landmarks', undefined, 185_066],
  ['landmarks', 'planet', 185_066],
  ['landmarks', 'europe', 102_115],
  ['landmarks', 'asia', undefined],
  ['all', undefined, 24_235_024],
  ['notable', undefined, undefined],
] as const)('reads the catalog count of the %s points of interest in region %s', (tier, region, expected) => {
  const axes = {
    region: [],
    mode: [],
    quality: [],
    water: [],
    names: [],
    poiTier: [
      { value: 'landmarks', label: 'Landmarks', count: 185_066, countByRegion: { europe: 102_115 } },
      { value: 'all', label: 'All', count: 24_235_024 },
    ],
  };
  expect(poiTierCount({ axes }, tier, region)).toBe(expected);
  expect(poiTierCount(undefined, tier, region)).toBeUndefined();
});

const asOptions = (values: string[]) => values.map((value) => ({ value, label: value }));

it.each([
  ['mode', ['full', 'no-addresses', 'admin', 'admin-minimal'], ['admin-minimal', 'admin', 'no-addresses', 'full']],
  ['poiTier', ['all', 'notable', 'major', 'landmarks', 'none'], ['none', 'landmarks', 'major', 'notable', 'all']],
  ['water', ['all-exact', 'all', 'major', 'none'], ['none', 'major', 'all', 'all-exact']],
  ['quality', ['exact', 'simplified'], ['simplified', 'exact']],
  ['names', ['all', 'en'], ['en', 'all']],
  ['mode', ['later', 'full', 'admin'], ['admin', 'full', 'later']],
] as const)('lists the %s options from the least to the most detail: %j', async (axis, values, expected) => {
  addMessages('en', en);
  await locale.set('en');
  const options = axisOptions(axis, asOptions([...values]), { t: await getFormatter(), locale: 'en', language: 'en' });
  expect(options.map(({ value }) => value)).toEqual(expected);
});

const regions = ['planet', 'europe', 'asia', 'north-america', 'south-america', 'africa', 'oceania', 'central-america'];

it('lists the whole world first and then the regions by their displayed names', async () => {
  addMessages('en', en);
  await locale.set('en');
  const options = axisOptions('region', asOptions([...regions, 'antarctica']), {
    t: await getFormatter(),
    locale: 'en',
    language: 'en',
  });
  expect(options.map(({ text }) => text)).toEqual([
    'Whole world',
    'Africa',
    'Antarctica',
    'Asia',
    'Central America',
    'Europe',
    'North America',
    'Oceania',
    'South America',
  ]);
});

const translator = (names: Record<string, string>) =>
  ((key: string) => names[key] ?? key) as unknown as Parameters<typeof axisOptions>[2]['t'];

it('sorts the regions by their translated names in the interface language', () => {
  const t = translator({
    'admin.geocoder_world': 'Ganze Welt',
    'admin.geocoder_europe': 'Europa',
    'admin.geocoder_africa': 'Afrika',
    'admin.geocoder_asia': 'Asien',
    'admin.geocoder_central_america': 'Mittelamerika',
    'admin.geocoder_north_america': 'Nordamerika',
    'admin.geocoder_oceania': 'Ozeanien',
    'admin.geocoder_south_america': 'Südamerika',
  });
  expect(
    axisOptions('region', asOptions(regions), { t, locale: 'en', language: 'de' }).map(({ value }) => value),
  ).toEqual(['planet', 'africa', 'asia', 'europe', 'central-america', 'north-america', 'oceania', 'south-america']);
});

it.each<{ language: string; locale: string; names: Record<string, string>; expected: string[] }>([
  {
    language: 'es',
    locale: 'en',
    names: {
      'admin.geocoder_world': 'Todo el mundo',
      'admin.geocoder_africa': 'África',
      'admin.geocoder_asia': 'Asia',
      'admin.geocoder_europe': 'Europa',
      'admin.geocoder_north_america': 'América del Norte',
      'admin.geocoder_oceania': 'Oceanía',
    },
    expected: ['planet', 'africa', 'north-america', 'asia', 'europe', 'oceania'],
  },
  {
    language: 'sv',
    locale: 'de',
    names: {
      'admin.geocoder_world': 'Hela världen',
      'admin.geocoder_europe': 'Europa',
      'admin.geocoder_oceania': 'Oceanien',
      'admin.geocoder_south_america': 'Sydamerika',
    },
    expected: ['planet', 'europe', 'oceania', 'south-america', 'east-asia'],
  },
])(
  'collates the regions in the interface language $language rather than by code unit or the $locale number format',
  ({ language, locale, names, expected }) => {
    const options = [
      ...asOptions(expected.filter((value) => value !== 'east-asia')),
      ...(expected.includes('east-asia') ? [{ value: 'east-asia', label: 'Östasien' }] : []),
    ].toReversed();
    const listed = axisOptions('region', options, { t: translator(names), locale, language });
    expect(listed.map(({ value }) => value)).toEqual(expected);
  },
);

it('lists bodies of water without counts in onboarding and keeps the counts of points of interest', async () => {
  addMessages('en', en);
  await locale.set('en');
  const t = await getFormatter();
  const water = [{ value: 'major', label: 'Major', count: 98_000, countByRegion: { europe: 30 } }];
  const points = [{ value: 'major', label: 'Major', count: 900_000 }];
  const texts = (axis: 'water' | 'poiTier', options: GeocoderAxisValueDto[], region?: string) =>
    axisOptions(axis, onboardingAxisValues(axis, options), { t, locale: 'en', region }).map(({ text }) => text);
  expect(texts('water', water)).toEqual(['Seas, oceans and large lakes']);
  expect(texts('water', water, 'europe')).toEqual(['Seas, oceans and large lakes']);
  expect(texts('poiTier', points)).toEqual(['Major (about 900K)']);
});

it('names two selected options short in onboarding and in full in its lists and in Settings', async () => {
  addMessages('en', en);
  await locale.set('en');
  const t = await getFormatter();
  const options: Pick<GeocoderAxesDto, 'mode' | 'water'> = {
    mode: [
      { value: 'admin', label: 'admin' },
      { value: 'full', label: 'full' },
    ],
    water: [
      { value: 'none', label: 'None' },
      { value: 'major', label: 'Major', count: 98_000 },
    ],
  };
  const selected = (axis: 'mode' | 'water', values: GeocoderAxisValueDto[]) =>
    values.map((option) => formatSelectedAxisValue(axis, option, t, 'en'));
  const listed = (axis: 'mode' | 'water', values: GeocoderAxisValueDto[]) =>
    axisOptions(axis, values, { t, locale: 'en' }).map(({ text }) => text);
  expect(selected('mode', onboardingAxisValues('mode', options.mode))).toEqual([
    'Suburbs and postcodes',
    'House numbers',
  ]);
  expect(selected('water', onboardingAxisValues('water', options.water))).toEqual(['None', 'Seas and large lakes']);
  expect(listed('mode', onboardingAxisValues('mode', options.mode))).toEqual([
    'Suburbs and postcodes',
    'Streets and house numbers',
  ]);
  expect(listed('water', onboardingAxisValues('water', options.water))).toEqual([
    'None',
    'Seas, oceans and large lakes',
  ]);
  expect(selected('mode', options.mode)).toEqual(['Suburbs and postcodes', 'Streets and house numbers']);
  expect(selected('water', options.water)).toEqual(['None', 'Seas, oceans and large lakes (about 98K)']);
});

it('words the count of an option short and leaves the count of a sentence in full', async () => {
  addMessages('en', en);
  await locale.set('en');
  const t = await getFormatter();
  const options = [
    { value: 'notable', label: 'Notable', count: 3_559_796 },
    { value: 'all', label: 'All', count: 24_512_345 },
  ];
  expect(axisOptions('poiTier', options, { t, locale: 'en' }).map(({ text }) => text)).toEqual([
    'Notable (about 3.6M)',
    'All (about 24.5M)',
  ]);
  expect(formatAxisValue('water', { value: 'major', label: 'Major', count: 93_485 }, t, 'en')).toBe(
    'Seas, oceans and large lakes (about 93K)',
  );
  expect(formatAbout({ count: 24_512_345 }, 'en')).toBe('24.5 million');
  expect(formatAbout({ count: 719_111 }, 'en')).toBe('720,000');
});

it('leaves the count off all waters with exact shores, which counts the same features as all', async () => {
  addMessages('en', en);
  await locale.set('en');
  const t = await getFormatter();
  const exact = {
    value: 'all-exact',
    label: 'All, exact shores',
    count: 1_245_008,
    countByRegion: { europe: 555_311 },
  };
  expect(formatAxisValue('water', exact, t, 'en')).toBe('All, with exact shores');
  expect(formatAxisValue('water', exact, t, 'en', 'europe')).toBe('All, with exact shores');
});

it.each([
  ['poiTier', 'major', 'Major (None)'],
  ['poiTier', 'landmarks', 'Landmarks (None)'],
  ['water', 'all', 'All (None)'],
])('says none for a %s %s count of zero in the picked region', async (axis, value, expected) => {
  addMessages('en', en);
  await locale.set('en');
  const t = await getFormatter();
  const option = { value, label: value, count: 19, countByRegion: { planet: 19, antarctica: 0 } };
  expect(formatAxisValue(axis as 'poiTier' | 'water', option, t, 'en', 'antarctica')).toBe(expected);
});

it.each([
  ['en-GB', '20 Oct 2026'],
  ['en-US', 'Oct 20, 2026'],
])('formats a publication date in the user locale %s', (locale, expected) => {
  expect(formatDatasetDate('2026-10-20', locale)).toBe(expected);
});

// The rules of the mirror's catalog that concern the options Immich offers.
const catalogRules: GeocoderConstraintDto[] = [
  { when: { mode: 'admin-minimal' }, requires: { quality: 'simplified' } },
  { when: { mode: 'admin-minimal' }, requires: { poiTier: 'landmarks' } },
  { when: { poiTier: 'landmarks' }, requires: { mode: 'admin-minimal' } },
  { when: { water: 'all-exact' }, requires: { quality: 'exact' } },
];
const values = (...list: string[]) => list.map((value) => ({ value, label: value }));
const catalogAxes: GeocoderAxesDto = {
  region: values('planet', 'europe'),
  mode: values('full', 'no-addresses', 'admin', 'admin-minimal'),
  quality: values('exact', 'simplified'),
  poiTier: values('none', 'landmarks', 'major', 'notable', 'all'),
  water: values('none', 'major', 'all', 'all-exact'),
  names: values('en', 'all'),
};
const cities = {
  region: 'planet',
  mode: 'admin-minimal',
  quality: 'simplified',
  poiTier: 'landmarks',
  water: 'none',
  names: 'en',
};
const standard = { ...cities, mode: 'admin', poiTier: 'major', names: 'all' };
const offered = (axis: keyof GeocoderAxesDto, selection: typeof cities) =>
  catalogAxes[axis].map(({ value }) => value).filter((value) => isOptionOffered(axis, value, selection, catalogRules));

it.each([
  { selection: standard, axis: 'poiTier', expected: ['none', 'major', 'notable', 'all'] },
  { selection: cities, axis: 'poiTier', expected: ['landmarks'] },
  { selection: cities, axis: 'quality', expected: ['simplified'] },
  { selection: standard, axis: 'quality', expected: ['exact', 'simplified'] },
  { selection: cities, axis: 'mode', expected: ['full', 'no-addresses', 'admin', 'admin-minimal'] },
  { selection: standard, axis: 'water', expected: ['none', 'major', 'all'] },
  { selection: { ...standard, quality: 'exact' }, axis: 'water', expected: ['none', 'major', 'all', 'all-exact'] },
] as const)(
  'offers $expected for $axis with $selection.mode and $selection.quality',
  ({ selection, axis, expected }) => {
    expect(offered(axis, selection)).toEqual(expected);
  },
);

it.each([
  { change: { mode: 'admin' }, from: cities, expected: { ...cities, mode: 'admin', poiTier: 'major' } },
  { change: { mode: 'full' }, from: cities, expected: { ...cities, mode: 'full', poiTier: 'major' } },
  {
    change: { mode: 'admin-minimal' },
    from: { ...standard, quality: 'exact' },
    expected: { ...standard, mode: 'admin-minimal', quality: 'simplified', poiTier: 'landmarks' },
  },
  {
    change: { quality: 'simplified' },
    from: { ...standard, quality: 'exact', water: 'all-exact' },
    expected: { ...standard, quality: 'simplified', water: 'all' },
  },
  { change: { poiTier: 'all' }, from: standard, expected: { ...standard, poiTier: 'all' } },
])('moves what $change rules out to the nearest option offered', ({ change, from, expected }) => {
  expect(withOfferedOptions({ ...from, ...change }, catalogRules, catalogAxes)).toEqual(expected);
});

it.each([
  { locked: 'quality', selection: { ...standard, quality: 'exact' }, expected: ['full', 'no-addresses', 'admin'] },
  { locked: 'poiTier', selection: standard, expected: ['full', 'no-addresses', 'admin'] },
  { locked: 'poiTier', selection: cities, expected: ['admin-minimal'] },
] as const)(
  'offers $expected for mode with $locked locked at $selection.quality',
  ({ locked, selection, expected }) => {
    const modes = catalogAxes.mode.map(({ value }) => value);
    expect(
      modes.filter((value) => isOptionOffered('mode', value, selection, catalogRules, (axis) => axis === locked)),
    ).toEqual(expected);
  },
);

it.each([
  {
    keep: 'poiTier',
    selection: { ...cities, mode: 'admin' },
    expected: cities,
  },
  {
    keep: 'quality',
    selection: { ...cities, quality: 'exact' },
    expected: { ...cities, mode: 'admin', quality: 'exact', poiTier: 'major' },
  },
] as const)(
  'leaves the $keep the caller keeps where it is and moves what it rules out',
  ({ keep, selection, expected }) => {
    expect(withOfferedOptions(selection, catalogRules, catalogAxes, (axis) => axis === keep)).toEqual(expected);
  },
);

it.each([
  {
    way: 'a locked field, as Start from builds it',
    selection: { ...cities, quality: 'exact' },
    options: { locked: (axis: string) => axis === 'quality' },
    expected: { ...cities, mode: 'admin', quality: 'exact', poiTier: 'major' },
  },
  {
    way: 'a locked field beside the option just picked',
    selection: { ...standard, quality: 'exact', mode: 'full' },
    options: { locked: (axis: string) => axis === 'quality', picked: 'mode' as const },
    expected: { ...standard, quality: 'exact', mode: 'full' },
  },
  {
    way: 'the option just picked',
    selection: { ...cities, mode: 'admin' },
    options: { picked: 'mode' as const },
    expected: { ...cities, mode: 'admin', poiTier: 'major' },
  },
])('keeps $way and moves what the catalog rules out with it', ({ selection, options, expected }) => {
  expect(offeredSelection(selection, { axes: catalogAxes, constraints: catalogRules }, options)).toEqual(expected);
});

it('leaves a selection as it is without a catalog', () => {
  const selection = { ...cities, quality: 'exact' };
  expect(offeredSelection(selection, undefined, { locked: () => true })).toEqual(selection);
});
