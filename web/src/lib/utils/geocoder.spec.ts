import { UUID_REGEX } from '#lib/constants.ts';
import { getGeocoderMirror, getGeocoderOverrides, isCustomDataset, newRequestId } from '#lib/utils/geocoder.ts';
import { GeocoderPreset } from '@immich/sdk';

const customize = { region: null, mode: null, quality: null, poiTier: null, water: null, names: null };

describe('getGeocoderOverrides', () => {
  it('keeps only the axes that override the preset', () => {
    expect(getGeocoderOverrides({ customize: { ...customize, region: 'europe', poiTier: 'major' } })).toEqual({
      region: 'europe',
      poiTier: 'major',
    });
  });
});

describe('isCustomDataset', () => {
  const catalog = (custom: boolean) => ({ presets: [{ preset: GeocoderPreset.Standard, custom }] });
  const namesLocked = (axis: string) => axis === 'names';

  it.each([
    ['an option the admin set', { region: 'europe' }, false, true],
    ['only a file option the server finds is the preset value', { names: 'all' }, false, false],
    ['a file option the server finds differs from the preset', { names: 'en' }, true, true],
    ['no option', {}, false, false],
  ])('decides %s', (_, set, serverCustom, expected) => {
    const dataset = { preset: GeocoderPreset.Standard, customize: { ...customize, ...set } };
    expect(isCustomDataset(dataset, catalog(serverCustom), namesLocked)).toBe(expected);
  });

  it('leaves a file option to the server before the catalog arrives', () => {
    const dataset = { preset: GeocoderPreset.Standard, customize: { ...customize, names: 'all' } };
    expect(isCustomDataset(dataset, undefined, namesLocked)).toBe(false);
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
