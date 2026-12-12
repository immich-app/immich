import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { readPreloadedQuery } from '#lib/queries/client.ts';
import { getServerConfigQuery } from '#lib/queries/server-info.query.ts';
import { Route } from '#lib/route.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import { getAdminOnboardingRoute, getOnboardingContinue } from '#lib/utils/onboarding.ts';
import { redirect } from '@sveltejs/kit';
import type { PageLoad } from './$types';

export const load = (async ({ parent, url }) => {
  await parent();

  const continueUrl = getOnboardingContinue(Route.continue(url.searchParams.get('continue'), Route.photos()));

  if (authManager.authenticated) {
    const onboardingUrl = authManager.user.isAdmin ? await getAdminOnboardingRoute(continueUrl) : undefined;
    redirect(307, onboardingUrl ?? continueUrl);
  }

  if (!readPreloadedQuery(getServerConfigQuery()).isInitialized) {
    // Admin not registered
    redirect(307, Route.register());
  }

  const $t = await getFormatter();
  return {
    meta: {
      title: $t('login'),
    },
    continueUrl,
  };
}) satisfies PageLoad;
