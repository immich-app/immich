import { fetchFirstPage } from '#lib/queries/client.ts';
import { getAllPeoplePagesQuery } from '#lib/queries/person.query.ts';
import { authenticate } from '#lib/utils/auth.ts';
import type { PageLoad } from './$types';

export const load = (async ({ url }) => {
  await authenticate(url);
  await fetchFirstPage(getAllPeoplePagesQuery({ withHidden: true }));
}) satisfies PageLoad;
