<script lang="ts">
  import type { AssetMultiSelectManager } from '#lib/managers/asset-multi-select-manager.svelte.ts';
  import type { TimelineDay } from '#lib/managers/timeline-manager/timeline-day.svelte.ts';
  import type { TimelineAsset } from '#lib/managers/timeline-manager/types.ts';
  import { assetsSnapshot } from '#lib/managers/timeline-manager/utils.svelte.ts';
  import { mediaQueryManager } from '#lib/stores/media-query-manager.svelte.ts';
  import { fromTimelinePlainDate, getDateLocaleString } from '#lib/utils/timeline-util.ts';
  import { Icon } from '@immich/ui';
  import { mdiCheckCircle, mdiCircleOutline } from '@mdi/js';

  type Props = {
    timelineDay: TimelineDay;
    singleSelect: boolean;
    assetInteraction: AssetMultiSelectManager;
    hovered?: boolean;
    pinned?: boolean;
    onTimelineDaySelect: (timelineDay: TimelineDay, assets: TimelineAsset[]) => void;
  };

  let {
    timelineDay,
    singleSelect,
    assetInteraction,
    hovered = false,
    pinned = false,
    onTimelineDaySelect,
  }: Props = $props();

  const usingMobileDevice = $derived(mediaQueryManager.pointerCoarse);
  const isSelected = $derived(assetInteraction.selectedGroup.has(timelineDay.groupTitle));
  let isExpanded = $state(false);
  const title = $derived.by(() => {
    const { month, year } = timelineDay.timelineMonth.yearMonth;
    const date = fromTimelinePlainDate({ year, month, day: timelineDay.day });
    return getDateLocaleString(date);
  });
</script>

<div
  class={[
    'flex h-6 place-items-center pt-7 pb-5 text-xs font-medium text-immich-fg max-md:pt-5 max-md:pb-3 md:text-sm dark:text-immich-dark-fg',
    pinned && 'bg-immich-bg dark:bg-immich-dark-bg',
  ]}
  style:width={timelineDay.width + 'px'}
  data-testid={pinned ? 'timeline-day-pinned-header' : 'timeline-day-header'}
>
  {#if !singleSelect}
    <button
      type="button"
      tabindex="-1"
      class="w-0 overflow-hidden border-0 bg-transparent p-0 transition-all duration-200 ease-out hover:cursor-pointer"
      class:w-8={isExpanded || (!usingMobileDevice && hovered) || isSelected}
      aria-label={title}
      data-testid="select-day"
      onmousedown={(event) => event.preventDefault()}
      onclick={() => onTimelineDaySelect(timelineDay, assetsSnapshot(timelineDay.getAssets()))}
    >
      {#if isSelected}
        <Icon icon={mdiCheckCircle} size="24" class="text-primary" />
      {:else}
        <Icon icon={mdiCircleOutline} size="24" class="text-light-500" />
      {/if}
    </button>
  {/if}

  {#if usingMobileDevice && !singleSelect}
    <button
      type="button"
      tabindex="-1"
      class="w-full truncate border-0 bg-transparent p-0 text-start first-letter:capitalize"
      {title}
      aria-expanded={isExpanded}
      data-testid="timeline-day-header-title"
      onclick={() => (isExpanded = !isExpanded)}
    >
      {timelineDay.groupTitle}
    </button>
  {:else}
    <span class="w-full truncate first-letter:capitalize" {title}>
      {timelineDay.groupTitle}
    </span>
  {/if}
</div>
