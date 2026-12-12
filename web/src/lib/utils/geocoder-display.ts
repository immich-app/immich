import { dateFormats } from '#lib/constants.ts';
import { ByteUnit, convertFromBytes, convertToBytes, getBytesWithUnit } from '#lib/utils/byte-units.ts';
import type { getFormatter } from '#lib/utils/i18n.ts';
import {
  GeocoderPreset,
  type GeocoderAxesDto,
  type GeocoderAxisValueDto,
  type GeocoderConstraintDto,
  type GeocoderPresetsResponseDto,
  type GeocoderSelectionDto,
} from '@immich/sdk';
import type { Translations } from 'svelte-i18n';

type Translate = Awaited<ReturnType<typeof getFormatter>>;
export const formatDatasetDate = (date: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { ...dateFormats.settings, timeZone: 'UTC' }).format(new Date(date));

export type DatasetChoice = GeocoderPreset | 'custom';
export const datasetChoices = [...Object.values(GeocoderPreset), 'custom'] as const;
export const datasetNames: Record<DatasetChoice, Translations> = {
  cities: 'admin.geocoder_preset_cities',
  standard: 'admin.geocoder_preset_standard',
  streets: 'admin.geocoder_preset_streets',
  max: 'admin.geocoder_preset_max',
  custom: 'admin.geocoder_custom',
};
export const exampleKeys: Record<GeocoderPreset, Translations> = {
  cities: 'admin.geocoder_example_cities',
  standard: 'admin.geocoder_example_standard',
  streets: 'admin.geocoder_example_streets',
  max: 'admin.geocoder_example_max',
};
export const exampleModes: Record<string, GeocoderPreset> = {
  'admin-minimal': GeocoderPreset.Cities,
  admin: GeocoderPreset.Standard,
  'no-addresses': GeocoderPreset.Streets,
  full: GeocoderPreset.Max,
};
export const fields = [
  ['region', 'admin.geocoder_region'],
  ['mode', 'admin.geocoder_level'],
  ['poiTier', 'admin.geocoder_points_of_interest'],
  ['water', 'admin.geocoder_water'],
  ['quality', 'admin.geocoder_precision'],
  ['names', 'admin.geocoder_search_names'],
] as const;
// Each axis but region lists its known values in display order, from the least to the most detail.
const axisLabels: Record<keyof GeocoderAxesDto, Record<string, Translations>> = {
  region: {
    planet: 'admin.geocoder_world',
    europe: 'admin.geocoder_europe',
    africa: 'admin.geocoder_africa',
    antarctica: 'admin.geocoder_antarctica',
    asia: 'admin.geocoder_asia',
    'central-america': 'admin.geocoder_central_america',
    'north-america': 'admin.geocoder_north_america',
    oceania: 'admin.geocoder_oceania',
    'south-america': 'admin.geocoder_south_america',
  },
  mode: {
    'admin-minimal': 'admin.geocoder_cities_and_towns',
    admin: 'admin.geocoder_suburbs',
    'no-addresses': 'admin.geocoder_preset_streets',
    full: 'admin.geocoder_house_numbers',
  },
  poiTier: {
    none: 'none',
    landmarks: 'admin.geocoder_landmarks',
    major: 'admin.geocoder_major',
    notable: 'admin.geocoder_notable',
    all: 'all',
  },
  water: { none: 'none', major: 'admin.geocoder_large_lakes', all: 'all', 'all-exact': 'admin.geocoder_exact_shores' },
  quality: { simplified: 'admin.geocoder_simplified', exact: 'admin.geocoder_exact' },
  names: { en: 'admin.geocoder_local_names', all: 'admin.geocoder_all_languages' },
};

