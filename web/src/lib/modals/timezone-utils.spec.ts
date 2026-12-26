import { getPreferredTimeZone, getTimezones, toZonedDateTime } from '#lib/modals/timezone-utils.ts';
import { DateTime, Settings } from 'luxon';

const berlin = (date: string) => getTimezones(date).find((zone) => zone.value === 'Europe/Berlin');

describe('getPreferredTimeZone', () => {
  afterEach(() => {
    Settings.defaultZone = 'system';
  });

  it('prefers the initial time zone with its offset for the date', () => {
    const date = DateTime.fromISO('2024-01-01');
    expect(getPreferredTimeZone(date, 'Europe/Berlin', getTimezones('2024-01-01T00:00:00.000'))).toMatchObject({
      value: 'Europe/Berlin',
      label: 'Europe/Berlin (+01:00)',
    });
  });

  it('uses the daylight saving offset for a summer date', () => {
    const date = DateTime.fromISO('2024-07-01');
    expect(getPreferredTimeZone(date, 'Europe/Berlin', getTimezones('2024-07-01T00:00:00.000'))).toMatchObject({
      label: 'Europe/Berlin (+02:00)',
    });
  });

  it('keeps the previously selected zone', () => {
    const date = DateTime.fromISO('2024-01-01');
    const timezones = getTimezones('2024-01-01T00:00:00.000');
    const tokyo = timezones.find((zone) => zone.value === 'Asia/Tokyo');
    expect(getPreferredTimeZone(date, 'Europe/Berlin', timezones, tokyo)).toBe(tokyo);
  });

  it('falls back from the selected zone when the time does not exist there', () => {
    const date = DateTime.fromISO('2024-03-31T02:30:00.000+09:00', { setZone: true });
    const selected = berlin('2024-01-01T00:00:00.000');
    const timezones = getTimezones('2024-03-31T02:30:00');
    expect(getPreferredTimeZone(date, 'Asia/Tokyo', timezones, selected)).toMatchObject({ value: 'Asia/Tokyo' });
  });

  it('prefers the user zone among zones with the asset offset', () => {
    Settings.defaultZone = 'Europe/Berlin';
    const date = DateTime.fromISO('2024-07-01T00:00:00.000+02:00', { setZone: true });
    const timezones = getTimezones('2024-07-01T00:00:00.000');
    expect(getPreferredTimeZone(date, undefined, timezones)).toMatchObject({ value: 'Europe/Berlin' });
  });

  it('otherwise picks the first zone with the asset offset', () => {
    const date = DateTime.fromISO('2024-07-01T00:00:00.000+02:00', { setZone: true });
    const timezones = getTimezones('2024-07-01T00:00:00.000');
    expect(getPreferredTimeZone(date, undefined, timezones)).toMatchObject({ value: 'Africa/Blantyre' });
  });

  it('falls back to UTC when nothing matches', () => {
    expect(getPreferredTimeZone(DateTime.fromISO('2024-01-01'), undefined, [])).toMatchObject({ value: 'UTC' });
  });
});

describe('getTimezones', () => {
  it.each(['2024-01-01T00:00', '2024-01-01T00:00:00', '2024-01-01T00:00:00.000'])(
    'lists %s for every precision a datetime-local input emits',
    (date) => {
      expect(berlin(date)).toMatchObject({ label: 'Europe/Berlin (+01:00)', offsetMinutes: 60 });
    },
  );

  it('leaves out a zone in which the time does not exist', () => {
    expect(berlin('2024-03-31T02:30:00')).toBeUndefined();
  });

  it('sorts by offset then name', () => {
    expect(
      getTimezones('2024-07-01T00:00:00.000')
        .slice(0, 4)
        .map((zone) => zone.label),
    ).toEqual([
      'Pacific/Midway (-11:00)',
      'Pacific/Niue (-11:00)',
      'Pacific/Pago_Pago (-11:00)',
      'Pacific/Honolulu (-10:00)',
    ]);
  });

  it('returns no zones for an empty date', () => {
    expect(getTimezones('')).toEqual([]);
  });
});

describe('toZonedDateTime', () => {
  it.each([
    ['2024-01-01T00:00:00.000', '2024-01-01T00:00:00.000+01:00'],
    ['2024-07-01T00:00:00.000', '2024-07-01T00:00:00.000+02:00'],
  ])('keeps the local time %s and applies the zone offset', (date, expected) => {
    expect(toZonedDateTime(date, 'Europe/Berlin').toISO()).toBe(expected);
  });

  it.each([
    ['America/St_Johns', '2024-01-01T12:00:00.000', '2024-01-01T12:00:00.000-03:30'],
    ['America/St_Johns', '2024-07-01T12:00:00.000', '2024-07-01T12:00:00.000-02:30'],
    ['Pacific/Marquesas', '2024-01-01T12:00:00.000', '2024-01-01T12:00:00.000-09:30'],
    ['Australia/Darwin', '2024-01-01T12:00:00.000', '2024-01-01T12:00:00.000+09:30'],
  ])('handles the half-hour offset of %s on %s', (zone, date, expected) => {
    expect(toZonedDateTime(date, zone).toISO()).toBe(expected);
  });

  it('uses the offset the zone had on that date', () => {
    const date = toZonedDateTime('1990-03-15T15:58:00.000', 'America/Indiana/Vincennes');
    expect(date.toISO()).toBe('1990-03-15T15:58:00.000-05:00');
  });

  it.each([
    ['Europe/Rome', '1850-04-27T11:22:00.000', '1850-04-27T11:22:00.000+02:00'],
    ['America/Caracas', '2010-06-01T12:00:00.000', '2010-06-01T12:00:00.000-04:00'],
    ['Asia/Singapore', '1975-06-01T12:00:00.000', '1975-06-01T12:00:00.000+08:00'],
  ])('uses the current offset in %s when exiftool rejects the historical one', (zone, date, expected) => {
    expect(toZonedDateTime(date, zone).toISO()).toBe(expected);
  });
});
