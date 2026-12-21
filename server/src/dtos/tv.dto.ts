import { createZodDto } from 'nestjs-zod';
import z from 'zod';

const TvLaunchSchema = z
  .object({
    host: z.string().describe('TV host or IP address'),
    assetId: z.string().describe('Asset id to open on the TV'),
  })
  .meta({ id: 'TvLaunchDto' });

export class TvLaunchDto extends createZodDto(TvLaunchSchema) {}