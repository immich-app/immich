<script lang="ts">
  import UserPageLayout from '#lib/components/layouts/UserPageLayout.svelte';
  import { assetViewerManager } from '#lib/managers/asset-viewer-manager.svelte.ts';
  import { languageManager } from '#lib/managers/language-manager.svelte.ts';
  import ShortcutsModal from '#lib/modals/ShortcutsModal.svelte';
  import { updateAssetsMutation } from '#lib/queries/asset.query.ts';
  import { createPreloadedQuery, executeMutation } from '#lib/queries/client.ts';
  import { getUserConfigQuery } from '#lib/queries/config-user.query.ts';
  import {
    deleteDuplicatesMutation,
    getAssetDuplicatesQuery,
    removeDuplicateGroups,
    resolveDuplicatesMutation,
  } from '#lib/queries/duplicate.query.ts';
  import { createStackMutation } from '#lib/queries/stack.query.ts';
  import { Route } from '#lib/route.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { handleError } from '#lib/utils/handle-error.ts';
  import type { AssetResponseDto } from '@immich/sdk';
  import { Button, HStack, IconButton, Text, modalManager, shortcuts, toastManager } from '@immich/ui';
  import {
    mdiCheckOutline,
    mdiChevronLeft,
    mdiChevronRight,
    mdiKeyboard,
    mdiPageFirst,
    mdiPageLast,
    mdiTrashCanOutline,
  } from '@mdi/js';
  import { t } from 'svelte-i18n';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import type { PageData } from './$types';
  import DuplicatesCompareControl from './DuplicatesCompareControl.svelte';
  import LinkToDocs from './LinkToDocs.svelte';

  const queries = {
    config: createPreloadedQuery(getUserConfigQuery),
    duplicates: createPreloadedQuery(getAssetDuplicatesQuery),
  };
  const config = $derived(queries.config.data);
  const duplicates = $derived(queries.duplicates.data);

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();

  interface Shortcuts {
    general: ExplainedShortcut[];
    actions: ExplainedShortcut[];
  }
  interface ExplainedShortcut {
    key: string[];
    action: string;
    info?: string;
  }

  const duplicateShortcuts: Shortcuts = {
    general: [],
    actions: [
      { key: ['a'], action: $t('select_all_duplicates') },
      { key: ['s'], action: $t('view') },
      { key: ['d'], action: $t('unselect_all_duplicates') },
      { key: ['⇧', 'c'], action: $t('resolve_duplicates') },
      { key: ['⇧', 's'], action: $t('stack_duplicates') },
    ],
  };

  let showMore = $state(false);

  const correctDuplicatesIndex = (index: number) => {
    return Math.max(0, Math.min(index, duplicates.length - 1));
  };

  let duplicatesIndex = $derived(
    (() => {
      const duplicateId = page.url.searchParams.get('duplicateId');
      if (duplicateId) {
        return correctDuplicatesIndex(duplicates.findIndex((group) => group.duplicateId === duplicateId));
      }

      const indexParam = page.url.searchParams.get('index') ?? '0';
      const parsedIndex = Math.trunc(Number(indexParam));
      return correctDuplicatesIndex(Number.isNaN(parsedIndex) ? 0 : parsedIndex);
    })(),
  );

  const navigateToDuplicatesIndex = async () => goto(getIndexLink(duplicatesIndex));

  let hasDuplicates = $derived(duplicates.length > 0);
  const withConfirmation = async (callback: () => Promise<void>, prompt?: string, confirmText?: string) => {
    if (prompt && confirmText) {
      const isConfirmed = await modalManager.showDialog({ prompt, confirmText });
      if (!isConfirmed) {
        return;
      }
    }

    return callback();
  };

  const deletedNotification = (trashedCount: number) => {
    if (!trashedCount) {
      return;
    }

    const message = config.trash.enabled
      ? $t('assets_moved_to_trash_count', { values: { count: trashedCount } })
      : $t('permanently_deleted_assets_count', { values: { count: trashedCount } });
    toastManager.primary(message);
  };

  const handleResolve = async (duplicateId: string, duplicateAssetIds: string[], trashIds: string[]) => {
    const forceDelete = !config.trash.enabled;
    const shouldConfirmDelete = trashIds.length > 0 && forceDelete;

    return withConfirmation(
      async () => {
        const keepAssetIds = duplicateAssetIds.filter((id) => !trashIds.includes(id));

        await executeMutation(
          resolveDuplicatesMutation,
          [{ duplicateResolveDto: { groups: [{ duplicateId, keepAssetIds, trashAssetIds: trashIds }] } }],
          {
            onSuccess: ([{ success, error, errorMessage = error }]) => {
              if (!success) {
                handleError(new Error(errorMessage), $t('errors.unable_to_resolve_duplicate'));
                return;
              }

              deletedNotification(trashIds.length);
              void navigateToDuplicatesIndex();
            },
          },
        );
      },
      shouldConfirmDelete ? $t('delete_duplicates_confirmation') : undefined,
      shouldConfirmDelete ? $t('permanently_delete') : undefined,
    );
  };

  const handleStack = async (duplicateId: string, assets: AssetResponseDto[]) => {
    const assetIds = assets.map((asset) => asset.id);
    await executeMutation(createStackMutation, [{ stackCreateDto: { assetIds } }], {
      onSuccess: () => void handleStacked(duplicateId, assetIds),
    });
  };

  const handleStacked = (duplicateId: string, assetIds: string[]) =>
    executeMutation(
      () => updateAssetsMutation({ error: { toast: 'errors.unable_to_resolve_duplicate' } }),
      [{ assetBulkUpdateDto: { ids: assetIds, duplicateId: null } }],
      {
        onSuccess: () => {
          removeDuplicateGroups([duplicateId]);
          void navigateToDuplicatesIndex();
        },
      },
    );

  const handleDeduplicateAll = async () => {
    // Use server-provided suggestedKeepAssetIds from each group
    const idsToDelete = duplicates.flatMap((group) => {
      const keepIds = new Set(group.suggestedKeepAssetIds);
      return group.assets.map((asset) => asset.id).filter((id) => !keepIds.has(id));
    });

    let prompt, confirmText;
    if (config.trash.enabled) {
      prompt = $t('bulk_trash_duplicates_confirmation', { values: { count: idsToDelete.length } });
      confirmText = $t('confirm');
    } else {
      prompt = $t('bulk_delete_duplicates_confirmation', { values: { count: idsToDelete.length } });
      confirmText = $t('permanently_delete');
    }

    return withConfirmation(
      async () => {
        const groups = duplicates.map((group) => {
          const keepIds = new Set(group.suggestedKeepAssetIds);
          return {
            duplicateId: group.duplicateId,
            keepAssetIds: group.suggestedKeepAssetIds,
            trashAssetIds: group.assets.map((asset) => asset.id).filter((id) => !keepIds.has(id)),
          };
        });

        await executeMutation(resolveDuplicatesMutation, [{ duplicateResolveDto: { groups } }], {
          onSuccess: (response) => {
            if (response.some(({ success }) => !success)) {
              toastManager.danger($t('errors.unable_to_resolve_duplicate'));
            }

            deletedNotification(idsToDelete.length);
            void goto(Route.duplicatesUtility());
          },
        });
      },
      prompt,
      confirmText,
    );
  };

  const handleKeepAll = async () => {
    const ids = duplicates.map(({ duplicateId }) => duplicateId);
    return withConfirmation(
      async () => {
        await executeMutation(deleteDuplicatesMutation, [{ bulkIdsDto: { ids } }], {
          onSuccess: () => void goto(Route.duplicatesUtility()),
        });
      },
      $t('bulk_keep_duplicates_confirmation', { values: { count: ids.length } }),
      $t('confirm'),
    );
  };

  const getIndexLink = (index: number) => Route.duplicatesUtility({ index: correctDuplicatesIndex(index) });

  let firstHref = $derived(getIndexLink(0));
  let previousHref = $derived(getIndexLink(Math.max(duplicatesIndex - 1, 0)));
  let nextHref = $derived(getIndexLink(Math.min(duplicatesIndex + 1, duplicates.length - 1)));
  let lastHref = $derived(getIndexLink(duplicates.length - 1));
