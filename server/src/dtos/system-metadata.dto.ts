import { createZodDto } from '@immich/nestjs-standard-schema/zod';
import z from 'zod';

export class AdminOnboardingUpdateDto extends createZodDto({
  isOnboarded: z.boolean().describe('Is admin onboarded'),
}) {}

export class AdminOnboardingResponseDto extends createZodDto({
  isOnboarded: z.boolean().describe('Is admin onboarded'),
}) {}

export class ReverseGeocodingStateResponseDto extends createZodDto({
  lastUpdate: z.string().nullable().describe('Build date of the served place dataset'),
  lastImportFileName: z.string().nullable().describe('Name of the served place dataset'),
}) {}

export class VersionCheckStateResponseDto extends createZodDto({
  checkedAt: z.string().nullable().describe('Last check timestamp'),
  releaseVersion: z.string().nullable().describe('Release version'),
}) {}
