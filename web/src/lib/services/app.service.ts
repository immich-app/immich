import { CastDestinationType, castManager } from '#lib/managers/cast-manager.svelte.ts';
import { GCastDestination } from '#lib/utils/cast/gcast-destination.svelte.ts';
import type { ActionItem } from '@immich/ui';
import { mdiCast, mdiCastConnected } from '@mdi/js';
import type { MessageFormatter } from 'svelte-i18n';
import { modalManager, type ActionItem } from '@immich/ui';
import { castManager } from '#lib/managers/cast-manager.svelte.ts';
import CastDestinationModal from '#lib/modals/CastDestinationModal.svelte';

export const getGlobalActions = ($t: MessageFormatter) => {
  const Cast: ActionItem = {
    title: $t('cast'),
    icon: castManager.isCasting ? mdiCastConnected : mdiCast,
    color: castManager.isCasting ? 'primary' : 'secondary',
    $if: () => castManager.availableDestinations.length > 0,
    onAction: () => modalManager.show(CastDestinationModal, {}),
  };

  return { Cast };
};
