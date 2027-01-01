import type { ValidationIssueDto } from '@immich/sdk';
import { expect } from 'vitest';

export const errorDto = {
  badRequest: (message: any = null) => ({
    message: message ?? expect.anything(),
  }),
  validationError: (errors: Partial<ValidationIssueDto>[]) => ({
    message: 'Validation failed',
    errors: errors.map((error) => expect.objectContaining(error)),
  }),
};
