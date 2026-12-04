<script lang="ts">
  import AssetViewerEvents from '#lib/components/AssetViewerEvents.svelte';
  import OnEvents from '#lib/components/OnEvents.svelte';
  import UserPageLayout from '#lib/components/layouts/UserPageLayout.svelte';
  import Portal from '#lib/elements/Portal.svelte';
  import { assetViewerManager } from '#lib/managers/asset-viewer-manager.svelte.ts';
  import { getAuthStatusQuery } from '#lib/queries/auth.query.ts';
  import { createPreloadedQuery, queryClient } from '#lib/queries/client.ts';
  import { searchLargeAssetsQuery } from '#lib/queries/search.query.ts';
  import { handlePromiseError } from '#lib/utils.ts';
  import { getNextAsset, getPreviousAsset, navigateToAsset } from '#lib/utils/asset-utils.ts';
  import { navigate } from '#lib/utils/navigation.ts';
  import type { AssetResponseDto } from '@immich/sdk';
  import { t } from 'svelte-i18n';
  import type { PageData } from './$types';
  import LargeAssetData from './LargeAssetData.svelte';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();

  const authStatus = createPreloadedQuery(getAuthStatusQuery);
  const largeAssetsOptions = $derived(searchLargeAssetsQuery(authStatus.data.isElevated));
  const query = createPreloadedQuery(() => largeAssetsOptions);
  const assets = $derived(query.data);
  let asset = $derived(data.asset);

  $effect(() => {
    if (asset) {
      assetViewerManager.setAsset(asset);
    }
  });

  const onRandom = async () => {
    if (assets.length === 0) {
      return undefined;
    }
    const index = Math.floor(Math.random() * assets.length);
    const asset = assets[index];
    await onViewAsset(asset);
    return asset;
  };

  const onAssetLeave = async ({ reason }: { reason: string }) => {
    if (reason !== 'trash') {
      return;
    }

    if (!(await navigateToAsset(assetCursor?.nextAsset)) && !(await navigateToAsset(assetCursor?.previousAsset))) {
      assetViewerManager.showAssetViewer(false);
    }
  };

  const onAssetsDelete = (assetIds: string[]) => {
    const ids = new Set(assetIds);
    queryClient.setQueryData(largeAssetsOptions.queryKey, (response) => {
      if (!response) {
        return;
      }
      const items = response.assets.items.filter(({ id }) => !ids.has(id));
      return { ...response, assets: { ...response.assets, items, count: items.length } };
    });
  };

  const onViewAsset = async (asset: AssetResponseDto) => {
    await navigate({ targetRoute: 'current', assetId: asset.id });
  };

  const assetCursor = $derived({
    current: assetViewerManager.asset!,
    nextAsset: getNextAsset(assets, assetViewerManager.asset),
    previousAsset: getPreviousAsset(assets, assetViewerManager.asset),
  });
</script>

<OnEvents {onAssetsDelete} />
<AssetViewerEvents {onAssetLeave} />

<UserPageLayout title={data.meta.title} scrollbar={true}>
  <div class="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
    {#if assets.length > 0}
      {#each assets as asset (asset.id)}
        <LargeAssetData {asset} {onViewAsset} />
      {/each}
    {:else}
      <p class="flex place-content-center place-items-center text-center text-lg dark:text-white">
        {$t('no_assets_to_show')}
      </p>
    {/if}
  </div>
</UserPageLayout>

{#if assetViewerManager.isViewing}
  {#await import('#lib/components/asset-viewer/AssetViewer.svelte') then { default: AssetViewer }}
    <Portal target="body">
      <AssetViewer
        cursor={assetCursor}
        showNavigation={assets.length > 1}
        {onRandom}
        onClose={() => {
          assetViewerManager.showAssetViewer(false);
          handlePromiseError(navigate({ targetRoute: 'current', assetId: null }));
        }}
      />
    </Portal>
  {/await}
{/if}
