import { asMutation, queryClient } from '#lib/queries/client.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import { updateAdminOnboarding } from '@immich/sdk';

export const updateAdminOnboardingMutation = () =>
  asMutation(updateAdminOnboarding, {
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: QueryKeys.serverConfig() }),
        queryClient.invalidateQueries({ queryKey: QueryKeys.myAdminOnboarding() }),
      ]),
  });
