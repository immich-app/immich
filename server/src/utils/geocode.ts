import { geocoder } from '@immich/native-core';
import { camelCase } from 'lodash-es';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { StorageCore } from 'src/cores/storage.core.js';
import type { SystemConfig } from 'src/dtos/config.dto.js';
import type { AssetLocationDto, GeocodeAnswerDto } from 'src/dtos/location.dto.js';
import { GeocodeLandmarkSourceSchema, GeocoderPresetSchema, JobName } from 'src/enum.js';
import type { ConfigRepository } from 'src/repositories/config.repository.js';
import type { CryptoRepository } from 'src/repositories/crypto.repository.js';
import type { GeocoderConfig } from 'src/repositories/geocoder-mirror.repository.js';
import type { GeocoderRepository } from 'src/repositories/geocoder.repository.js';
import type { GeocodingTarget, JobItem } from 'src/types.js';
import { asDateString } from 'src/utils/date.js';

const addressColumns = {
  landmark: 'geocodeAddressLandmark',
  house_number: 'geocodeAddressHouseNumber',
  road: 'geocodeAddressRoad',
  city: 'geocodeAddressCity',
  town: 'geocodeAddressTown',
  village: 'geocodeAddressVillage',
  hamlet: 'geocodeAddressHamlet',
  municipality: 'geocodeAddressMunicipality',
  state: 'geocodeAddressState',
  province: 'geocodeAddressProvince',
  region: 'geocodeAddressRegion',
  state_district: 'geocodeAddressStateDistrict',
  county: 'geocodeAddressCounty',
  district: 'geocodeAddressDistrict',
  borough: 'geocodeAddressBorough',
  suburb: 'geocodeAddressSuburb',
  quarter: 'geocodeAddressQuarter',
  city_district: 'geocodeAddressCityDistrict',
  neighbourhood: 'geocodeAddressNeighbourhood',
  city_block: 'geocodeAddressCityBlock',
  locality: 'geocodeAddressLocality',
  isolated_dwelling: 'geocodeAddressIsolatedDwelling',
  farm: 'geocodeAddressFarm',
  square: 'geocodeAddressSquare',
  postcode: 'geocodeAddressPostcode',
  postal_city: 'geocodeAddressPostalCity',
  country: 'geocodeAddressCountry',
  country_code: 'geocodeAddressCountryCode',
} as const satisfies Record<keyof NonNullable<geocoder.ReverseAnswer['address']>, string>;

type AddressColumn = (typeof addressColumns)[keyof typeof addressColumns];
type GeoPoint = { latitude: number; longitude: number };
export const selectionFingerprint = (selection: geocoder.Selection) =>
  createHash('sha256')
    .update(JSON.stringify(selection, Object.keys(selection).sort()))
    .digest('hex');

export const geocoderInstallKey = (config: GeocoderConfig, cryptoRepository: CryptoRepository) =>
  cryptoRepository.hashSha256(JSON.stringify(config)).toString('hex');

export const asGeocoderConfig = ({ enabled, geocoder }: SystemConfig['reverseGeocoding']): GeocoderConfig => ({
  ...geocoder,
  enabled,
});

export function geocoderPaths(configRepository: ConfigRepository) {
  const { storage, resourcePaths } = configRepository.getEnv();
  return {
    root: storage.geocoderLocation ?? join(StorageCore.getMediaLocation(), 'geocoder'),
    seed: resourcePaths.geocoderSeed,
  };
}

export async function cachedGeocoderManifest(geocoderRepository: GeocoderRepository, root: string, mirror: string) {
  const cached = await geocoderRepository.cachedManifest(root);
  return cached?.mirror === mirror ? cached.manifest : null;
}

export const asGeocodingTarget = ({ preset, selection }: geocoder.Stamp): GeocodingTarget => ({
  preset,
  selection: selectionFingerprint(selection),
});

export const isSameGeocodingTarget = (
  target: GeocodingTarget,
  { preset, selection }: { preset: string | null; selection: string | null },
) => target.preset === preset && target.selection === selection;

type GeocodingReadiness =
  { target: GeocodingTarget; reason?: undefined } | { target?: undefined; reason: 'disabled' | 'not-ready' };

export async function geocodingTarget(
  geocoderRepository: GeocoderRepository,
  configRepository: ConfigRepository,
  config: SystemConfig['reverseGeocoding'],
): Promise<GeocodingReadiness> {
  if (!config.enabled) {
    return { reason: 'disabled' };
  }
  const serving = geocoderRepository.serving();
  if (!serving) {
    return { reason: 'not-ready' };
  }
  const manifest = await cachedGeocoderManifest(
    geocoderRepository,
    geocoderPaths(configRepository).root,
    config.geocoder.mirrorUrl,
  );
  return geocoderRepository.matchesStamp(config.geocoder, serving.stamp, manifest)
    ? { target: asGeocodingTarget(serving.stamp) }
    : { reason: 'not-ready' };
}

