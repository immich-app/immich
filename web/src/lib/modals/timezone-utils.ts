import { exiftoolTimeZoneOffsets } from '#lib/constants.ts';
import { sortBy } from 'lodash-es';
import { DateTime, FixedOffsetZone } from 'luxon';

export type ZoneOption = {
  /**
  Timezone name with offset

  e.g. Asia/Jerusalem (+03:00)
  */
  label: string;

  /**
  Timezone name

  e.g. Asia/Jerusalem
  */
  value: string;

  /**
  Timezone offset in minutes

  e.g. 300
  */
  offsetMinutes: number;
};

const knownTimezones = Intl.supportedValuesOf('timeZone');

export function getTimezones(localDateTime: string) {
  const options = knownTimezones
    .filter((zone) => existsInZone(localDateTime, zone))
    .map((zone) => toZoneOption(zone, toZonedDateTime(localDateTime, zone)));
  return sortBy(options, ['offsetMinutes', 'value']);
}

/*
 * If the time zone is not given, find the timezone to select for a given time, date, and offset (e.g. +02:00).
 *
 * This is done so that the list shown to the user includes more helpful names like "Europe/Berlin (+02:00)"
 * instead of just the raw offset or something like "UTC+02:00".
 *
 * The provided information (initialDate, from some asset) includes the offset (e.g. +02:00), but no information about
 * the actual time zone. As several countries/regions may share the same offset, for example Berlin (Germany) and
 * Blantyre (Malawi) sharing +02:00 in summer, we have to guess and somehow pick a suitable time zone.
 *
 * If the time zone configured by the user (in the browser) provides the same offset for the given date (accounting
 * for daylight saving time and other weirdness), we prefer to show it. This way, for German users, we might be able
 * to show "Europe/Berlin" instead of the lexicographically first entry "Africa/Blantyre".
 */
export function getPreferredTimeZone(
  date: DateTime,
  initialTimeZone: string | undefined,
  timezones: ZoneOption[],
  selectedOption?: ZoneOption,
) {
  const offset = date.offset;
  const userTimeZone = DateTime.local().zoneName;
  const previousSelection = timezones.find((item) => item.value === selectedOption?.value);
  const fromInitialTimeZone = timezones.find((item) => item.value === initialTimeZone);
  const sameAsUserTimeZone = timezones.find((item) => item.offsetMinutes === offset && item.value === userTimeZone);
  const firstWithSameOffset = timezones.find((item) => item.offsetMinutes === offset);
  const utcFallback = { label: 'UTC (+00:00)', offsetMinutes: 0, value: 'UTC' };
  return previousSelection ?? fromInitialTimeZone ?? sameAsUserTimeZone ?? firstWithSameOffset ?? utcFallback;
}

export function toZonedDateTime(localDateTime: string, zone: string) {
  const dateTime = DateTime.fromISO(localDateTime, { zone });
  if (!dateTime.isValid || exiftoolTimeZoneOffsets.has(dateTime.toFormat('ZZ'))) {
    return dateTime;
  }

  // exiftool rejects offsets outside its list, so use the offset the zone has on this day in the current year
  const currentOffset = dateTime.set({ year: DateTime.now().year }).offset;
  return dateTime.setZone(FixedOffsetZone.instance(currentOffset), { keepLocalTime: true });
}

/*
 * Dates may be invalid for various reasons, for example setting a day that does not exist (30 Feb 2024).
 * Due to daylight saving time, 2:30am is invalid for Europe/Berlin on Mar 31 2024. The two following local times
 * are one second apart:
 *
 * - Mar 31 2024 01:59:59 (GMT+0100, unix timestamp 1711846799)
 * - Mar 31 2024 03:00:00 (GMT+0200, unix timestamp 1711846800)
 *
 * Mar 31 2024 02:30:00 does not exist in Europe/Berlin, Luxon moves it forward, so its wall clock differs.
 */
function existsInZone(localDateTime: string, zone: string) {
  const wallClock = DateTime.fromISO(localDateTime, { zone: 'utc' });
  const zoned = DateTime.fromISO(localDateTime, { zone });
  return zoned.isValid && zoned.toISO({ includeOffset: false }) === wallClock.toISO({ includeOffset: false });
}

function toZoneOption(zone: string, dateTime: DateTime) {
  return { label: `${zone} (${dateTime.toFormat('ZZ')})`, value: zone, offsetMinutes: dateTime.offset };
}
