import type {
  AssetLocationDto,
  GeoSummaryLandmarkDto,
  GeocodeAddressDto,
  MapReverseGeocodeResponseDto,
  MetadataSearchDto,
} from '@immich/sdk';
import { omitBy } from 'lodash-es';
import { t } from 'svelte-i18n';
import { derived } from 'svelte/store';

const addressDetailKeys = [
  'houseNumber',
  'road',
  'square',
  'postcode',
  'suburb',
  'quarter',
  'neighbourhood',
  'cityBlock',
  'cityDistrict',
  'borough',
  'district',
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
  answer.displayName && addressDetailKeys.some((key) => answer.address?.[key]) ? answer.displayName : undefined;

export const formatLocationLine = ({ landmark, city, state, country }: LocationLine) =>
  [landmark, city, state, country].filter(Boolean).join(', ');

export const getMarkerAltText = derived(t, ($t) => ({ landmark, city, country }: LocationLine) => {
  if (landmark) {
    return $t('map_marker_for_image_at_landmark', { values: { landmark } });
  }

  return city && country ? $t('map_marker_for_image', { values: { city, country } }) : $t('map_marker_with_image');
});

type Place = Omit<LocationLine, 'landmark'>;

export const getPlaceSearch = ({ country, state, city }: Place): MetadataSearchDto =>
  omitBy({ country, state, city }, (value) => value === null || value === undefined);

export const isGeocoderAnswer = ({ landmark, displayName }: MapReverseGeocodeResponseDto) =>
  landmark !== undefined || displayName !== undefined;

export const getLandmarkKey = ({ countryCode, state, city, landmark }: GeoSummaryLandmarkDto) =>
  JSON.stringify([countryCode, state, city, landmark]);
