import { createZodDto } from '@immich/nestjs-standard-schema/zod';
import z from 'zod';
import { ExtraModel } from 'src/decorators.js';
import { ValidationFormatSchema, ValidationIssueCodeSchema } from 'src/enum.js';

const ValidationIssueSchema = z
  .object({
    code: ValidationIssueCodeSchema,
    path: z.array(z.string()).describe('Path to the failed field, array indices as strings'),
    message: z.string().describe('English error message'),
    minimum: z.number().meta({ format: 'double' }).optional().describe('Minimum, for too_small'),
    maximum: z.number().meta({ format: 'double' }).optional().describe('Maximum, for too_big'),
    inclusive: z.boolean().optional().describe('Whether the minimum or maximum is allowed itself'),
    exact: z.boolean().optional().describe('Whether the value must equal the minimum/maximum (fixed length)'),
    format: ValidationFormatSchema.optional(),
  })
  .meta({ id: 'ValidationIssueDto' });

export type ValidationIssue = z.infer<typeof ValidationIssueSchema>;

@ExtraModel()
export class ValidationErrorResponseDto extends createZodDto({
  message: z.string().describe('Error message'),
  errors: z.array(ValidationIssueSchema).describe('Validation issues'),
}) {}
