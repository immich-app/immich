<script lang="ts">
  import UserPageLayout from '#lib/components/layouts/UserPageLayout.svelte';
  import EmptyPlaceholder from '#lib/components/shared-components/EmptyPlaceholder.svelte';
  import OpenStreetMapCredit from '#lib/components/shared-components/OpenStreetMapCredit.svelte';
  import { landmarkRenderBatch } from '#lib/constants.ts';
  import Portal from '#lib/elements/Portal.svelte';
  import SearchBar from '#lib/elements/SearchBar.svelte';
  import { assetViewerManager } from '#lib/managers/asset-viewer-manager.svelte.ts';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { getAssetInfoQuery } from '#lib/queries/asset.query.ts';
  import { createPreloadedQuery, queryClient } from '#lib/queries/client.ts';
  import { getLandmarkSummaryQuery } from '#lib/queries/search.query.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import { formatLocationLine, getLandmarkKey } from '#lib/utils/location-utils.ts';
  import { normalizeSearchString } from '#lib/utils/string-utils.ts';
  import { AssetMediaSize } from '@immich/sdk';
  import { t } from 'svelte-i18n';

  const query = createPreloadedQuery(getLandmarkSummaryQuery);
  const landmarks = $derived(query.data.landmarks);

  let searchQuery = $state('');

  const filteredLandmarks = $derived.by(() => {
    const normalized = normalizeSearchString(searchQuery);
    return normalized
      ? landmarks.filter((item) => normalizeSearchString(formatLocationLine(item)).includes(normalized))
      : landmarks;
  });

  // A large library has hundreds of thousands of landmarks, too many cards to build at once.
  let renderedCount = $derived(filteredLandmarks.length > 0 ? landmarkRenderBatch : 0);
  const renderedLandmarks = $derived(filteredLandmarks.slice(0, renderedCount));
  let sentinel = $state<HTMLElement>();

  const observer = new IntersectionObserver((entries) => {
    if (entries.some(({ isIntersecting }) => isIntersecting)) {
      renderedCount += landmarkRenderBatch;
    }
  });

  $effect(() => {
    if (!sentinel || renderedCount >= filteredLandmarks.length) {
      return;
    }

    observer.observe(sentinel);
    return () => observer.disconnect();
  });

  const onViewAsset = async (id: string) => {
    const asset = await queryClient.query(getAssetInfoQuery({ ...authManager.params, id }));
    assetViewerManager.setAsset(asset);
  };

  const assetCursor = $derived({
    current: assetViewerManager.asset!,
  });
</script>

<UserPageLayout
  title={$t('landmarks')}
  description={filteredLandmarks.length === 0 ? undefined : `(${filteredLandmarks.length.toLocaleString($locale)})`}
>
  {#snippet buttons()}
    <div class="h-10 w-48 sm:w-60 2xl:w-80">
      <SearchBar placeholder={$t('search_landmarks')} bind:name={searchQuery} showLoadingSpinner={false} />
    </div>
  {/snippet}

  {#if filteredLandmarks.length > 0}
    <div class="mt-4 flex flex-row flex-wrap gap-4">
      {#each renderedLandmarks as item (getLandmarkKey(item))}
        <button type="button" class="relative" onclick={() => onViewAsset(item.coverAssetId)}>
          <div
            class="flex w-[calc((100vw-(72px+5rem))/2)] max-w-39 justify-center overflow-hidden rounded-xl brightness-75 filter"
          >
            <img
              src={getAssetMediaUrl({ id: item.coverAssetId, size: AssetMediaSize.Thumbnail })}
              alt={item.landmark}
              class="size-39 object-cover"
              loading="lazy"
            />
          </div>
          <span class="absolute bottom-2 w-full px-1 text-center text-white backdrop-blur-[1px] hover:cursor-pointer">
            <span class="block truncate text-sm font-medium">{item.landmark}</span>
            {#if item.city}
              <span class="block truncate text-xs opacity-90">{item.city}</span>
            {/if}
            <span class="block text-xs opacity-90">{$t('items_count', { values: { count: item.assetCount } })}</span>
          </span>
        </button>
      {/each}
    </div>
    {#if renderedCount < filteredLandmarks.length}
      <div bind:this={sentinel} class="h-px"></div>
    {/if}
  {:else}
    <EmptyPlaceholder text={$t('no_landmarks')} class="mx-auto mt-10" />
  {/if}

  {#if landmarks.length > 0}
    <div class="mt-6 flex justify-end">
      <OpenStreetMapCredit />
    </div>
  {/if}
</UserPageLayout>

{#if assetViewerManager.isViewing}
  {#await import('#lib/components/asset-viewer/AssetViewer.svelte') then { default: AssetViewer }}
    <Portal target="body">
      <AssetViewer
        cursor={assetCursor}
        showNavigation={false}
        onClose={() => assetViewerManager.showAssetViewer(false)}
      />
    </Portal>
  {/await}
{/if}
