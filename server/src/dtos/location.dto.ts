import z from 'zod';

const featureSchema = z
  .object({
    name: z.string(),
    class: z.string(),
    type: z.string(),
    landmark: z.boolean().optional(),
  })
  .meta({ id: 'GeocodeFeatureDto' });

export const locationSchema = z
  .object({
    answer: z
      .object({
        licence: z.string().optional(),
        display_name: z.string().optional(),
        address: z
          .object({
            landmark: z.string().optional(),
            house_number: z.string().optional(),
            road: z.string().optional(),
            city: z.string().optional(),
            town: z.string().optional(),
            village: z.string().optional(),
            hamlet: z.string().optional(),
            municipality: z.string().optional(),
            state: z.string().optional(),
            province: z.string().optional(),
            region: z.string().optional(),
            state_district: z.string().optional(),
            county: z.string().optional(),
            district: z.string().optional(),
            borough: z.string().optional(),
            suburb: z.string().optional(),
            quarter: z.string().optional(),
            city_district: z.string().optional(),
            neighbourhood: z.string().optional(),
            city_block: z.string().optional(),
            locality: z.string().optional(),
            isolated_dwelling: z.string().optional(),
            farm: z.string().optional(),
            square: z.string().optional(),
            postcode: z.string().optional(),
            postal_city: z.string().optional(),
            country: z.string().optional(),
            country_code: z.string().optional(),
          })
          .optional()
          .meta({ id: 'GeocodeAddressDto' }),
        places: z
          .array(
            z
              .object({ name: z.string(), category: z.string(), distance_m: z.number().meta({ format: 'double' }) })
              .meta({ id: 'GeocodePlaceDto' }),
          )
          .optional(),
        water: featureSchema.optional(),
        island: featureSchema.optional(),
      })
      .meta({ id: 'GeocodeAnswerDto' }),
    countryCode: z.string().nullable(),
    landmark: z.string().nullable(),
    landmarkSource: z.string().nullable(),
    preset: z.string(),
    selection: z.string(),
    datasetBuild: z.iso.date(),
    datasetVersion: z.int(),
  })
  .meta({ id: 'AssetLocationDto' });
