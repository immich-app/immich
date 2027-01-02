import {
  ByteUnit,
  convertFromBytes,
  convertToBytes,
  getByteUnitString,
  getBytesWithUnit,
} from '#lib/utils/byte-units.ts';

describe('getBytesWithUnit', () => {
  it.each([
    { bytes: 0, expected: [0, 'B'] },
    { bytes: 999, expected: [999, 'B'] },
    { bytes: 1000, expected: [1, 'KB'] },
    { bytes: 1379, maxPrecision: 3, expected: [1.379, 'KB'] },
    { bytes: 1_000_000, expected: [1, 'MB'] },
    { bytes: 999_999_999, expected: [1000, 'MB'] },
    { bytes: 1_000_000_000, expected: [1, 'GB'] },
    { bytes: 1_000_000_001, expected: [1, 'GB'] },
    { bytes: 1_000_000_000_000, expected: [1, 'TB'] },
    { bytes: 1_000_000_000_000_000, expected: [1, 'PB'] },
    { bytes: 1_000_000_000_000_000_000, expected: [1, 'EB'] },
  ])('formats $bytes bytes as $expected', ({ bytes, maxPrecision, expected }) => {
    expect(getBytesWithUnit(bytes, maxPrecision)).toEqual(expected);
  });
});

describe('getByteUnitString', () => {
  it('formats decimal terabytes using the selected locale', () => {
    expect(getByteUnitString(1_099_511_627_776, 'en-US')).toBe('1.1 TB');
    expect(getByteUnitString(1_099_511_627_776, 'de-DE')).toBe('1,1 TB');
  });
});

describe('gigabyte conversions', () => {
  it('converts existing byte limits to decimal gigabytes', () => {
    expect(convertFromBytes(4_294_967_296, ByteUnit.GB)).toBe(4.294967296);
  });

  it('converts fractional gigabytes to whole bytes', () => {
    expect(convertToBytes(1.001, ByteUnit.GB)).toBe(1_001_000_000);
  });
});
