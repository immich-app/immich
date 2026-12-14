import {
  GeocoderPhase,
  type AdminConfigGeocoderCustomizeDto,
  type AdminConfigGeocoderDto,
  type GeocoderPresetDto,
  type GeocoderStatusResponseDto,
} from '@immich/sdk';
import { isEqual } from 'lodash-es';
import type { Translations } from 'svelte-i18n';

export const geocoderPhaseText: Record<GeocoderPhase, Translations> = {
  [GeocoderPhase.Checking]: 'admin.geocoder_phase_checking',
  [GeocoderPhase.Downloading]: 'admin.geocoder_phase_downloading',
  [GeocoderPhase.Patching]: 'admin.geocoder_phase_patching',
  [GeocoderPhase.Verifying]: 'admin.geocoder_phase_verifying',
  [GeocoderPhase.Ready]: 'admin.geocoder_phase_ready',
  [GeocoderPhase.Error]: 'admin.geocoder_phase_error',
};

const updatingPhases = new Set<GeocoderPhase>([
  GeocoderPhase.Checking,
  GeocoderPhase.Downloading,
  GeocoderPhase.Patching,
  GeocoderPhase.Verifying,
]);

export const isGeocoderUpdating = ({ phase }: Pick<GeocoderStatusResponseDto, 'phase'>) =>
  !!phase && updatingPhases.has(phase);

export const isGeocoderInstalling = ({
  serving,
  desiredPreset,
  desiredSelection,
}: Pick<GeocoderStatusResponseDto, 'serving' | 'desiredPreset' | 'desiredSelection'>) =>
  !!serving &&
  (serving.preset !== desiredPreset || (!!desiredSelection && !isEqual(desiredSelection, serving.selection)));

export const emptyGeocoderCustomize: AdminConfigGeocoderCustomizeDto = {
  region: null,
  mode: null,
  quality: null,
  poiTier: null,
  water: null,
  names: null,
};

export const getGeocoderOverrides = ({ customize }: Pick<AdminConfigGeocoderDto, 'customize'>) =>
  Object.fromEntries(Object.entries(customize).filter(([, value]) => value !== null)) as Partial<
    Record<keyof AdminConfigGeocoderDto['customize'], string>
  >;

type GeocoderAxis = keyof AdminConfigGeocoderDto['customize'];

export const isCustomDataset = (
  { preset, customize }: Pick<AdminConfigGeocoderDto, 'preset' | 'customize'>,
  catalog: { presets: Pick<GeocoderPresetDto, 'preset' | 'custom'>[] } | undefined,
  isLocked: (axis: GeocoderAxis) => boolean,
) =>
  (Object.keys(customize) as GeocoderAxis[]).some((axis) => customize[axis] !== null && !isLocked(axis)) ||
  !!catalog?.presets.find((card) => card.preset === preset)?.custom;

export const getGeocoderMirror = (mirrorUrl: string) => {
  let url: URL;
  try {
    url = new URL(mirrorUrl);
  } catch {
    return { address: mirrorUrl, isLocal: false };
  }

  const isLocal = url.protocol === 'file:';
  return { address: (!isLocal && url.host) || mirrorUrl, isLocal };
};

const uuidVersionByte = 6;
const uuidVariantByte = 8;

export const newRequestId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[uuidVersionByte] = (bytes[uuidVersionByte] & 0x0f) | 0x40;
  bytes[uuidVariantByte] = (bytes[uuidVariantByte] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
};