const countedAxes = new Set<keyof GeocoderAxesDto>(['poiTier', 'water']);
// The onboarding step names bodies of water as its design does, without the counts Settings gives them.
const uncountedInOnboarding = new Set<keyof GeocoderAxesDto>(['water']);
const shortInOnboarding: Partial<Record<keyof GeocoderAxesDto, Record<string, Translations>>> = {
  mode: { full: 'house_numbers' },
  water: { major: 'seas_and_large_lakes' },
};
// "None" has nothing to count, and exact shores hold the same features as All.
const uncounted = new Set(['none', 'all-exact']);
const aboutDigits = 2;
const compactAboutDigits = 3;
const tenthsPerUnit = 10;
const million = 1_000_000;

const unitStep = 1024;
// A requirement or an about size that rounds to four digits ("1,000 KiB") reads in the next unit up instead ("1 MiB").
const nextUnitAt = 1000;
// Rounded down, free space can only move up once it reads 1 there: at 1,000 MiB it would read 0.9 GiB, below 999 MiB.
const freeNextUnitAt = unitStep;

// A size keeps its number and unit on one line, in a sentence as in a list of sizes.
const withUnit = (number: string, unit: ByteUnit) => `${number}\u{A0}${unit}`;

const formatInUnit = (
  bytes: number,
  locale: string,
  options: Intl.NumberFormatOptions,
  [, unit] = getBytesWithUnit(bytes),
) => withUnit(new Intl.NumberFormat(locale, options).format(convertFromBytes(bytes, unit)), unit);

/** Picks the unit after rounding to two significant digits. */
const formatAboutBytes = (bytes: number, locale: string) => {
  const options = { maximumSignificantDigits: aboutDigits };
  const [, unit] = getBytesWithUnit(bytes);
  const rounded = Number(
    new Intl.NumberFormat('en-US', { ...options, useGrouping: false }).format(convertFromBytes(bytes, unit)),
  );
  return formatInUnit(
    bytes,
    locale,
    options,
    rounded >= nextUnitAt ? getBytesWithUnit(convertToBytes(unitStep, unit)) : undefined,
  );
};

// A sentence spells a count out ("720,000", "24.5 million"); an option label keeps it short ("720K", "24.5M") so the
// select it fills shows it whole.
type AboutFormat = { countDisplay?: 'long' | 'short' };

export function formatAbout(
  value: { count: number } | { bytes: number },
  locale: string,
  { countDisplay = 'long' }: AboutFormat = {},
) {
  if ('bytes' in value) {
    return formatAboutBytes(value.bytes, locale);
  }
  const rounded = Number(value.count.toPrecision(aboutDigits));
  if (countDisplay === 'long' && rounded < million) {
    return new Intl.NumberFormat(locale).format(rounded);
  }
  // One decimal keeps "about 24.5 million"; the digit cap stops locales that group by 10,000 showing the thousands.
  return new Intl.NumberFormat(locale, {
    notation: 'compact',
    compactDisplay: countDisplay,
    maximumFractionDigits: 1,
    maximumSignificantDigits: compactAboutDigits,
    roundingPriority: 'lessPrecision',
  }).format(value.count >= million ? value.count : rounded);
}

/** A size in whole tenths of its unit, so the shown figures add and subtract exactly. */
type ShownSize = { tenths: number; unit: ByteUnit };

const tenthsIn = (bytes: number, unit: ByteUnit) => (bytes * tenthsPerUnit) / convertToBytes(1, unit);

/** How a figure rounds its tenths, and the count of its unit at which it reads in the next unit up instead. */
type UnitRule = { round: (tenths: number) => number; moveAt: number };

/** Rounds up, so a requirement never reads as fitting in the free space it exceeds. */
const requirement: UnitRule = { round: Math.ceil, moveAt: nextUnitAt };

/** Rounds down, so free space never reads as more room than the server has, nor as less than a smaller free space. */
const freeSpace: UnitRule = { round: Math.floor, moveAt: freeNextUnitAt };

/** Rounds to the nearest tenth, with the unit step of a requirement, so a download reads in the unit of its disk use. */
const download: UnitRule = { round: Math.round, moveAt: nextUnitAt };

/** The next whole unit above, so a size reads as under it. */
const upperBound: UnitRule = {
  round: (tenths) => (Math.floor(tenths / tenthsPerUnit) + 1) * tenthsPerUnit,
  moveAt: nextUnitAt,
};

