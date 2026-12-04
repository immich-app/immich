import {
  formatLocationLine,
  getFullAddress,
  getLandmarkKey,
  getMarkerAltText,
  getPlaceSearch,
  isGeocoderAnswer,
} from '#lib/utils/location-utils.ts';
import { factory } from '#test/unit/factories.ts';
import { init, register, waitLocale } from 'svelte-i18n';
import { get } from 'svelte/store';

describe('getFullAddress', () => {
  it('returns the display name when the answer has street level detail', () => {
    const location = factory.location();

    expect(getFullAddress(location)).toBe(location.answer.displayName);
  });

  it.each([
    { name: 'city level answer', address: { city: 'Paris', state: 'Île-de-France', country: 'France' } },
    { name: 'answer without address', address: undefined },
  ])('returns nothing for a $name', ({ address }) => {
    const location = factory.location({ answer: { displayName: 'Paris, Île-de-France, France', address } });

    expect(getFullAddress(location)).toBeUndefined();
  });

  it('returns nothing without a display name', () => {
    const location = factory.location({ answer: { address: { road: 'Avenue Anatole France' } } });

    expect(getFullAddress(location)).toBeUndefined();
  });
});

describe('formatLocationLine', () => {
  it('puts the landmark first and skips missing parts', () => {
    expect(formatLocationLine({ landmark: 'Eiffel Tower', city: 'Paris', state: null, country: 'France' })).toBe(
      'Eiffel Tower, Paris, France',
    );
  });

  it('joins the city, state and country without a landmark', () => {
    expect(formatLocationLine({ city: 'Paris', state: 'Île-de-France', country: 'France' })).toBe(
      'Paris, Île-de-France, France',
    );
  });
});

describe('getMarkerAltText', () => {
  beforeAll(async () => {
    await init({ fallbackLocale: 'en-US' });
    register('en-US', () => import('#i18n/en.json'));
    await waitLocale('en-US');
  });

  it.each([
    {
      name: 'the landmark when there is one',
      place: { landmark: 'Big Ben', city: 'London', country: 'United Kingdom' },
      expected: 'Map marker for image taken at Big Ben',
    },
    {
      name: 'the city and country without a landmark',
      place: { city: 'London', country: 'United Kingdom' },
      expected: 'Map marker for image taken in London, United Kingdom',
    },
    { name: 'no place with a city alone', place: { city: 'London', country: null }, expected: 'Map marker with image' },
    { name: 'no place without location', place: {}, expected: 'Map marker with image' },
  ])('names $name', ({ place, expected }) => {
    expect(get(getMarkerAltText)(place)).toBe(expected);
  });
});

describe('getPlaceSearch', () => {
  it('filters by every known part of the place', () => {
    expect(getPlaceSearch({ country: 'United States', state: 'Illinois', city: 'Springfield' })).toEqual({
      country: 'United States',
      state: 'Illinois',
      city: 'Springfield',
    });
  });

  it('searches for an unknown part so the link finds only that place', () => {
    expect(getPlaceSearch({ country: 'France', state: null, city: 'Paris' })).toEqual({
      country: 'France',
      state: null,
      city: 'Paris',
    });
  });

  it('leaves out parts the link does not name', () => {
    expect(getPlaceSearch({ country: 'France' })).toEqual({ country: 'France' });
    expect(Object.keys(getPlaceSearch({ country: 'France' }))).toEqual(['country']);
  });
});

describe('isGeocoderAnswer', () => {
  it.each([
    { name: 'a geocoder answer with a landmark', place: { landmark: 'Eiffel Tower', city: 'Paris' }, expected: true },
    { name: 'a geocoder answer without a landmark', place: { landmark: null, displayName: null }, expected: true },
    { name: 'a GeoNames answer', place: { city: 'Paris' }, expected: false },
  ])('returns $expected for $name', ({ place, expected }) => {
    expect(isGeocoderAnswer({ city: null, state: null, country: null, ...place })).toBe(expected);
  });
});

describe('getLandmarkKey', () => {
  it('tells landmarks of the same name in different places apart', () => {
    const landmark = { landmark: 'Old Mill', city: 'Springfield', countryCode: 'US', assetCount: 1, coverAssetId: '' };

    expect(getLandmarkKey({ ...landmark, state: 'Illinois' })).not.toBe(
      getLandmarkKey({ ...landmark, state: 'Missouri' }),
    );
  });
});