</script>

<svelte:window
  {@attach shortcuts(
    assetViewerManager.isViewing
      ? []
      : [
          { shortcut: { key: 'ArrowLeft' }, onShortcut: () => goto(previousHref) },
          { shortcut: { key: 'ArrowRight' }, onShortcut: () => goto(nextHref) },
        ],
  )}
/>

<UserPageLayout title={data.meta.title + ` (${duplicates.length.toLocaleString($locale)})`} scrollbar={true}>
  {#snippet buttons()}
    <HStack gap={0}>
      <Button
        leadingIcon={mdiTrashCanOutline}
        onclick={() => handleDeduplicateAll()}
        disabled={!hasDuplicates}
        size="small"
        variant="ghost"
        color="secondary"
      >
        <Text class="hidden md:block">{$t('deduplicate_all')}</Text>
      </Button>
      <Button
        leadingIcon={mdiCheckOutline}
        onclick={() => handleKeepAll()}
        disabled={!hasDuplicates}
        size="small"
        variant="ghost"
        color="secondary"
      >
        <Text class="hidden md:block">{$t('keep_all')}</Text>
      </Button>
      <IconButton
        shape="round"
        variant="ghost"
        color="secondary"
        icon={mdiKeyboard}
        title={$t('show_keyboard_shortcuts')}
        onclick={() => modalManager.show(ShortcutsModal, { shortcuts: duplicateShortcuts })}
        aria-label={$t('show_keyboard_shortcuts')}
      />
    </HStack>
  {/snippet}

  <div>
    {#if duplicates && duplicates.length > 0}
      <Text size="small" color="muted" class="mb-4">
        {$t('duplicates_description')}
        <LinkToDocs href="https://docs.immich.app/features/duplicates-utility" />
      </Text>

      {#key duplicates[duplicatesIndex].duplicateId}
        <DuplicatesCompareControl
          assets={duplicates[duplicatesIndex].assets}
          suggestedKeepAssetIds={duplicates[duplicatesIndex].suggestedKeepAssetIds}
          bind:showMore
          onResolve={(duplicateAssetIds, trashIds) =>
            handleResolve(duplicates[duplicatesIndex].duplicateId, duplicateAssetIds, trashIds)}
          onStack={(assets) => handleStack(duplicates[duplicatesIndex].duplicateId, assets)}
        />
        <div class="mx-auto mb-16 max-w-5xl">
          <div class="mb-4 flex w-full place-content-center place-items-center items-center justify-between sm:px-6">
            <div class="flex text-xs text-black">
              <Button
                size="small"
                leadingIcon={languageManager.rtl ? mdiPageLast : mdiPageFirst}
                class="flex place-items-center gap-2 rounded-s-full px-2 sm:px-4"
                href={firstHref}
                disabled={duplicatesIndex === 0}
              >
                {$t('first')}
              </Button>
              <Button
                size="small"
                leadingIcon={languageManager.rtl ? mdiChevronRight : mdiChevronLeft}
                class="flex place-items-center gap-2 rounded-e-full px-2 sm:px-4"
                href={previousHref}
                disabled={duplicatesIndex === 0}
              >
                {$t('previous')}
              </Button>
            </div>
            <p class="rounded-lg border px-3 py-1 text-xs md:px-6 md:text-sm dark:bg-subtle">
              {duplicatesIndex + 1} / {duplicates.length.toLocaleString($locale)}
            </p>
            <div class="flex text-xs text-black">
              <Button
                size="small"
                trailingIcon={languageManager.rtl ? mdiChevronLeft : mdiChevronRight}
                class="flex place-items-center gap-2 rounded-s-full px-2 sm:px-4"
                href={nextHref}
                disabled={duplicatesIndex === duplicates.length - 1}
              >
                {$t('next')}
              </Button>
              <Button
                size="small"
                trailingIcon={languageManager.rtl ? mdiPageFirst : mdiPageLast}
                class="flex place-items-center gap-2 rounded-e-full px-2 sm:px-4"
                href={lastHref}
                disabled={duplicatesIndex === duplicates.length - 1}
              >
                {$t('last')}
              </Button>
            </div>
          </div>
        </div>
      {/key}
    {:else}
      <p class="flex place-content-center place-items-center text-center text-lg dark:text-white">
        {$t('no_duplicates_found')}
      </p>
    {/if}
  </div>
</UserPageLayout>
