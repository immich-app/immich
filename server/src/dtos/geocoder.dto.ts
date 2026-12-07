import type { geocoder } from '@immich/native-core';
import { createZodDto } from '@immich/nestjs-standard-schema/zod';
import z from 'zod';
import { GeocoderCustomizeSchema } from 'src/dtos/config.dto.js';
import {
  GeocoderPhaseSchema,
  GeocoderPlaceSearchSchema,
  GeocoderPresetSchema,
  SystemMetadataKey,
  type GeocoderPlaceSearch,
} from 'src/enum.js';
import type { ServingGeneration } from 'src/repositories/geocoder.repository.js';
import type { SystemMetadata } from 'src/types.js';

export const GeocoderCreditSchema = z
  .object({
    id: z.string().describe('Source identifier'),
    text: z.string().describe('Attribution text'),
    url: z.string().describe('Source URL'),
    licence: z.string().describe('Licence name'),
    licenceUrl: z.string().optional().describe('Licence URL'),
    notices: z.array(z.string()).describe('Notices the licence requires'),
  })
  .describe('Data source credit')
  .meta({ id: 'GeocoderCreditDto' });

export const mapGeocoderCredit = ({ id, text, url, licence, licence_url, notices }: geocoder.DataCredit) => ({
  id,
  text,
  url,
  licence,
  licenceUrl: licence_url,
  notices: notices ?? [],
});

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

const geocodeRequest = z
  .object({
    requestId: z.uuidv4().describe('Request ID that deduplicates repeated submissions'),
    preset: GeocoderPresetSchema,
    requestedAt: z.iso.datetime().describe('When the request was recorded'),
  })
  .describe('Re-geocode request that waits for its dataset')
  .meta({ id: 'GeocodeRequestDto' });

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
  placeSearch: GeocoderPlaceSearchSchema.describe('Whether place search answers on this worker'),
  phase: GeocoderPhaseSchema.optional().describe('Latest dataset job phase'),
  lastCheck: z.iso.datetime().optional().describe('Start of the latest update check'),
  lastAudit: z.iso.datetime().optional().describe('Start of the latest completed integrity audit'),
  badGeneration: z.string().optional().describe('Generation quarantined after an integrity failure'),
  requiredBytes: z.int().optional().describe('Bytes required to stage the update'),
  shortfall: z.int().optional().describe('Additional free bytes required to stage the update'),
  error: z.string().optional().describe('Dataset error or filesystem warning'),
  credits: z.array(GeocoderCreditSchema).describe('Credits for the serving dataset'),
  geocodeRequest: geocodeRequest.optional().describe('Re-geocode request waiting for the selected dataset'),
}) {}

export class GeocodeRequestCreateDto extends createZodDto(
  z
    .object({
      requestId: z.uuidv4().describe('Request ID that deduplicates repeated submissions'),
      preset: GeocoderPresetSchema,
      customize: GeocoderCustomizeSchema,
    })
    .meta({ id: 'GeocodeRequestCreateDto' }),
) {}

export class GeocodeRequestResponseDto extends createZodDto(
  z
    .object({
      requestId: z.uuidv4().describe('Request ID'),
      queued: z.boolean().describe('Whether the run started, or waits for the selected dataset to be ready'),
    })
    .meta({ id: 'GeocodeRequestResponseDto' }),
) {}

const override = (description: string) => z.string().min(1).optional().describe(description);

export class GeocoderPresetsQueryDto extends createZodDto(
  z.object({
    region: override('Region override'),
    mode: override('Coverage override'),
    quality: override('Precision override'),
    poiTier: override('POI tier override'),
    water: override('Water override'),
    names: override('Names override'),
  }),
) {}

const axisValues = z
  .array(
    z
      .object({
        value: z.string().describe('Axis value'),
        label: z.string().describe('Label from the dataset catalog'),
      })
      .meta({ id: 'GeocoderAxisValueDto' }),
  )
  .describe('Values offered for this axis');

export class GeocoderPresetsResponseDto extends createZodDto(
  z
    .object({
      catalogDate: z.iso.date().nullable().describe('Build date of the cached dataset catalog'),
      seedDate: z.iso.date().nullable().describe('Build date of the bundled dataset'),
      presets: z.array(
        z
          .object({
            preset: GeocoderPresetSchema,
            available: z.boolean().describe('Whether the dataset catalog offers this preset'),
            bundled: z.boolean().describe('Whether the bundled dataset holds this selection'),
            selection: selection.nullable().describe('Selection with the overrides applied'),
            downloadBytes: z.int().nullable().describe('Bytes a full install downloads'),
            diskBytes: z.int().nullable().describe('Bytes the installed dataset uses, including search'),
            updateBytes: z.int().nullable().describe('Free bytes a full install needs while the current data serves'),
            error: z.string().optional().describe('Why this selection cannot be installed'),
          })
          .meta({ id: 'GeocoderPresetDto' }),
      ),
      axes: z
        .object({
          region: axisValues,
          mode: axisValues,
          quality: axisValues,
          poiTier: axisValues,
          water: axisValues,
          names: axisValues,
        })
        .describe('Customise values the catalog offers')
        .meta({ id: 'GeocoderAxesDto' }),
    })
    .meta({ id: 'GeocoderPresetsResponseDto' }),
) {}

export function mapSelection({ poi_tier: poiTier, region, mode, quality, names, water }: geocoder.Selection) {
  return { region, mode, quality, poiTier, water, names };
}

export function mapGeocoderStatus(
  config: Pick<GeocoderStatusResponseDto, 'enabled' | 'desiredPreset' | 'credits' | 'geocodeRequest'>,
  desired: geocoder.Selection | null,
  serving: ServingGeneration | null,
  state: SystemMetadata[SystemMetadataKey.GeocoderState] | null,
  networkFilesystem: boolean,
  placeSearch: GeocoderPlaceSearch,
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
    placeSearch,
    error,
    phase: state?.phase,
    lastAudit: state?.lastAudit,
    lastCheck: state?.lastCheck,
    requiredBytes: state?.requiredBytes,
    shortfall: state?.shortfall,
    badGeneration: state?.badGeneration,
  };
}
