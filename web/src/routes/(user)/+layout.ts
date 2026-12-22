import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { queryClient } from '#lib/queries/client.ts';
import { getPartnersQuery } from '#lib/queries/partner.query.ts';
import { authenticate } from '#lib/utils/auth.ts';
import { getAssetInfoFromParam, isSharedLinkRoute } from '#lib/utils/navigation.ts';
import { PartnerDirection } from '@immich/sdk';
import type { LayoutLoad } from './$types';

export const load = (async ({ url, params, route }) => {
  await authenticate(url, { public: isSharedLinkRoute(route.id) });
  const asset = await getAssetInfoFromParam(params);

  if (authManager.authenticated) {
    await queryClient.query(getPartnersQuery(PartnerDirection.SharedWith));
  }

  return {
    asset,
  };
}) satisfies LayoutLoad;
