import en from '#i18n/en.json';
import {
  formatAbout,
  formatAxisValue,
  formatDatasetDate,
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
  expect(formatAbout(value, 'en')).toBe(expected);
});

it('rounds an about figure in the user locale', () => {
  expect(formatAbout({ count: 719_111 }, 'de')).toBe('720.000');
  expect(formatAbout({ bytes: 106_394 }, 'de')).toBe('100 KiB');
  expect(formatAbout({ bytes: 2_040_109_466 }, 'de')).toBe('1,9 GiB');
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

it('rounds the nightly bound strictly above the measured download', () => {
  expect(nightlyUpperBound(4 * 1024 ** 2, 'en')).toBe('5 MiB');
  expect(nightlyUpperBound(4200, 'en')).toBe('5 KiB');
});

it('labels known axes with optional numeric metadata and preserves new publisher values', async () => {
  addMessages('en', en);
  await locale.set('en');
  const t = await getFormatter();
  expect(formatAxisValue('poiTier', { value: 'major', label: 'Major (~900K POIs)', count: 719_111 }, t, 'en')).toBe(
    'Major (about 720,000)',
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
