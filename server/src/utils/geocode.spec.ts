import type { geocoder } from '@immich/native-core';
import { mapGeocode, mapStoredLocation, selectionFingerprint } from 'src/utils/geocode.js';
import { namedFeature as feature, reverseAnswer as full, geocoderStamp as stamp } from 'test/fixtures/geocoder.stub.js';

describe('geocoded EXIF', () => {
  it.each([full, {}, { licence: 'ODbL', address: {} }, { licence: 'ODbL', address: {}, places: [] }])(
    'round trips the native answer',
    (answer) => {
      const row = mapGeocode(answer, stamp);
      expect(mapStoredLocation(row)?.answer).toStrictEqual(answer);
      expect(row.geocodeDatasetBuild).toBe(stamp.buildDate);
    },
  );
  it('maps the address columns individually and keeps parallel places in native order', () => {
    expect(mapGeocode(full, stamp)).toMatchObject({
      geocodeAddressLandmark: 'landmark',
      geocodeAddressHouseNumber: 'house_number',
      geocodeAddressRoad: 'road',
      geocodeAddressCity: 'city',
      geocodeAddressTown: 'town',
      geocodeAddressVillage: 'village',
      geocodeAddressHamlet: 'hamlet',
      geocodeAddressMunicipality: 'municipality',
      geocodeAddressState: 'state',
      geocodeAddressProvince: 'province',
      geocodeAddressRegion: 'region',
      geocodeAddressStateDistrict: 'state_district',
      geocodeAddressCounty: 'county',
      geocodeAddressDistrict: 'district',
      geocodeAddressBorough: 'borough',
      geocodeAddressSuburb: 'suburb',
      geocodeAddressQuarter: 'quarter',
      geocodeAddressCityDistrict: 'city_district',
      geocodeAddressNeighbourhood: 'neighbourhood',
      geocodeAddressCityBlock: 'city_block',
      geocodeAddressLocality: 'locality',
      geocodeAddressIsolatedDwelling: 'isolated_dwelling',
      geocodeAddressFarm: 'farm',
      geocodeAddressSquare: 'square',
      geocodeAddressPostcode: 'postcode',
      geocodeAddressPostalCity: 'postal_city',
      geocodeAddressCountry: 'country',
      geocodeAddressCountryCode: 'country_code',
      geocodePlaceNames: ['B', 'A'],
      geocodePlaceCategories: ['park', 'tower'],
      geocodePlaceDistancesM: [1.25, 3],
    });
  });
  it.each([
    [{ water: feature, address: { landmark: 'Castle' } }, 'Bay', 'water'],
    [{ water: { ...feature, landmark: false }, address: { landmark: 'Castle' }, island: feature }, 'Castle', 'poi'],
    [{ island: feature }, 'Bay', 'island'],
    [{}, null, null],
  ] as const)('uses the native landmark precedence', (answer, landmark, source) => {
    expect(mapGeocode(answer, stamp)).toMatchObject({ geocodeLandmark: landmark, geocodeLandmarkSource: source });
  });
  it('keeps the territory code and the original sovereign', () => {
    expect(
      mapGeocode({ address: { town: 'San Juan', state: 'Puerto Rico', country_code: 'us', country: 'USA' } }, stamp),
    ).toMatchObject({
      city: 'San Juan',
      country: 'Puerto Rico',
      geocodeCountryCode: 'PR',
      geocodeAddressCountryCode: 'us',
      geocodeAddressCountry: 'USA',
    });
    expect(mapGeocode({ address: { country_code: 'aq', country: 'Antarctica' } }, stamp).geocodeCountryCode).toBe('AQ');
  });
  it('fingerprints the effective axes independently of property order', () => {
    expect(selectionFingerprint({ ...stamp.selection, region: 'elsewhere' })).not.toBe(
      selectionFingerprint(stamp.selection),
    );
    expect(
      selectionFingerprint(Object.fromEntries(Object.entries(stamp.selection).toReversed()) as geocoder.Selection),
    ).toBe(selectionFingerprint(stamp.selection));
  });
});
