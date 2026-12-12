import { getAuthStatusQuery } from '#lib/queries/auth.query.ts';
import { queryClient } from '#lib/queries/client.ts';
import { searchLargeAssetsQuery } from '#lib/queries/search.query.ts';
import { authenticate } from '#lib/utils/auth.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import type { PageLoad } from './$types';

export const load = (async ({ url }) => {
  await authenticate(url);
  const [{ isElevated }, $t] = await Promise.all([queryClient.query(getAuthStatusQuery()), getFormatter()]);
  await queryClient.query({ ...searchLargeAssetsQuery(isElevated), staleTime: 0 });

  return {
    meta: {
      title: $t('large_files'),
    },
  };
}) satisfies PageLoad;
