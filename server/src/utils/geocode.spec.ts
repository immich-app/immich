import type { geocoder } from '@immich/native-core';
import { GeocoderSearchBudget } from 'src/constants.js';
import { AssetLocationSchema, GeocodeAddressSchema, type GeocodeAnswerDto } from 'src/dtos/location.dto.js';
import { GeocodeLandmarkSource } from 'src/enum.js';
import { geocoderSearchBudget, mapGeocode, mapStoredLocation, selectionFingerprint } from 'src/utils/geocode.js';
import {
  namedFeature as feature,
  reverseAnswer as full,
  reverseAnswerDto as fullDto,
  geocoderStamp as stamp,
} from 'test/fixtures/geocoder.stub.js';

describe(geocoderSearchBudget.name, () => {
  it.each([
    ['admin-minimal', 'none', GeocoderSearchBudget.cities],
    ['admin', 'major', GeocoderSearchBudget.streets],
    ['no-addresses', 'major', GeocoderSearchBudget.streets],
    ['admin', 'all', GeocoderSearchBudget.addresses],
    ['full', 'major', GeocoderSearchBudget.addresses],
  ])('budgets search for %s with %s POIs', (mode, poiTier, budget) => {
    expect(geocoderSearchBudget({ ...stamp.selection, mode, poi_tier: poiTier })).toBe(budget);
  });

  // Planet index builds measured on emulated devices: the final index, and the peak above the staged data.
  it.each([
    { preset: 'cities', mode: 'admin-minimal', quality: 'simplified', poiTier: 'none', index: 58, peak: 162 },
    { preset: 'standard', mode: 'admin', quality: 'simplified', poiTier: 'major', index: 169, peak: 490 },
    { preset: 'streets', mode: 'no-addresses', quality: 'simplified', poiTier: 'major', index: 169, peak: 490 },
    { preset: 'addresses', mode: 'full', quality: 'simplified', poiTier: 'all', index: 1472, peak: 4149 },
    { preset: 'max', mode: 'full', quality: 'exact', poiTier: 'all', index: 1472, peak: 4143 },
  ])('covers the measured index build of the $preset preset', ({ mode, quality, poiTier, index, peak }) => {
    const mebibyte = 1024 ** 2;
    const budget = geocoderSearchBudget({ ...stamp.selection, mode, quality, poi_tier: poiTier });
    expect(budget.searchBytes).toBeGreaterThanOrEqual(index * mebibyte);
    expect(budget.searchBytes + budget.searchScratch).toBeGreaterThanOrEqual(peak * mebibyte);
  });
});

describe('geocoded EXIF', () => {
  it.each<[geocoder.ReverseAnswer, GeocodeAnswerDto]>([
    [full, fullDto],
    [{}, {}],
    [
      { licence: 'ODbL', address: {} },
      { licence: 'ODbL', address: {} },
    ],
    [
      { licence: 'ODbL', address: {}, places: [] },
      { licence: 'ODbL', address: {}, places: [] },
    ],
  ])('round trips the native answer into camel case fields', (answer, dto) => {
    const row = mapGeocode(answer, stamp);
    expect(mapStoredLocation(row)?.answer).toStrictEqual(dto);
    expect(row.geocodeDatasetBuild).toBe(stamp.buildDate);
  });
  it('maps every address field into the response schema', () => {
    const address = mapStoredLocation(mapGeocode(full, stamp))?.answer.address;
    expect(GeocodeAddressSchema.strict().parse(address)).toStrictEqual(fullDto.address);
    expect(Object.keys(GeocodeAddressSchema.shape)).toHaveLength(Object.keys(full.address!).length);
  });
  it('returns the provenance without the selection fingerprint', () => {
    const location = mapStoredLocation(mapGeocode({ water: feature }, stamp));
    expect(location).toStrictEqual({
      answer: { water: feature },
      countryCode: null,
      landmark: 'Bay',
      landmarkSource: GeocodeLandmarkSource.Water,
      preset: 'cities',
      datasetBuild: stamp.buildDate,
      datasetVersion: stamp.buildVersion,
    });
    expect(AssetLocationSchema.strict().parse(location)).toStrictEqual(location);
  });
  it('drops an unknown landmark source and preset', () => {
    const row = { ...mapGeocode({}, stamp), geocodeLandmarkSource: 'other', geocodePreset: 'everything' };
    expect(mapStoredLocation(row)).toMatchObject({ landmarkSource: null, preset: null });
  });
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