const inReadableUnit = ({ tenths, unit }: ShownSize, rule: UnitRule): ShownSize =>
  tenths >= rule.moveAt * tenthsPerUnit
    ? inReadableUnit(
        { tenths: rule.round(tenths / unitStep), unit: getBytesWithUnit(convertToBytes(unitStep, unit))[1] },
        rule,
      )
    : { tenths, unit };

const shownSize = (bytes: number, rule: UnitRule) => {
  const [, unit] = getBytesWithUnit(bytes);
  return inReadableUnit({ tenths: rule.round(tenthsIn(bytes, unit)), unit }, rule);
};

const requiredSize = (bytes: number) => shownSize(bytes, requirement);

const freeSize = (bytes: number) => shownSize(bytes, freeSpace);

const formatSize = ({ tenths, unit }: ShownSize, locale: string) =>
  withUnit(new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(tenths / tenthsPerUnit), unit);

export const formatRequiredBytes = (bytes: number, locale: string) => formatSize(requiredSize(bytes), locale);

export const formatFreeBytes = (bytes: number, locale: string) => formatSize(freeSize(bytes), locale);

export const formatDownloadBytes = (bytes: number, locale: string) => formatSize(shownSize(bytes, download), locale);

const widestUnit = ByteUnit.MiB;

export const widestFigure = (locale: string) =>
  formatSize({ tenths: nextUnitAt * tenthsPerUnit - 1, unit: widestUnit }, locale);

export const widestFreeFigure = (locale: string) =>
  formatSize({ tenths: freeNextUnitAt * tenthsPerUnit - 1, unit: widestUnit }, locale);

/** The shown requirement less the shown free space, in tenths of the smaller of their two units. */
const shownGap = (requiredBytes: number, freeBytes: number): ShownSize => {
  const need = requiredSize(requiredBytes);
  const have = freeSize(freeBytes);
  const unit = convertToBytes(1, need.unit) < convertToBytes(1, have.unit) ? need.unit : have.unit;
  const tenths = (size: ShownSize) => (size.tenths * convertToBytes(1, size.unit)) / convertToBytes(1, unit);
  return { tenths: tenths(need) - tenths(have), unit };
};

/** Whether the shown requirement is above the shown free space, so every gap the figures show warns. */
export const hasShortfall = (requiredBytes: number, freeBytes: number) => shownGap(requiredBytes, freeBytes).tenths > 0;

/** The gap between the shown requirement and the shown free space, which is never below the true gap. */
export const formatShortfall = (requiredBytes: number, freeBytes: number, locale: string) =>
  formatSize(inReadableUnit(shownGap(requiredBytes, freeBytes), requirement), locale);

const regionCount = ({ count, countByRegion }: GeocoderAxisValueDto, region = 'planet') =>
  region === 'planet' ? count : countByRegion?.[region];

export const poiTierCount = (
  catalog: Pick<GeocoderPresetsResponseDto, 'axes'> | undefined,
  tier: string,
  region?: string,
) => {
  const option = catalog?.axes.poiTier.find(({ value }) => value === tier);
  return option && regionCount(option, region);
};

export type AxisValue = GeocoderAxisValueDto & { shortKey?: Translations };

export function formatAxisValue(
  axis: keyof GeocoderAxesDto,
  option: GeocoderAxisValueDto,
  t: Translate,
  locale: string,
  region?: string,
  key: Translations | undefined = axisLabels[axis][option.value],
) {
  const label = key ? t(key) : option.label;
  if (axis === 'quality' && option.precisionMeters) {
    return t('admin.geocoder_precision_label', {
      values: { label, meters: Math.floor(option.precisionMeters).toLocaleString(locale) },
    });
  }
  const count = regionCount(option, region);
  if (!countedAxes.has(axis) || uncounted.has(option.value) || typeof count !== 'number') {
    return label;
  }
  return count === 0
    ? t('admin.geocoder_tier_none', { values: { label, none: t('none') } })
    : t('admin.geocoder_tier_count', {
        values: { label, count: formatAbout({ count }, locale, { countDisplay: 'short' }) },
      });
}

