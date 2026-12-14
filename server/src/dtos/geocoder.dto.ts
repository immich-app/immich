import type { geocoder } from '@immich/native-core';
import { createZodDto } from '@immich/nestjs-standard-schema/zod';
import z from 'zod';
import { GEOCODER_PROGRESS_EXPIRY } from 'src/constants.js';
import { GeocoderCustomizeSchema } from 'src/dtos/config.dto.js';
import {
  GeocoderPhase,
  GeocoderPhaseSchema,
  GeocoderPlaceSearchSchema,
  GeocoderPresetSchema,
  GeocoderUpdatesSchema,
  SystemMetadataKey,
  type GeocoderPlaceSearch,
} from 'src/enum.js';
import type { ServingGeneration } from 'src/repositories/geocoder.repository.js';
import type { SystemMetadata } from 'src/types.js';
import { stringToBool } from 'src/validation.js';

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

const selectionPart = selection
  .partial()
  .describe('Options of a dataset selection')
  .meta({ id: 'GeocoderSelectionPartDto' });

const geocodeRequest = z
  .object({
    requestId: z.uuidv4().describe('Request ID that deduplicates repeated submissions'),
    preset: GeocoderPresetSchema,
    requestedAt: z.iso.datetime().describe('When the request was recorded'),
  })
  .describe('Re-geocode request that waits for its dataset')
  .meta({ id: 'GeocodeRequestDto' });

export class GeocoderDownloadCancelDto extends createZodDto(
  z
    .object({ lastCheck: z.iso.datetime().describe('Start of the check whose download should stop') })
    .meta({ id: 'GeocoderDownloadCancelDto' }),
) {}

