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
const uncountedInOnboarding = new Set<keyof GeocoderAxesDto>(['water']);
const shortInOnboarding: Partial<Record<keyof GeocoderAxesDto, Record<string, Translations>>> = {
  mode: { full: 'house_numbers' },
  water: { major: 'seas_and_large_lakes' },
};
// exact shores hold the same features as all
const uncounted = new Set(['none', 'all-exact']);
const aboutDigits = 2;
const compactAboutDigits = 3;
const tenthsPerUnit = 10;
const million = 1_000_000;

const unitStep = 1024;
const nextUnitAt = 1000;
// rounded down, free space moving up at 1,000 MiB would read 0.9 GiB, less than 999 MiB
const freeNextUnitAt = unitStep;

const noBreakSpace = '\u{A0}';

const withUnit = (number: string, unit: ByteUnit) => `${number}${noBreakSpace}${unit}`;

const formatInUnit = (
  bytes: number,
  locale: string,
  options: Intl.NumberFormatOptions,
  [, unit] = getBytesWithUnit(bytes),
) => withUnit(new Intl.NumberFormat(locale, options).format(convertFromBytes(bytes, unit)), unit);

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
  // the digit cap stops locales that group by 10,000 from showing the thousands
  return new Intl.NumberFormat(locale, {
    notation: 'compact',
    compactDisplay: countDisplay,
    maximumFractionDigits: 1,
    maximumSignificantDigits: compactAboutDigits,
    roundingPriority: 'lessPrecision',
  }).format(value.count >= million ? value.count : rounded);
}

type ShownSize = { tenths: number; unit: ByteUnit };

const tenthsIn = (bytes: number, unit: ByteUnit) => (bytes * tenthsPerUnit) / convertToBytes(1, unit);

type UnitRule = { round: (tenths: number) => number; nextUnitAt: number };

const requirement: UnitRule = { round: Math.ceil, nextUnitAt };

const freeSpace: UnitRule = { round: Math.floor, nextUnitAt: freeNextUnitAt };

const download: UnitRule = { round: Math.round, nextUnitAt };

const upperBound: UnitRule = {
  round: (tenths) => (Math.floor(tenths / tenthsPerUnit) + 1) * tenthsPerUnit,
  nextUnitAt,
};

const inReadableUnit = ({ tenths, unit }: ShownSize, rule: UnitRule): ShownSize =>
  tenths >= rule.nextUnitAt * tenthsPerUnit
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

const shownGap = (requiredBytes: number, freeBytes: number): ShownSize => {
  const need = requiredSize(requiredBytes);
  const have = freeSize(freeBytes);
  const unit = convertToBytes(1, need.unit) < convertToBytes(1, have.unit) ? need.unit : have.unit;
  const tenths = (size: ShownSize) => (size.tenths * convertToBytes(1, size.unit)) / convertToBytes(1, unit);
  return { tenths: tenths(need) - tenths(have), unit };
};

export const hasShortfall = (requiredBytes: number, freeBytes: number) => shownGap(requiredBytes, freeBytes).tenths > 0;

export const formatShortfall = (requiredBytes: number, freeBytes: number, locale: string) =>
  formatSize(inReadableUnit(shownGap(requiredBytes, freeBytes), requirement), locale);

export const shortfallText = (
  requiredBytes: number | null | undefined,
  freeBytes: number | null | undefined,
  locale: string,
) =>
  typeof requiredBytes === 'number' && typeof freeBytes === 'number' && hasShortfall(requiredBytes, freeBytes)
    ? formatShortfall(requiredBytes, freeBytes, locale)
    : undefined;

export const pendingText = (loading: boolean, checkingText: string) => (loading ? checkingText : '—');

export const sizeText = (
  value: number | null | undefined,
  loading: boolean,
  format: (bytes: number) => string,
  checkingText: string,
) => (!loading && typeof value === 'number' ? format(value) : pendingText(loading, checkingText));

