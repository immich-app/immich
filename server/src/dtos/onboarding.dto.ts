import { createZodDto } from '@immich/nestjs-standard-schema/zod';
import z from 'zod';

export class OnboardingDto extends createZodDto({
  isOnboarded: z.boolean().describe('Is user onboarded'),
}) {}

export class OnboardingResponseDto extends createZodDto({
  isOnboarded: z.boolean().describe('Is user onboarded'),
}) {}

export class AdminOnboardingProgressResponseDto extends createZodDto({
  pendingSteps: z.array(z.string()).describe('Pending admin onboarding step IDs in display order'),
}) {}

export class AdminOnboardingProgressUpdateDto extends createZodDto({
  stepId: z.string().min(1).describe('ID of the completed or skipped admin onboarding step'),
}) {}
