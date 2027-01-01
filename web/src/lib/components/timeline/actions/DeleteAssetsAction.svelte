<script lang="ts">
  import MenuOption from '#lib/components/shared-components/context-menu/MenuOption.svelte';
  import { assetMultiSelectManager } from '#lib/managers/asset-multi-select-manager.svelte.ts';
  import AssetDeleteConfirmModal from '#lib/modals/AssetDeleteConfirmModal.svelte';
  import { createPreloadedQuery } from '#lib/queries/client.ts';
  import { getUserConfigQuery } from '#lib/queries/config-user.query.ts';
  import { showDeleteModal } from '#lib/stores/preferences.store.ts';
  import { deleteAssets, type OnDelete, type OnUndoDelete } from '#lib/utils/actions.ts';
  import { IconButton, modalManager } from '@immich/ui';
  import { mdiDeleteForeverOutline, mdiDeleteOutline, mdiTimerSand } from '@mdi/js';
  import { t } from 'svelte-i18n';

  type Props = {
    onAssetDelete: OnDelete;
    onUndoDelete?: OnUndoDelete | undefined;
    menuItem?: boolean;
    force?: boolean;
  };

  let { onAssetDelete, onUndoDelete = undefined, menuItem = false, force: forceRequested }: Props = $props();

  const query = createPreloadedQuery(getUserConfigQuery);
  const force = $derived(forceRequested || !query.data.trash.enabled);
  let label = $derived(force ? $t('permanently_delete') : $t('delete'));
  let loading = $state(false);

  const onAction = async () => {
    const assets = assetMultiSelectManager.ownedAssets;

    if (force && $showDeleteModal) {
      const confirmed = await modalManager.show(AssetDeleteConfirmModal, { size: assets.length });
      if (!confirmed) {
        return;
      }
    }

    loading = true;
    await deleteAssets(force, onAssetDelete, assets, onUndoDelete);
    assetMultiSelectManager.clear();
    loading = false;
  };
</script>

{#if menuItem}
  <MenuOption text={label} icon={mdiDeleteOutline} onClick={onAction} />
{:else if loading}
  <IconButton
    shape="round"
    color="secondary"
    variant="ghost"
    aria-label={$t('loading')}
    icon={mdiTimerSand}
    onclick={() => {}}
  />
{:else}
  <IconButton
    shape="round"
    color="secondary"
    variant="ghost"
    aria-label={label}
    icon={mdiDeleteForeverOutline}
    onclick={onAction}
  />
{/if}
