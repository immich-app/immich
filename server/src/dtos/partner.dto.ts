import { createZodDto } from '@immich/nestjs-standard-schema/zod';
import z from 'zod';
import { UserResponseSchema } from 'src/dtos/user.dto.js';
import { PartnerDirectionSchema } from 'src/enum.js';

const PartnerResponseSchema = UserResponseSchema.extend({
  inTimeline: z.boolean().optional().describe('Show in timeline'),
  allowDelete: z.boolean().optional().describe('Allow partner to delete assets'),
})
  .describe('Partner response')
  .meta({ id: 'PartnerResponseDto' });

export class PartnerCreateDto extends createZodDto({
  sharedWithId: z.uuidv4().describe('User ID to share with'),
}) {}

export class PartnerUpdateDto extends createZodDto({
  inTimeline: z.boolean().optional().describe('Show partner assets in timeline'),
  allowDelete: z.boolean().optional().describe('Allow partner to delete assets'),
}) {}

export class PartnerSearchDto extends createZodDto({
  direction: PartnerDirectionSchema,
}) {}

export class PartnerResponseDto extends createZodDto(PartnerResponseSchema) {}