export const formatSelectedAxisValue = (
  axis: keyof GeocoderAxesDto,
  option: AxisValue,
  t: Translate,
  locale: string,
  region?: string,
) => formatAxisValue(axis, option, t, locale, region, option.shortKey);

/** An option's place from the least to the most detail, with values the UI doesn't know last. */
const detailRank = (axis: keyof GeocoderAxesDto) => {
  const known = Object.keys(axisLabels[axis]);
  return (value: string) => (known.includes(value) ? known.indexOf(value) : known.length);
};

type AxisOptionsFormat = { t: Translate; locale: string; language?: string | null; region?: string };

/** Options from the least to the most detail, or the whole world and then the regions by name in the UI language. */
export function axisOptions(
  axis: keyof GeocoderAxesDto,
  options: GeocoderAxisValueDto[],
  { t, locale, language, region }: AxisOptionsFormat,
) {
  const listed = options.map((option) => ({
    value: option.value,
    text: formatAxisValue(axis, option, t, locale, region),
  }));
  if (axis === 'region') {
    const collator = new Intl.Collator(language ?? undefined);
    const rank = (value: string) => (value === 'planet' ? 0 : 1);
    return listed.sort((a, b) => rank(a.value) - rank(b.value) || collator.compare(a.text, b.text));
  }
  const rank = detailRank(axis);
  return listed.sort((a, b) => rank(a.value) - rank(b.value));
}

type Selection = Partial<GeocoderSelectionDto>;
type Axis = keyof GeocoderSelectionDto;

// A catalog rule between two options hides or moves the option of the later axis here, so the level of detail decides
// which points of interest go with it rather than the reverse. An axis that can't move decides for every other one.
const ruleOrder: Axis[] = ['region', 'mode', 'quality', 'poiTier', 'water', 'names'];

const rulesOut = ({ when, requires }: GeocoderConstraintDto, selection: Selection) =>
  Object.entries(when).every(([axis, value]) => selection[axis as Axis] === value) &&
  Object.entries(requires).some(([axis, value]) => selection[axis as Axis] !== value);

/** Whether a selection breaks a catalog rule, which the mirror publishes no dataset for. */
export const breaksCatalogRule = (selection: Selection, rules: GeocoderConstraintDto[]) =>
  rules.some((rule) => rulesOut(rule, selection));

/**
Whether an option goes with the options chosen on every axis a catalog rule ties it to, above its own or fixed where it
is.
*/
export function isOptionOffered(
  axis: Axis,
  value: string,
  selection: Selection,
  rules: GeocoderConstraintDto[],
  fixed: (axis: Axis) => boolean = () => false,
) {
  const above = new Set(ruleOrder.slice(0, ruleOrder.indexOf(axis)));
  const picked = { ...selection, [axis]: value };
  return rules.every((rule) => {
    const tied = [...Object.keys(rule.when), ...Object.keys(rule.requires)] as Axis[];
    const applies = tied.includes(axis) && tied.every((other) => other === axis || above.has(other) || fixed(other));
    return !applies || !rulesOut(rule, picked);
  });
}

/**
The selection with each option the catalog rules no longer offer moved to the nearest offered one, the one with more
detail on a tie. Options the caller keeps stay as they are, and the others move off what they rule out.
*/
export function withOfferedOptions<T extends Selection>(
  selection: T,
  rules: GeocoderConstraintDto[],
  axes: GeocoderAxesDto,
  keep: (axis: Axis) => boolean = () => false,
): T {
  const moved: Selection = { ...selection };
  for (const axis of ruleOrder) {
    const value = moved[axis];
    if (value === undefined || keep(axis) || isOptionOffered(axis, value, moved, rules, keep)) {
      continue;
    }

    const rank = detailRank(axis);
    const values = axes[axis].map((option) => option.value).sort((a, b) => rank(a) - rank(b));
    const at = values.indexOf(value);
    let nearest: string | undefined;
    for (const [index, candidate] of values.entries()) {
      if (
        isOptionOffered(axis, candidate, moved, rules, keep) &&
        (nearest === undefined || Math.abs(index - at) <= Math.abs(values.indexOf(nearest) - at))
      ) {
        nearest = candidate;
      }
    }
    if (nearest !== undefined) {
      moved[axis] = nearest;
    }
  }
  return moved as T;
}