export async function geocoderCheckJob(
  geocoderRepository: GeocoderRepository,
  configRepository: ConfigRepository,
  cryptoRepository: CryptoRepository,
  config: SystemConfig['reverseGeocoding'],
): Promise<JobItem> {
  const { target } = await geocodingTarget(geocoderRepository, configRepository, config).catch(() => ({
    target: undefined,
  }));
  return target
    ? { name: JobName.GeocoderUpdate }
    : {
        name: JobName.GeocoderInstall,
        data: { selectionKey: geocoderInstallKey(asGeocoderConfig(config), cryptoRepository) },
      };
}

export function mapGeocode(answer: geocoder.ReverseAnswer, stamp: geocoder.Stamp | null) {
  const line = stamp ? geocoder.immichLine(answer) : null;
  const address = {} as Record<AddressColumn, string | null>;
  for (const [key, column] of Object.entries(addressColumns)) {
    address[column] = answer.address?.[key as keyof typeof addressColumns] ?? null;
  }
  return {
    city: line?.city ?? null,
    state: line?.state ?? null,
    country: line?.country ?? null,
    geocodeLicence: answer.licence ?? null,
    geocodeDisplayName: answer.display_name ?? null,
    ...address,
    geocodePlaceNames: answer.places?.map(({ name }) => name) ?? null,
    geocodePlaceCategories: answer.places?.map(({ category }) => category) ?? null,
    geocodePlaceDistancesM: answer.places?.map(({ distance_m }) => distance_m) ?? null,
    geocodeWaterName: answer.water?.name ?? null,
    geocodeWaterClass: answer.water?.class ?? null,
    geocodeWaterType: answer.water?.type ?? null,
    geocodeWaterLandmark: answer.water?.landmark ?? null,
    geocodeIslandName: answer.island?.name ?? null,
    geocodeIslandClass: answer.island?.class ?? null,
    geocodeIslandType: answer.island?.type ?? null,
    geocodeIslandLandmark: answer.island?.landmark ?? null,
    geocodeCountryCode: line?.countryCode ?? null,
    geocodeLandmark: line?.landmark ?? null,
    geocodeLandmarkSource: line?.landmarkSource ?? null,
    geocodePreset: stamp?.preset ?? null,
    geocodeSelection: stamp && selectionFingerprint(stamp.selection),
    geocodeDatasetBuild: stamp?.buildDate ?? null,
    geocodeDatasetVersion: stamp?.buildVersion ?? null,
  };
}

export const emptyLocation = mapGeocode({}, null);
export type LocationColumns = typeof emptyLocation;
export type GeocodeKey = Extract<keyof LocationColumns, `geocode${string}`>;
export const geocodeKeys = Object.keys(emptyLocation).filter((key): key is GeocodeKey => key.startsWith('geocode'));

type StoredLocation = Omit<LocationColumns, 'geocodeDatasetBuild' | 'geocodeLandmarkSource'> & {
  geocodeDatasetBuild: Date | string | null;
  geocodeLandmarkSource: string | null;
};

const isStoredLocation = (row: Partial<StoredLocation>): row is StoredLocation => !!row.geocodeDatasetBuild;

export function mapStoredLocation(row: Partial<StoredLocation>): AssetLocationDto | undefined {
  if (!isStoredLocation(row)) {
    return;
  }
  const answer: GeocodeAnswerDto = {};
  if (row.geocodeLicence !== null) {
    answer.licence = row.geocodeLicence;
    answer.address = Object.fromEntries(
      Object.entries(addressColumns).flatMap(([key, column]) =>
        row[column] === null ? [] : [[camelCase(key), row[column]]],
      ),
    );
  }
  if (row.geocodeDisplayName !== null) {
    answer.displayName = row.geocodeDisplayName;
  }
  if (row.geocodePlaceNames) {
    answer.places = row.geocodePlaceNames.map((name, i) => ({
      name,
      category: row.geocodePlaceCategories![i],
      distanceM: row.geocodePlaceDistancesM![i],
    }));
  }
  for (const [key, prefix] of [
    ['water', 'geocodeWater'],
    ['island', 'geocodeIsland'],
  ] as const) {
    const name = row[`${prefix}Name`];
    if (name === null) {
      continue;
    }
    const landmark = row[`${prefix}Landmark`];
    answer[key] = {
      name,
      class: row[`${prefix}Class`]!,
      type: row[`${prefix}Type`]!,
      ...(landmark !== null && { landmark }),
    };
  }
  return {
    answer,
    countryCode: row.geocodeCountryCode,
    landmark: row.geocodeLandmark,
    landmarkSource: GeocodeLandmarkSourceSchema.safeParse(row.geocodeLandmarkSource).data ?? null,
    preset: GeocoderPresetSchema.safeParse(row.geocodePreset).data ?? null,
    datasetBuild: asDateString(row.geocodeDatasetBuild)!,
    datasetVersion: row.geocodeDatasetVersion!,
  };
}

export async function resolveLocation(geocoderRepository: GeocoderRepository, { latitude, longitude }: GeoPoint) {
  const lookup = await geocoderRepository.reverse(latitude, longitude);
  return lookup ? mapGeocode(lookup.answer, lookup.stamp) : null;
}
