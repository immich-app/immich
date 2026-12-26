<script lang="ts">
  import empty3Url from '#lib/assets/empty-3.svg';
  import UserPageLayout from '#lib/components/layouts/UserPageLayout.svelte';
  import EmptyPlaceholder from '#lib/components/shared-components/EmptyPlaceholder.svelte';
  import AssetSelectControlBar from '#lib/components/timeline/AssetSelectControlBar.svelte';
  import Timeline from '#lib/components/timeline/Timeline.svelte';
  import DeleteAssetsAction from '#lib/components/timeline/actions/DeleteAssetsAction.svelte';
  import SelectAllAction from '#lib/components/timeline/actions/SelectAllAction.svelte';
  import Dropdown from '#lib/elements/Dropdown.svelte';
  import { assetMultiSelectManager } from '#lib/managers/asset-multi-select-manager.svelte.ts';
  import { TimelineManager } from '#lib/managers/timeline-manager/timeline-manager.svelte.ts';
  import type { TimelineManagerOptions } from '#lib/managers/timeline-manager/types.ts';
  import { createPreloadedQuery } from '#lib/queries/client.ts';
  import { getUserConfigQuery } from '#lib/queries/config-user.query.ts';
  import { Route } from '#lib/route.ts';
  import { getTrashActions } from '#lib/services/trash.service.ts';
  import { handlePromiseError } from '#lib/utils.ts';
  import { AssetOrder, AssetOrderBy } from '@immich/sdk';
  import { mdiArrowDownThin } from '@mdi/js';
  import { t } from 'svelte-i18n';
  import { goto } from '$app/navigation';
  import type { PageData } from './$types';
  import RestoreAction from './RestoreAction.svelte';

  const query = createPreloadedQuery(getUserConfigQuery);
  const config = $derived(query.data);

  type Props = {
    data: PageData;
  };

  type TrashSortOption = 'default' | 'deleted';

  let { data }: Props = $props();

  let timelineManager = $state<TimelineManager>() as TimelineManager;
  let options = $state<TimelineManagerOptions>({
    isTrashed: true,
    orderBy: AssetOrderBy.TakenAt,
    order: AssetOrder.Desc,
  });
  const sortOptions: TrashSortOption[] = ['default', 'deleted'];
  let sortNames: Record<TrashSortOption, string> = $derived({
    default: $t('sort_trash_default'),
    deleted: $t('sort_trash_date_deleted'),
  });
  let selectedSortOption: TrashSortOption = $derived(
    options.orderBy === AssetOrderBy.DeletedAt ? 'deleted' : 'default',
  );

  const handleChangeSortBy = (sortOption: TrashSortOption) => {
    options = {
      ...options,
      orderBy: sortOption === 'deleted' ? AssetOrderBy.DeletedAt : AssetOrderBy.TakenAt,
      order: AssetOrder.Desc,
    };
  };

  if (!config.trash.enabled) {
    handlePromiseError(goto(Route.photos()));
  }

  const { Empty, RestoreAll } = $derived(getTrashActions($t, timelineManager?.assetCount ?? 0));
</script>

{#if config.trash.enabled}
  <UserPageLayout
    hideNavbar={assetMultiSelectManager.selectionActive}
    actions={assetMultiSelectManager.selectionActive ? [] : [Empty, RestoreAll]}
    title={data.meta.title}
    scrollbar={false}
  >
    <Timeline enableRouting={true} bind:timelineManager {options} assetInteraction={assetMultiSelectManager}>
      <div class="flex flex-wrap items-center justify-between gap-2 p-4">
        <p class="font-medium text-gray-500/60 dark:text-gray-300/60">
          {$t('trashed_items_will_be_permanently_deleted_after', {
            values: { days: config.trash.days },
          })}
        </p>
        <div class="rounded-md border border-gray-300/70 dark:border-gray-600/70">
          <Dropdown
            class="w-max !min-w-0 !z-50"
            title={$t('sort_trash_by')}
            options={sortOptions}
            selectedOption={selectedSortOption}
            position="bottom-right"
            onSelect={handleChangeSortBy}
            render={(sortOption) => ({
              title: sortNames[sortOption],
              icon: mdiArrowDownThin,
            })}
          />
        </div>
      </div>

      {#snippet empty()}
        <EmptyPlaceholder text={$t('trash_no_results_message')} src={empty3Url} class="mx-auto mt-10" />
      {/snippet}
    </Timeline>
  </UserPageLayout>
{/if}

{#if assetMultiSelectManager.selectionActive}
  <AssetSelectControlBar>
    <SelectAllAction {timelineManager} assetInteraction={assetMultiSelectManager} />
    <DeleteAssetsAction force onAssetDelete={(assetIds) => timelineManager.removeAssets(assetIds)} />
    <RestoreAction onRestore={(assetIds) => timelineManager.removeAssets(assetIds)} />
  </AssetSelectControlBar>
{/if}
