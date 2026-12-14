import type { geocoder } from '@immich/native-core';
import type { GeocodeAnswerDto } from 'src/dtos/location.dto.js';
import { GeocoderPreset } from 'src/enum.js';
import type { DatasetManifest } from 'src/repositories/geocoder-mirror.repository.js';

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

export const reverseAnswerDto: GeocodeAnswerDto = {
  licence: 'ODbL',
  displayName: 'Fixture',
  address: {
    landmark: 'landmark',
    houseNumber: 'house_number',
    road: 'road',
    city: 'city',
    town: 'town',
    village: 'village',
    hamlet: 'hamlet',
    municipality: 'municipality',
    state: 'state',
    province: 'province',
    region: 'region',
    stateDistrict: 'state_district',
    county: 'county',
    district: 'district',
    borough: 'borough',
    suburb: 'suburb',
    quarter: 'quarter',
    cityDistrict: 'city_district',
    neighbourhood: 'neighbourhood',
    cityBlock: 'city_block',
    locality: 'locality',
    isolatedDwelling: 'isolated_dwelling',
    farm: 'farm',
    square: 'square',
    postcode: 'postcode',
    postalCity: 'postal_city',
    country: 'country',
    countryCode: 'country_code',
  },
  places: [
    { name: 'B', category: 'park', distanceM: 1.25 },
    { name: 'A', category: 'tower', distanceM: 3 },
  ],
  water: namedFeature,
  island: { name: 'Island', class: 'place', type: 'island', landmark: false },
};

const wanted = {
  region: 'planet',
  mode: 'admin-minimal',
  quality: 'simplified',
  poi_tier: 'none',
  water: 'none',
  names: 'en',
};
const latest = { latest: '2026-12-03', oldest_patches: '2026-12-01', build_version: 32, patch_version: 32 };
const manifest = { build: { date: latest.latest }, components: {}, files: {} } as DatasetManifest;
const stamp = {
  buildDate: '2026-12-02',
  buildVersion: 32,
  patchVersion: 32,
  selection: wanted,
  preset: GeocoderPreset.Cities,
};
const serving = {
  stamp,
  path: '/seed',
  name: 'bundled-2026-12-02',
  bytes: 42,
  dataBytes: 19,
  source: 'bundled' as const,
};
const disk = { staging: 10, intermediate: 0, transport: 2, searchScratch: 4, total: 16, shortfall: 0 };
const patch: geocoder.UpdatePlan = {
  kind: 'patch',
  disk,
  dates: [latest.latest],
  dirs: ['test/admin'],
  bytes: 12,
  patches: [{ date: latest.latest, path: 'test/admin/patch.gcpatch', bytes: 12, sha256: 'abc' }],
};
const fresh: geocoder.UpdatePlan = { kind: 'fresh', reason: 'selection', bytes: 42, disk };

export const geocoderDatasetStub = { wanted, latest, manifest, stamp, serving, disk, patch, fresh };
