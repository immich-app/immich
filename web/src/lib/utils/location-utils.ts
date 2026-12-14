import type {
  AssetLocationDto,
  GeoSummaryLandmarkDto,
  GeocodeAddressDto,
  MetadataSearchDto,
  PlacesResponseDto,
} from '@immich/sdk';
import { omitBy } from 'lodash-es';
import { t } from 'svelte-i18n';
import { derived } from 'svelte/store';

const subCityAddressKeys = [
  'houseNumber',
  'road',
  'square',
  'suburb',
  'quarter',
  'neighbourhood',
  'cityBlock',
  'cityDistrict',
  'borough',
  'locality',
  'isolatedDwelling',
  'farm',
] as const satisfies (keyof GeocodeAddressDto)[];

type LocationLine = {
  landmark?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
};

export const getFullAddress = ({ answer }: AssetLocationDto) =>
  answer.displayName && subCityAddressKeys.some((key) => answer.address?.[key]) ? answer.displayName : undefined;

export const formatLocationLine = ({ landmark, city, state, country }: LocationLine) =>
  [landmark, city, state, country].filter(Boolean).join(', ');

export const formatPlaceLabel = ({ name, admin1name, admin2name, country }: PlacesResponseDto) =>
  [...new Set([name, admin2name, admin1name, country].filter(Boolean))].join(', ');

export const getMarkerAltText = derived(t, ($t) => ({ landmark, city, country }: LocationLine) => {
  if (landmark) {
    return $t('map_marker_for_image_at_landmark', { values: { landmark } });
  }

  return city && country ? $t('map_marker_for_image', { values: { city, country } }) : $t('map_marker_with_image');
});

type Place = Omit<LocationLine, 'landmark'>;

export const getPlaceSearch = ({ country, state, city }: Place): MetadataSearchDto =>
  omitBy({ country, state, city }, (value) => value === undefined);

export const getLandmarkKey = ({ countryCode, state, city, landmark }: GeoSummaryLandmarkDto) =>
  JSON.stringify([countryCode, state, city, landmark]);
