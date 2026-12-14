import { geocoderAdminOnboardingStepId, initialOnboardingSteps, legacyAdminOnboardingStepIds } from '#lib/constants.ts';
import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { queryClient } from '#lib/queries/client.ts';
import { getServerConfigQuery } from '#lib/queries/server-info.query.ts';
import { getMyAdminOnboardingQuery, getUserOnboardingQuery } from '#lib/queries/user.query.ts';
import { Route } from '#lib/route.ts';
import type { AdminOnboardingProgressResponseDto } from '@immich/sdk';
import { redirect } from '@sveltejs/kit';

const initialStepIds = new Set(initialOnboardingSteps.map(({ id }) => id));

export const adminOnboardingStepIds: readonly string[] = [
  ...legacyAdminOnboardingStepIds,
  geocoderAdminOnboardingStepId,
];

export const getPendingAdminSteps = (
  progress: AdminOnboardingProgressResponseDto | null,
  isServerOnboarded: boolean,
  supportedSteps = adminOnboardingStepIds,
): readonly string[] =>
  progress?.pendingSteps.filter((id) => supportedSteps.includes(id)) ??
  (isServerOnboarded ? [] : legacyAdminOnboardingStepIds);

export const getOnboardingSteps = (
  isUserOnboarded: boolean,
  pendingAdminSteps: readonly string[],
  newServerGeocoding?: boolean,
): string[] => [
  ...initialOnboardingSteps
    .filter(({ admin, id }) => {
      if (!admin) {
        return !isUserOnboarded;
      }
      if (newServerGeocoding !== undefined) {
        return id !== geocoderAdminOnboardingStepId || newServerGeocoding;
      }
      return pendingAdminSteps.includes(id);
    })
    .map(({ id }) => id),
  ...pendingAdminSteps.filter((id) => !initialStepIds.has(id)),
];

export const getOnboardingContinue = (url: string | URL): string => {
  if (typeof url === 'string') {
    return url;
  }
  const pathname = url.pathname.replace(/\/$/, '');
  if (!url.pathname.startsWith('//') && pathname !== Route.onboarding() && pathname !== Route.login()) {
    return url.pathname + url.search + url.hash;
  }
  return Route.photos();
};

export const onboardingRoute = (destination: string, step?: string) =>
  Route.onboarding({ step, continue: destination === Route.photos() ? undefined : destination });

export const getAdminOnboardingRoute = async (
  destination: string,
  isUserOnboarded?: boolean,
): Promise<string | undefined> => {
  const [config, progress] = await Promise.all([
    queryClient.query(getServerConfigQuery()),
    queryClient.query(getMyAdminOnboardingQuery()),
  ]);
  const [step] = getPendingAdminSteps(progress, config.isOnboarded);
  if (!config.isOnboarded) {
    return onboardingRoute(destination);
  }
  if (step) {
    const { isOnboarded } =
      isUserOnboarded === undefined
        ? await queryClient.query(getUserOnboardingQuery())
        : { isOnboarded: isUserOnboarded };
    return onboardingRoute(destination, isOnboarded ? step : undefined);
  }
};

export const redirectToAdminOnboarding = async (url: URL) => {
  if (!authManager.user.isAdmin) {
    return;
  }
  let target: string | undefined;
  try {
    target = await getAdminOnboardingRoute(getOnboardingContinue(new URL(url.href)));
  } catch (error) {
    console.error('Failed to check admin onboarding', error);
    return;
  }
  if (target) {
    redirect(307, target);
  }
};
