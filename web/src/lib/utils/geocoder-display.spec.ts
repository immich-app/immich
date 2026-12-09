import en from '#i18n/en.json';
import {
  formatAxisValue,
  formatDatasetDate,
  formatFeatureCount,
  formatUpdateSeconds,
  nightlyUpperBound,
} from '#lib/utils/geocoder-display.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import { addMessages, locale } from 'svelte-i18n';
import { expect, it } from 'vitest';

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
  expect(formatUpdateSeconds(seconds as number[], await getFormatter())).toBe(expected);
});

it('localizes small counts and uses one decimal for millions of features', () => {
  expect(formatFeatureCount(900_000, 'en')).toBe('900,000');
  expect(formatFeatureCount(24_512_345, 'en')).toBe('24.5 million');
});

it('rounds the nightly bound strictly above the measured download', () => {
  expect(nightlyUpperBound(4 * 1024 ** 2, 'en')).toBe('5 MiB');
  expect(nightlyUpperBound(4200, 'en')).toBe('5 KiB');
});

it('labels known axes with optional numeric metadata and preserves new publisher values', async () => {
  addMessages('en', en);
  await locale.set('en');
  const t = await getFormatter();
  expect(formatAxisValue('poiTier', { value: 'major', label: 'Major (~900K POIs)', count: 19 }, t, 'en')).toBe(
    'Major (about 19)',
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
  ['en-GB', '20 Oct 2026'],
  ['en-US', 'Oct 20, 2026'],
])('formats a publication date in the user locale %s', (locale, expected) => {
  expect(formatDatasetDate('2026-10-20', locale)).toBe(expected);
});