export const figureText = (value: number | null | undefined, loading: boolean, format: (bytes: number) => string) =>
  loading ? undefined : typeof value === 'number' ? format(value) : '—';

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

export const widestPlaceCount = 88_800_000;

export const datasetDescriptionCounts = (
  catalog: Pick<GeocoderPresetsResponseDto, 'axes' | 'presets'> | undefined,
): Partial<Record<GeocoderPreset, number>> => {
  const cities = catalog?.presets.find((card) => card.preset === GeocoderPreset.Cities)?.selection;
  return {
    cities: cities?.poiTier === 'landmarks' ? poiTierCount(catalog, cities.poiTier, cities.region) : undefined,
    max: poiTierCount(catalog, 'all'),
  };
};

type DatasetCatalogState = { catalog?: GeocoderPresetsResponseDto; checking: boolean; updates: boolean };

export const datasetReason = (
  row: DatasetChoice,
  { catalog, checking, updates }: DatasetCatalogState,
  t: Translate,
) => {
  if (row === GeocoderPreset.Cities) {
    return;
  }
  if (!updates) {
    return t('admin.geocoder_enable_nightly');
  }
  if (checking) {
    return;
  }
  if (!catalog?.catalogDate) {
    return t('admin.geocoder_preset_sizes_unknown');
  }
  const offered =
    row === 'custom'
      ? catalog.presets.some((item) => item.available && item.selection)
      : catalog.presets.find((card) => card.preset === row)?.available;
  return offered ? undefined : t('admin.geocoder_preset_unavailable');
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

const detailRank = (axis: keyof GeocoderAxesDto) => {
  const known = Object.keys(axisLabels[axis]);
  return (value: string) => (known.includes(value) ? known.indexOf(value) : known.length);
};

type AxisOptionsFormat = { t: Translate; locale: string; language?: string | null; region?: string };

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

const axisPrecedence: Axis[] = ['region', 'mode', 'quality', 'poiTier', 'water', 'names'];

const rulesOut = ({ when, requires }: GeocoderConstraintDto, selection: Selection) =>
  Object.entries(when).every(([axis, value]) => selection[axis as Axis] === value) &&
  Object.entries(requires).some(([axis, value]) => selection[axis as Axis] !== value);

export const breaksCatalogRule = (selection: Selection, rules: GeocoderConstraintDto[]) =>
  rules.some((rule) => rulesOut(rule, selection));

export function isOptionOffered(
  axis: Axis,
  value: string,
  selection: Selection,
  rules: GeocoderConstraintDto[],
  fixed: (axis: Axis) => boolean = () => false,
) {
  const above = new Set(axisPrecedence.slice(0, axisPrecedence.indexOf(axis)));
  const picked = { ...selection, [axis]: value };
  return rules.every((rule) => {
    const tied = [...Object.keys(rule.when), ...Object.keys(rule.requires)] as Axis[];
    const applies = tied.includes(axis) && tied.every((other) => other === axis || above.has(other) || fixed(other));
    return !applies || !rulesOut(rule, picked);
  });
}

export function withOfferedOptions<T extends Selection>(
  selection: T,
  rules: GeocoderConstraintDto[],
  axes: GeocoderAxesDto,
  keep: (axis: Axis) => boolean = () => false,
): T {
  const moved: Selection = { ...selection };
  for (const axis of axisPrecedence) {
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

export const offeredSelection = <T extends Selection>(
  selection: T,
  catalog: Pick<GeocoderPresetsResponseDto, 'axes' | 'constraints'> | undefined,
  { locked = () => false, picked }: { locked?: (axis: Axis) => boolean; picked?: Axis } = {},
) =>
  catalog
    ? withOfferedOptions(selection, catalog.constraints, catalog.axes, (axis) => axis === picked || locked(axis))
    : selection;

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
const unbroken = (text: string) => text.split(' ').join(noBreakSpace);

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
