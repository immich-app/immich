import { authenticate } from '#lib/utils/auth.ts';
import { getAssetInfoFromParam, isSharedLinkRoute } from '#lib/utils/navigation.ts';
import { redirectToAdminOnboarding } from '#lib/utils/onboarding.ts';
import type { LayoutLoad } from './$types';

export const load = (async ({ url, params, route }) => {
  const shared = isSharedLinkRoute(route.id);
  await authenticate(url, { public: shared });
  if (!shared) {
    await redirectToAdminOnboarding(url);
  }
  const asset = await getAssetInfoFromParam(params);

  return {
    asset,
  };
}) satisfies LayoutLoad;
