import { geocoderStatusPreloadLimit } from '#lib/constants.ts';
import { queryClient } from '#lib/queries/client.ts';
import {
  getAdminConfigDefaultsQuery,
  getAdminConfigFieldsQuery,
  getAdminConfigQuery,
} from '#lib/queries/config-admin.query.ts';
import { getGeocoderStatusQuery } from '#lib/queries/geocoder.query.ts';
import { authenticate } from '#lib/utils/auth.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import type { PageLoad } from './$types';

export const load = (async ({ url }) => {
  await authenticate(url, { admin: true });
  const [config] = await Promise.all([
    queryClient.query(getAdminConfigQuery()),
    queryClient.query(getAdminConfigDefaultsQuery()),
    queryClient.query(getAdminConfigFieldsQuery()),
  ]);
  if (config.reverseGeocoding.enabled) {
    await Promise.race([
      queryClient.prefetchQuery(getGeocoderStatusQuery()),
      new Promise((resolve) => setTimeout(resolve, geocoderStatusPreloadLimit)),
    ]);
  }
  const $t = await getFormatter();

  return {
    meta: {
      title: $t('admin.system_settings'),
    },
  };
}) satisfies PageLoad;
