import { geocoderAdminOnboardingStepId } from '#lib/constants.ts';
import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { queryClient } from '#lib/queries/client.ts';
import { getAdminConfigFieldsQuery, getAdminConfigQuery } from '#lib/queries/config-admin.query.ts';
import { getServerConfigQuery } from '#lib/queries/server-info.query.ts';
import { getMyAdminOnboardingQuery, getUserOnboardingQuery } from '#lib/queries/user.query.ts';
import { Route } from '#lib/route.ts';
import { authenticate } from '#lib/utils/auth.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import {
  getOnboardingContinue,
  getOnboardingSteps,
  getPendingAdminSteps,
  onboardingRoute,
} from '#lib/utils/onboarding.ts';
import { redirect } from '@sveltejs/kit';
import type { PageLoad } from './$types';

const configFieldSteps = new Set(['storage_template', geocoderAdminOnboardingStepId]);

export const load = (async ({ url }) => {
  await authenticate(url);
  const { isAdmin } = authManager.user;
  const continueUrl = getOnboardingContinue(Route.continue(url.searchParams.get('continue'), Route.photos()));
  const [user, server, progress] = await Promise.all([
    queryClient.query(getUserOnboardingQuery()),
    queryClient.query(getServerConfigQuery()),
    isAdmin ? queryClient.query(getMyAdminOnboardingQuery()) : null,
  ]);
  const adminSteps = isAdmin ? getPendingAdminSteps(progress, server.isOnboarded) : [];
  const config = isAdmin && !server.isOnboarded ? await queryClient.query(getAdminConfigQuery()) : undefined;
  const newServerGeocoding = config?.reverseGeocoding.enabled;
  const steps = getOnboardingSteps(user.isOnboarded, adminSteps, newServerGeocoding);
  const requestedStep = url.searchParams.get('step');

  if (steps.length === 0 && (!isAdmin || server.isOnboarded)) {
    redirect(307, continueUrl);
  }
  if (requestedStep !== null && !steps.includes(requestedStep)) {
    redirect(307, onboardingRoute(continueUrl, steps[0]));
  }
  if (steps.some((id) => configFieldSteps.has(id))) {
    await queryClient.query(getAdminConfigFieldsQuery());
  }

  const $t = await getFormatter();

  return {
    isAdmin,
    continueUrl,
    newServerGeocoding,
    meta: {
      title: $t('onboarding'),
    },
  };
}) satisfies PageLoad;
