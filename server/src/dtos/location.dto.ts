import z from 'zod';
import { GeocodeLandmarkSourceSchema, GeocoderPresetSchema } from 'src/enum.js';

const GeocodeFeatureSchema = z
  .object({
    name: z.string().describe('Feature name'),
    class: z.string().describe('OpenStreetMap key of the feature'),
    type: z.string().describe('OpenStreetMap value of the feature'),
    landmark: z.boolean().optional().describe('Whether the feature can name the location'),
  })
  .describe('Water or island feature containing the point')
  .meta({ id: 'GeocodeFeatureDto' });

export const GeocodeAddressSchema = z
  .object({
    landmark: z.string().optional().describe('Landmark'),
    houseNumber: z.string().optional().describe('House number'),
    road: z.string().optional().describe('Road'),
    city: z.string().optional().describe('City'),
    town: z.string().optional().describe('Town'),
    village: z.string().optional().describe('Village'),
    hamlet: z.string().optional().describe('Hamlet'),
    municipality: z.string().optional().describe('Municipality'),
    state: z.string().optional().describe('State'),
    province: z.string().optional().describe('Province'),
    region: z.string().optional().describe('Region'),
    stateDistrict: z.string().optional().describe('State district'),
    county: z.string().optional().describe('County'),
    district: z.string().optional().describe('District'),
    borough: z.string().optional().describe('Borough'),
    suburb: z.string().optional().describe('Suburb'),
    quarter: z.string().optional().describe('Quarter'),
    cityDistrict: z.string().optional().describe('City district'),
    neighbourhood: z.string().optional().describe('Neighbourhood'),
    cityBlock: z.string().optional().describe('City block'),
    locality: z.string().optional().describe('Locality'),
    isolatedDwelling: z.string().optional().describe('Isolated dwelling'),
    farm: z.string().optional().describe('Farm'),
    square: z.string().optional().describe('Square'),
    postcode: z.string().optional().describe('Postcode'),
    postalCity: z.string().optional().describe('Postal city'),
    country: z.string().optional().describe('Country name as answered'),
    countryCode: z.string().optional().describe('Country code as answered'),
  })
  .describe('Address parts of the geocoder answer')
  .meta({ id: 'GeocodeAddressDto' });

const GeocodePlaceSchema = z
  .object({
    name: z.string().describe('Place name'),
    category: z.string().describe('Place category'),
    distanceM: z.number().meta({ format: 'double' }).describe('Distance from the point in metres'),
  })
  .describe('Place of interest near the point')
  .meta({ id: 'GeocodePlaceDto' });

const GeocodeAnswerSchema = z
  .object({
    licence: z.string().optional().describe('Data licence, present whenever the answer has an address'),
    displayName: z.string().optional().describe('Full display address'),
    address: GeocodeAddressSchema.optional(),
    places: z.array(GeocodePlaceSchema).optional().describe('Places of interest near the point, in answer order'),
    water: GeocodeFeatureSchema.optional(),
    island: GeocodeFeatureSchema.optional(),
  })
  .describe('Stored geocoder answer')
  .meta({ id: 'GeocodeAnswerDto' });

export const AssetLocationSchema = z
  .object({
    answer: GeocodeAnswerSchema,
    countryCode: z.string().nullable().describe('Display country code (ISO 3166-1 alpha-2)'),
    landmark: z.string().nullable().describe('Landmark on the location line'),
    landmarkSource: GeocodeLandmarkSourceSchema.nullable(),
    preset: GeocoderPresetSchema.nullable().describe('Preset of the answering dataset, or null for an unknown preset'),
    datasetBuild: z.iso.date().describe('Publication date of the answering dataset'),
    datasetVersion: z.int().describe('Build version of the answering dataset'),
  })
  .describe('Geocoder answer for the stored coordinates')
  .meta({ id: 'AssetLocationDto' });

export type AssetLocationDto = z.infer<typeof AssetLocationSchema>;
export type GeocodeAnswerDto = z.infer<typeof GeocodeAnswerSchema>;
