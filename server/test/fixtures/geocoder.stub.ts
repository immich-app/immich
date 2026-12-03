import type { geocoder } from '@immich/native-core';

export const geocoderStamp: geocoder.Stamp = {
  buildDate: '2026-12-02',
  buildVersion: 3,
  patchVersion: 2,
  preset: 'cities',
  selection: { region: 'test', mode: 'admin', quality: 'exact', poi_tier: 'none', water: 'none', names: 'en' },
};

export const namedFeature = { name: 'Bay', class: 'natural', type: 'water', landmark: true };
export const reverseAnswer: geocoder.ReverseAnswer = {
  licence: 'ODbL',
  display_name: 'Fixture',
  address: {
    landmark: 'landmark',
    house_number: 'house_number',
    road: 'road',
    city: 'city',
    town: 'town',
    village: 'village',
    hamlet: 'hamlet',
    municipality: 'municipality',
    state: 'state',
    province: 'province',
    region: 'region',
    state_district: 'state_district',
    county: 'county',
    district: 'district',
    borough: 'borough',
    suburb: 'suburb',
    quarter: 'quarter',
    city_district: 'city_district',
    neighbourhood: 'neighbourhood',
    city_block: 'city_block',
    locality: 'locality',
    isolated_dwelling: 'isolated_dwelling',
    farm: 'farm',
    square: 'square',
    postcode: 'postcode',
    postal_city: 'postal_city',
    country: 'country',
    country_code: 'country_code',
  },
  places: [
    { name: 'B', category: 'park', distance_m: 1.25 },
    { name: 'A', category: 'tower', distance_m: 3 },
  ],
  water: namedFeature,
  island: { name: 'Island', class: 'place', type: 'island', landmark: false },
};
