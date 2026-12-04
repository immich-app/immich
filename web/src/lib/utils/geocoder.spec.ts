import { UUID_REGEX } from '#lib/constants.ts';
import {
  getGeocoderMirror,
  getGeocoderOverrides,
  isGeocoderSelectionChanged,
  newRequestId,
} from '#lib/utils/geocoder.ts';
import { GeocoderPreset } from '@immich/sdk';

const customize = { region: null, mode: null, quality: null, poiTier: null, water: null, names: null };

describe('isGeocoderSelectionChanged', () => {
  it.each([
    ['the same preset and overrides', GeocoderPreset.Cities, customize, false],
    ['another preset', GeocoderPreset.Standard, customize, true],
    ['another override', GeocoderPreset.Cities, { ...customize, region: 'europe' }, true],
  ])('reports %s', (_, preset, overrides, changed) => {
    expect(
      isGeocoderSelectionChanged({ preset, customize: overrides }, { preset: GeocoderPreset.Cities, customize }),
    ).toBe(changed);
  });
});

describe('getGeocoderOverrides', () => {
  it('keeps only the axes that override the preset', () => {
    expect(getGeocoderOverrides({ customize: { ...customize, region: 'europe', poiTier: 'major' } })).toEqual({
      region: 'europe',
      poiTier: 'major',
    });
  });
});

describe('getGeocoderMirror', () => {
  it.each([
    ['the host of a web mirror', 'https://mirror.example.com:8443/geocoder', 'mirror.example.com:8443', false],
    ['the whole address of a mounted mirror as local', 'file:///mnt/geocoder', 'file:///mnt/geocoder', true],
    ['an address it cannot parse as is', 'mirror', 'mirror', false],
  ])('names %s', (_, mirrorUrl, address, isLocal) => {
    expect(getGeocoderMirror(mirrorUrl)).toEqual({ address, isLocal });
  });
});

describe('newRequestId', () => {
  it('creates distinct version 4 UUIDs without a secure context', () => {
    const first = newRequestId();
    expect(first).toMatch(UUID_REGEX);
    expect(first[14]).toBe('4');
    expect(['8', '9', 'a', 'b']).toContain(first[19]);
    expect(newRequestId()).not.toBe(first);
  });
});
