<script lang="ts">
  import UserPageLayout from '#lib/components/layouts/UserPageLayout.svelte';
  import EmptyPlaceholder from '#lib/components/shared-components/EmptyPlaceholder.svelte';
  import OpenStreetMapCredit from '#lib/components/shared-components/OpenStreetMapCredit.svelte';
  import { timeDebounceOnSearch } from '#lib/constants.ts';
  import Portal from '#lib/elements/Portal.svelte';
  import SearchBar from '#lib/elements/SearchBar.svelte';
  import { assetViewerManager } from '#lib/managers/asset-viewer-manager.svelte.ts';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { getAssetInfoQuery } from '#lib/queries/asset.query.ts';
  import { createInfiniteQuery, queryClient } from '#lib/queries/client.ts';
  import { getLandmarksQuery } from '#lib/queries/search.query.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import { getLandmarkKey } from '#lib/utils/location-utils.ts';
  import { AssetMediaSize } from '@immich/sdk';
  import { Button } from '@immich/ui';
  import { keepPreviousData } from '@tanstack/svelte-query';
  import { debounce, uniqBy } from 'lodash-es';
  import { onDestroy } from 'svelte';
  import { t } from 'svelte-i18n';

  let searchQuery = $state('');
  let debouncedQuery = $state('');
  const updateDebouncedQuery = debounce((value: string) => (debouncedQuery = value), timeDebounceOnSearch);
  $effect(() => {
    updateDebouncedQuery(searchQuery.trim());
  });
  onDestroy(() => updateDebouncedQuery.cancel());

  // A large library has hundreds of thousands of landmarks, so the page loads them a page at a time as it scrolls.
  const query = createInfiniteQuery(() => ({
    ...getLandmarksQuery(debouncedQuery),
    placeholderData: keepPreviousData,
  }));
  // Paging by offset can repeat a landmark when the library changes between two pages.
  const landmarks = $derived(uniqBy(query.data?.pages.flatMap(({ items }) => items) ?? [], getLandmarkKey));
  const total = $derived(query.data?.pages[0]?.total ?? 0);
  let sentinel = $state<HTMLElement>();

  const observer = new IntersectionObserver((entries) => {
    if (entries.some(({ isIntersecting }) => isIntersecting)) {
      void query.fetchNextPage();
    }
  });

  $effect(() => {
    if (!sentinel) {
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

<UserPageLayout title={$t('landmarks')} description={total === 0 ? undefined : `(${total.toLocaleString($locale)})`}>
  {#snippet buttons()}
    <div class="h-10 w-48 sm:w-60 2xl:w-80">
      <SearchBar placeholder={$t('search_landmarks')} bind:name={searchQuery} showLoadingSpinner={false} />
    </div>
  {/snippet}

  {#if landmarks.length > 0}
    <div class="mt-4 flex flex-row flex-wrap gap-4">
      {#each landmarks as item (getLandmarkKey(item))}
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
    <!-- After a failed page the sentinel would intersect again at once and repeat the request without end. -->
    {#if query.isFetchNextPageError}
      <div class="mt-6 flex justify-center">
        <Button
          size="medium"
          color="secondary"
          loading={query.isFetchingNextPage}
          onclick={() => query.fetchNextPage()}
        >
          {$t('retry')}
        </Button>
      </div>
    {:else if query.hasNextPage && !query.isFetchingNextPage}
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
