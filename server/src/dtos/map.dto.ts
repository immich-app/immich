import { createZodDto } from '@immich/nestjs-standard-schema/zod';
import z from 'zod';
import { HistoryBuilder } from 'src/decorators.js';
import { isoDatetimeToDate, latitudeSchema, longitudeSchema, stringToBool } from 'src/validation.js';

export class MapReverseGeocodeDto extends createZodDto({
  lat: z.coerce.number().meta({ format: 'double' }).pipe(latitudeSchema).describe('Latitude (-90 to 90)'),
  lon: z.coerce.number().meta({ format: 'double' }).pipe(longitudeSchema).describe('Longitude (-180 to 180)'),
}) {}

export class MapReverseGeocodeResponseDto extends createZodDto({
  landmark: z
    .string()
    .nullish()
    .describe('Landmark on the location line')
    .meta(new HistoryBuilder().added('v3.5.0').alpha('v3.5.0').getExtensions()),
  displayName: z
    .string()
    .nullish()
    .describe('Full display address')
    .meta(new HistoryBuilder().added('v3.5.0').alpha('v3.5.0').getExtensions()),
  city: z.string().nullable().describe('City name'),
  state: z.string().nullable().describe('State/Province name'),
  country: z.string().nullable().describe('Country name'),
}) {}

export class MapMarkerDto extends createZodDto({
  isArchived: stringToBool.optional().describe('Filter by archived status'),
  isFavorite: stringToBool.optional().describe('Filter by favorite status'),
  fileCreatedAfter: isoDatetimeToDate.optional().describe('Filter assets created after this date'),
  fileCreatedBefore: isoDatetimeToDate.optional().describe('Filter assets created before this date'),
  withPartners: stringToBool.optional().describe('Include partner assets'),
  withSharedAlbums: stringToBool.optional().describe('Include shared album assets'),
}) {}

export class MapMarkerResponseDto extends createZodDto({
  id: z.uuidv4().describe('Asset ID'),
  lat: z.number().meta({ format: 'double' }).describe('Latitude'),
  lon: z.number().meta({ format: 'double' }).describe('Longitude'),
  city: z.string().nullable().describe('City name'),
  state: z.string().nullable().describe('State/Province name'),
  country: z.string().nullable().describe('Country name'),
  landmark: z
    .string()
    .optional()
    .describe('Landmark on the location line, when the geocoder named one')
    .meta(new HistoryBuilder().added('v3.5.0').alpha('v3.5.0').getExtensions()),
}) {}

export const mapMarker = ({
  landmark,
  ...marker
}: Omit<MapMarkerResponseDto, 'landmark'> & { landmark: string | null }): MapMarkerResponseDto =>
  landmark === null ? marker : { ...marker, landmark };
