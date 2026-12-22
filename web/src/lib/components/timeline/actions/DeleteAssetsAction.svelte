<script lang="ts">
  import MenuOption from '#lib/components/shared-components/context-menu/MenuOption.svelte';
  import { assetMultiSelectManager } from '#lib/managers/asset-multi-select-manager.svelte.ts';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import AssetDeleteConfirmModal from '#lib/modals/AssetDeleteConfirmModal.svelte';
  import { createPreloadedQuery, createQuery } from '#lib/queries/client.ts';
  import { getUserConfigQuery } from '#lib/queries/config-user.query.ts';
  import { getPartnersQuery } from '#lib/queries/partner.query.ts';
  import { showDeleteModal } from '#lib/stores/preferences.store.ts';
  import { deleteAssets, type OnDelete, type OnUndoDelete } from '#lib/utils/actions.ts';
  import { PartnerDirection } from '@immich/sdk';
  import { IconButton, modalManager } from '@immich/ui';
  import { mdiDeleteForeverOutline, mdiDeleteOutline, mdiTimerSand } from '@mdi/js';
  import { t } from 'svelte-i18n';

  type Props = {
    onAssetDelete: OnDelete;
    onUndoDelete?: OnUndoDelete | undefined;
    menuItem?: boolean;
    force?: boolean;
    includePartnerAssets?: boolean;
  };

  let {
    onAssetDelete,
    onUndoDelete = undefined,
    menuItem = false,
    force: forceRequested,
    includePartnerAssets = false,
  }: Props = $props();

  const query = createPreloadedQuery(getUserConfigQuery);
  const force = $derived(forceRequested || !query.data.trash.enabled);
  let label = $derived(force ? $t('permanently_delete') : $t('delete'));
  let loading = $state(false);

  const partnersQuery = createQuery(() => ({
    ...getPartnersQuery(PartnerDirection.SharedWith),
    enabled: authManager.authenticated,
  }));
  const deletableAssets = $derived(
    includePartnerAssets
      ? assetMultiSelectManager.assets.filter(
          (asset) =>
            authManager.authenticated &&
            (asset.ownerId === authManager.user.id ||
              (partnersQuery.data ?? []).some((p) => p.id === asset.ownerId && p.allowDelete === true)),
        )
      : assetMultiSelectManager.ownedAssets,
  );
  const hidden = $derived(includePartnerAssets && deletableAssets.length === 0);

  const onAction = async () => {
    const assets = deletableAssets;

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

{#if !hidden && menuItem}
  <MenuOption text={label} icon={mdiDeleteOutline} onClick={onAction} />
{:else if !hidden && loading}
  <IconButton
    shape="round"
    color="secondary"
    variant="ghost"
    aria-label={$t('loading')}
    icon={mdiTimerSand}
    onclick={() => {}}
  />
{:else if !hidden}
  <IconButton
    shape="round"
    color="secondary"
    variant="ghost"
    aria-label={label}
    icon={mdiDeleteForeverOutline}
    onclick={onAction}
  />
{/if}
