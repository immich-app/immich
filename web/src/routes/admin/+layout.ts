import { authenticate } from '#lib/utils/auth.ts';
import { redirectToAdminOnboarding } from '#lib/utils/onboarding.ts';
import type { LayoutLoad } from './$types';

export const load = (async ({ url }) => {
  await authenticate(url, { admin: true });
  await redirectToAdminOnboarding(url);
}) satisfies LayoutLoad;