/**
A selection as the admin builds it, by picking an option, starting from a preset or opening Custom: the options of the
fields the environment locks keep their values, as does the option just picked, and each other option the catalog
rules out with them moves to the nearest one the rules allow.
*/
export const offeredSelection = <T extends Selection>(
  selection: T,
  catalog: Pick<GeocoderPresetsResponseDto, 'axes' | 'constraints'> | undefined,
  { locked = () => false, picked }: { locked?: (axis: Axis) => boolean; picked?: Axis } = {},
) =>
  catalog
    ? withOfferedOptions(selection, catalog.constraints, catalog.axes, (axis) => axis === picked || locked(axis))
    : selection;

/** An axis's options as the onboarding step lists them. */
export const onboardingAxisValues = (axis: keyof GeocoderAxesDto, options: GeocoderAxisValueDto[]): AxisValue[] =>
  options.map((option) => ({
    ...option,
    ...(uncountedInOnboarding.has(axis) && { count: undefined, countByRegion: undefined }),
    shortKey: shortInOnboarding[axis]?.[option.value],
  }));

const secondsPerMinute = 60;
const secondsPerHour = 3600;
const secondsIncrement = 5;
const nearMinute = 45;
// Each duration stays on one line ("2 h 20 min"), so a range wraps only between its two durations.
const unbroken = (text: string) => text.replaceAll(' ', '\u{A0}');

export function formatUpdateSeconds([low, high]: number[], t: Translate) {
  const spelled = (seconds: number) => {
    if (seconds < secondsPerMinute) {
      return t('admin.geocoder_seconds', {
        values: { n: seconds < secondsIncrement ? seconds : Math.round(seconds / secondsIncrement) * secondsIncrement },
      });
    }
    if (seconds < secondsPerHour) {
      return t('admin.geocoder_minutes', { values: { n: Math.round(seconds / secondsPerMinute) } });
    }
    const hours = Math.floor(seconds / secondsPerHour);
    const minutes = Math.floor((seconds % secondsPerHour) / secondsPerMinute);
    return minutes
      ? t('admin.geocoder_hours_minutes', { values: { hours, minutes } })
      : t('admin.geocoder_hours', { values: { n: hours } });
  };
  const duration = (seconds: number) => unbroken(spelled(seconds));
  if (low === high) {
    return low >= nearMinute && low < secondsPerMinute
      ? t('admin.geocoder_under', { values: { time: duration(secondsPerMinute) } })
      : t('admin.geocoder_about', { values: { time: duration(low) } });
  }
  const key =
    high >= secondsPerHour && high % secondsPerMinute ? 'admin.geocoder_time_over' : 'admin.geocoder_time_range';
  return t(key, { values: { low: duration(low), high: duration(high) } });
}

const longestMinutes = secondsPerHour - secondsPerMinute;
const longestRangeHours = 3;
const secondPastTheMinute = 1;
const longestRangeEnd = longestRangeHours * secondsPerHour - secondsPerMinute + secondPastTheMinute;

export const widestUpdateTimes = (t: Translate) => [
  formatUpdateSeconds([longestMinutes, longestMinutes], t),
  formatUpdateSeconds([nearMinute, nearMinute], t),
];

export const widestUpdateRange = (t: Translate) => formatUpdateSeconds([longestMinutes, longestRangeEnd], t);

export const nightlyUpperBound = (bytes: number, locale: string) => formatSize(shownSize(bytes, upperBound), locale);