export class GeocoderStatusResponseDto extends createZodDto({
  enabled: z.boolean().describe('Whether this worker serves geocoder data'),
  installQueued: z.boolean().optional().describe('Whether the configured dataset has an outstanding install job'),
  desiredSelection: selection.nullable().describe('Requested selection, when it can be resolved'),
  desiredPreset: GeocoderPresetSchema,
  serving: z
    .object({
      name: z.string().describe('Serving generation identifier'),
      source: z.enum(['bundled', 'live']).describe('Origin of the serving generation').meta({ id: 'GeocoderSource' }),
      buildDate: z.iso.date().describe('Dataset publication date'),
      preset: GeocoderPresetSchema.nullable().describe('Serving preset, or null for an unrecognized publisher preset'),
      selection,
      custom: z.boolean().describe('Whether the serving selection differs from its preset defaults'),
      bytes: z.int().describe('Uncompressed dataset size in bytes'),
    })
    .meta({ id: 'GeocoderGenerationDto' })
    .nullable()
    .describe('Generation currently open on this worker'),
  networkFilesystem: z.boolean().describe('Whether the dataset is on a network filesystem'),
  placeSearch: GeocoderPlaceSearchSchema.describe('Whether place search answers on this worker'),
  download: z
    .object({
      preset: GeocoderPresetSchema,
      custom: z.boolean().optional().describe('Whether this download uses customized dataset options'),
      downloadedBytes: z.int().nonnegative().optional().describe('Compressed bytes received'),
      totalBytes: z.int().nonnegative().optional().describe('Compressed bytes in the download'),
      remainingSeconds: z
        .int()
        .nonnegative()
        .optional()
        .describe('Estimated seconds remaining at the observed transfer rate'),
      percent: z.int().min(0).max(100).describe('Percentage of compressed dataset bytes received'),
    })
    .optional()
    .describe('Current dataset download'),
  phase: GeocoderPhaseSchema.optional().describe('Latest dataset job phase'),
  lastCheck: z.iso.datetime().optional().describe('Start of the latest update check'),
  lastAudit: z.iso.datetime().optional().describe('Start of the latest completed integrity audit'),
  badGeneration: z.string().optional().describe('Generation quarantined after an integrity failure'),
  requiredBytes: z.int().optional().describe('Bytes required to stage the update'),
  shortfall: z.int().optional().describe('Additional free bytes required to stage the update'),
  selectionUnpublished: z
    .boolean()
    .optional()
    .describe('Whether the latest check failed because the mirror publishes no dataset for the configured options'),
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

export class GeocoderLegacyCountResponseDto extends createZodDto({
  count: z.int().nonnegative().describe('Assets with GPS and place names from GeoNames'),
}) {}

export class GeocoderPresetsQueryDto extends createZodDto(
  z.object({
    updates: GeocoderUpdatesSchema.optional().describe('Preview the dataset catalog with this update setting'),
    refreshNightly: stringToBool.optional().describe('Retry missing nightly download sizes immediately'),
    includeNightly: stringToBool.optional().describe('Include recent nightly download sizes (default true)'),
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
        precisionMeters: z
          .number()
          .meta({ format: 'double' })
          .nonnegative()
          .optional()
          .describe('Boundary precision in meters'),
        count: z.int().nonnegative().optional().describe('Number of features published for this axis value'),
        countByRegion: z
          .record(z.string(), z.int().nonnegative())
          .optional()
          .describe('Number of features published for this axis value in each region'),
        label: z.string().describe('Label from the dataset catalog'),
      })
      .meta({ id: 'GeocoderAxisValueDto' }),
  )
  .describe('Values offered for this axis');

const updateRange = z.array(z.int().nonnegative()).length(2).describe('Low and high update times in seconds');
export const updateEstimatesSchema = z.object({ ssd_seconds: updateRange, hdd_seconds: updateRange });

export class GeocoderPresetsResponseDto extends createZodDto(
  z
    .object({
      seedDiskBytes: z
        .int()
        .nullable()
        .optional()
        .describe('Disk space occupied by bundled Cities and its search index'),
      freeBytes: z.int().nullable().describe('Estimated free space on the dataset volume'),
      catalogDate: z.iso.date().nullable().describe('Build date of the dataset catalog'),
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
            updateBytesPending: z
              .boolean()
              .describe('Whether the free bytes the next update of the serving dataset needs are still being sized'),
            recommendedMemoryBytes: z
              .int()
              .nonnegative()
              .optional()
              .describe('Free memory recommended by the publisher for this selection'),
            nightlyBytes: z.int().nullable().describe('Download for the most recent single patch update'),
            updateSeconds: z
              .object({ ssd: updateRange, hdd: updateRange })
              .meta({ id: 'GeocoderUpdateSecondsDto' })
              .nullable()
              .describe('Measured update times for this preset'),
            error: z.string().optional().describe('Why this selection cannot be installed'),
            custom: z
              .boolean()
              .describe('Whether picking this preset is a Custom selection, because the config file sets an option'),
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
      constraints: z
        .array(
          z
            .object({
              when: selectionPart.describe('Options that bring the rule in'),
              requires: selectionPart.describe('Options the rule then requires'),
            })
            .meta({ id: 'GeocoderConstraintDto' }),
        )
        .describe('Rules of the dataset catalog on which options go together'),
    })
    .meta({ id: 'GeocoderPresetsResponseDto' }),
) {}

export function mapSelection({ poi_tier: poiTier, region, mode, quality, names, water }: geocoder.Selection) {
  return { region, mode, quality, poiTier, water, names };
}

/** Some options of a selection by the names Immich uses, leaving out those it doesn't name. */
export const mapSelectionPart = (part: Partial<geocoder.Selection> = {}) =>
  Object.fromEntries(
    Object.entries(mapSelection(part as geocoder.Selection)).filter(([, value]) => value !== undefined),
  ) as Partial<ReturnType<typeof mapSelection>>;

export function mapGeocoderStatus(
  config: Pick<GeocoderStatusResponseDto, 'enabled' | 'desiredPreset' | 'credits' | 'geocodeRequest' | 'installQueued'>,
  desired: geocoder.Selection | null,
  serving: (ServingGeneration & { custom: boolean }) | null,
  state: SystemMetadata[SystemMetadataKey.GeocoderState] | null,
  networkFilesystem: boolean,
  placeSearch: GeocoderPlaceSearch,
  error?: string,
): GeocoderStatusResponseDto {
  const stale =
    state?.phase === GeocoderPhase.Downloading &&
    (!state.heartbeatAt || Date.now() - state.heartbeatAt > GEOCODER_PROGRESS_EXPIRY);
  const phase = stale ? undefined : state?.phase;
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
      custom: serving.custom,
    },
    networkFilesystem,
    placeSearch,
    error,
    phase,
    download: phase === GeocoderPhase.Downloading ? state?.download : undefined,
    lastAudit: state?.lastAudit,
    lastCheck: state?.lastCheck,
    requiredBytes: state?.requiredBytes,
    shortfall: state?.shortfall,
    selectionUnpublished: state?.selectionUnpublished,
    badGeneration: state?.badGeneration,
  };
}
