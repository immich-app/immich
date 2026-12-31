import { BadRequestException, StandardSchemaValidationPipe } from '@nestjs/common';
import z from 'zod';
import { ValidationIssue } from 'src/dtos/validation-error.dto.js';
import { ValidationFormatSchema } from 'src/enum.js';

const toValidationIssue = (issue: z.core.$ZodIssue): ValidationIssue => ({
  code: issue.code,
  path: issue.path.map(String),
  message: issue.message,
  minimum: issue.code === 'too_small' ? Number(issue.minimum) : undefined,
  maximum: issue.code === 'too_big' ? Number(issue.maximum) : undefined,
  inclusive: issue.code === 'too_small' || issue.code === 'too_big' ? issue.inclusive : undefined,
  exact: issue.code === 'too_small' || issue.code === 'too_big' ? issue.exact : undefined,
  format: issue.code === 'invalid_format' ? ValidationFormatSchema.safeParse(issue.format).data : undefined,
});

const toValidationException = (issues: readonly unknown[]) =>
  new BadRequestException({
    message: 'Validation failed',
    errors: (issues as z.core.$ZodIssue[]).map((issue) => toValidationIssue(issue)),
  });

export class GlobalValidationPipe extends StandardSchemaValidationPipe {
  constructor() {
    super({ validateCustomDecorators: true, exceptionFactory: toValidationException });
  }
}
