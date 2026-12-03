import { createZodDto } from '@immich/nestjs-standard-schema/zod';
import z from 'zod';

const selection = z
  .object({
    region: z.string(),
    mode: z.string(),
    quality: z.string(),
    poi_tier: z.string(),
    water: z.string(),
    names: z.string(),
  })
  .meta({ id: 'GeocoderSelectionDto' });

export class GeocoderStatusResponseDto extends createZodDto({
  enabled: z.boolean(),
  desiredSelection: selection.nullable(),
  desiredPreset: z.string(),
  serving: z
    .object({
      name: z.string(),
      source: z.enum(['bundled', 'live']).meta({ id: 'GeocoderSource' }),
      buildDate: z.string(),
      preset: z.string(),
      selection,
      bytes: z.int(),
    })
    .meta({ id: 'GeocoderGenerationDto' })
    .nullable(),
  networkFilesystem: z.boolean(),
  phase: z.string().optional(),
  lastCheck: z.string().optional(),
  lastAudit: z.string().optional(),
  badGeneration: z.string().optional(),
  requiredBytes: z.int().optional(),
  shortfall: z.int().optional(),
  error: z.string().optional(),
}) {}
