import type { geocoder } from '@immich/native-core';
import { createZodDto } from '@immich/nestjs-standard-schema/zod';
import z from 'zod';
import { GeocoderPhaseSchema, GeocoderPresetSchema, SystemMetadataKey } from 'src/enum.js';
import type { ServingGeneration } from 'src/repositories/geocoder.repository.js';
import type { SystemMetadata } from 'src/types.js';

const selection = z
  .object({
    region: z.string().describe('Region identifier'),
    mode: z.string().describe('Coverage mode'),
    quality: z.string().describe('Geometry precision'),
    poiTier: z.string().describe('Point of interest tier'),
    water: z.string().describe('Water coverage'),
    names: z.string().describe('Place name coverage'),
  })
  .describe('Resolved dataset selection')
  .meta({ id: 'GeocoderSelectionDto' });

export class GeocoderStatusResponseDto extends createZodDto({
  enabled: z.boolean().describe('Whether this worker serves geocoder data'),
  desiredSelection: selection.nullable().describe('Requested selection, when it can be resolved'),
  desiredPreset: GeocoderPresetSchema,
  serving: z
    .object({
      name: z.string().describe('Serving generation identifier'),
      source: z.enum(['bundled', 'live']).describe('Origin of the serving generation').meta({ id: 'GeocoderSource' }),
      buildDate: z.iso.date().describe('Dataset publication date'),
      preset: GeocoderPresetSchema.nullable().describe('Serving preset, or null for an unrecognized publisher preset'),
      selection,
      bytes: z.int().describe('Uncompressed dataset size in bytes'),
    })
    .meta({ id: 'GeocoderGenerationDto' })
    .nullable()
    .describe('Generation currently open on this worker'),
  networkFilesystem: z.boolean().describe('Whether the dataset is on a network filesystem'),
  phase: GeocoderPhaseSchema.optional().describe('Latest dataset job phase'),
  lastCheck: z.iso.datetime().optional().describe('Start of the latest update check'),
  lastAudit: z.iso.datetime().optional().describe('Start of the latest completed integrity audit'),
  badGeneration: z.string().optional().describe('Generation quarantined after an integrity failure'),
  requiredBytes: z.int().optional().describe('Bytes required to stage the update'),
  shortfall: z.int().optional().describe('Additional free bytes required to stage the update'),
  error: z.string().optional().describe('Dataset error or filesystem warning'),
}) {}

function mapSelection({ poi_tier: poiTier, region, mode, quality, names, water }: geocoder.Selection) {
  return { region, mode, quality, poiTier, water, names };
}

export function mapGeocoderStatus(
  config: Pick<GeocoderStatusResponseDto, 'enabled' | 'desiredPreset'>,
  desired: geocoder.Selection | null,
  serving: ServingGeneration | null,
  state: SystemMetadata[SystemMetadataKey.GeocoderState] | null,
  networkFilesystem: boolean,
  error?: string,
): GeocoderStatusResponseDto {
  return {
    ...config,
    desiredSelection: desired && mapSelection(desired),
    serving: serving && {
      name: serving.name,
      source: serving.source,
      bytes: serving.bytes,
      buildDate: serving.stamp.buildDate,
      preset: GeocoderPresetSchema.safeParse(serving.stamp.preset).data ?? null,
      selection: mapSelection(serving.stamp.selection),
    },
    networkFilesystem,
    error,
    phase: state?.phase,
    lastAudit: state?.lastAudit,
    lastCheck: state?.lastCheck,
    requiredBytes: state?.requiredBytes,
    shortfall: state?.shortfall,
    badGeneration: state?.badGeneration,
  };
}
