import { createZodDto } from 'nestjs-zod';
import z from 'zod';
import { isoDatetimeToDate } from 'src/validation.js';

const SmartAlbumRuleUpsertSchema = z
  .object({
    startDate: isoDatetimeToDate
      .nullish()
      .describe('Inclusive lower bound for asset capture time (fileCreatedAt)'),
    endDate: isoDatetimeToDate.nullish().describe('Inclusive upper bound for asset capture time (fileCreatedAt)'),
    ownerIds: z.array(z.uuidv4()).optional().describe('User IDs whose assets are included in the album'),
  })
  .meta({ id: 'SmartAlbumRuleUpsertDto' });

export class SmartAlbumRuleUpsertDto extends createZodDto(SmartAlbumRuleUpsertSchema) {}

const SmartAlbumRuleResponseSchema = z
  .object({
    albumId: z.uuidv4().describe('Album ID'),
    startDate: isoDatetimeToDate.nullable().describe('Inclusive lower bound for asset capture time (fileCreatedAt)'),
    endDate: isoDatetimeToDate.nullable().describe('Inclusive upper bound for asset capture time (fileCreatedAt)'),
    ownerIds: z.array(z.uuidv4()).describe('User IDs whose assets are included in the album'),
  })
  .meta({ id: 'SmartAlbumRuleResponseDto' });

export class SmartAlbumRuleResponseDto extends createZodDto(SmartAlbumRuleResponseSchema) {}

const SmartAlbumIdParamSchema = z.object({ albumId: z.uuidv4() }).meta({ id: 'SmartAlbumIdParamDto' });

export class SmartAlbumIdParamDto extends createZodDto(SmartAlbumIdParamSchema) {}
