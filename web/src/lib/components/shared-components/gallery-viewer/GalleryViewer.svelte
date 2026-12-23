<script lang="ts">
  import OnEvents from '#lib/components/OnEvents.svelte';
  import type { AssetCursor } from '#lib/components/asset-viewer/AssetViewer.svelte';
  import Thumbnail from '#lib/components/assets/thumbnail/Thumbnail.svelte';
  import Portal from '#lib/elements/Portal.svelte';
  import type { AssetMultiSelectManager } from '#lib/managers/asset-multi-select-manager.svelte.ts';
  import { assetViewerManager } from '#lib/managers/asset-viewer-manager.svelte.ts';
  import { castManager } from '#lib/managers/cast-manager.svelte.ts';
  import type { TimelineAsset, Viewport } from '#lib/managers/timeline-manager/types.ts';
  import AssetDeleteConfirmModal from '#lib/modals/AssetDeleteConfirmModal.svelte';
  import ShortcutsModal from '#lib/modals/ShortcutsModal.svelte';
  import { readPreloadedQuery } from '#lib/queries/client.ts';
  import { getUserConfigQuery } from '#lib/queries/config-user.query.ts';
  import { Route } from '#lib/route.ts';
  import { keyboardManager } from '#lib/stores/keyboard-manager.svelte.ts';
  import { showDeleteModal } from '#lib/stores/preferences.store.ts';
  import { handlePromiseError } from '#lib/utils.ts';
  import { deleteAssets } from '#lib/utils/actions.ts';
  import { getNextAsset, getPreviousAsset, navigateToAsset } from '#lib/utils/asset-utils.ts';
  import { NEARBY_PHOTO_COUNT, getNearbyCastSources } from '#lib/utils/cast/photo-source.ts';
  import { moveFocus } from '#lib/utils/focus-util.ts';
  import { handleError } from '#lib/utils/handle-error.ts';
  import { getJustifiedLayoutFromAssets } from '#lib/utils/layout-utils.ts';
  import { navigate } from '#lib/utils/navigation.ts';
  import { isTimelineAsset, toTimelineAsset } from '#lib/utils/timeline-util.ts';
  import { TUNABLES } from '#lib/utils/tunables.ts';
  import { type AssetResponseDto } from '@immich/sdk';
  import { modalManager, shortcuts, type ShortcutOptions } from '@immich/ui';
  import { debounce } from 'lodash-es';
  import { t } from 'svelte-i18n';
  import { goto } from '$app/navigation';

  const {
    TIMELINE: { INTERSECTION_EXPAND_TOP, INTERSECTION_EXPAND_BOTTOM },
  } = TUNABLES;

  type Props = {
    assets: AssetResponseDto[];
    viewerAssets?: AssetResponseDto[];
    assetInteraction: AssetMultiSelectManager;
    showArchiveIcon?: boolean;
    viewport: Viewport;
    onEndReached?: (() => void) | undefined;
    onAssetChange?: (asset: AssetResponseDto) => void;
    onAssetRemove?: (assetId: string) => void;
    showAssetName?: boolean;
    onReload?: (() => void) | undefined;
    pageHeaderOffset?: number;
    slidingWindowOffset?: number;
    arrowNavigation?: boolean;
    allowDeletion?: boolean;
  };

  let {
    assets = $bindable(),
    viewerAssets,
    assetInteraction,
    showArchiveIcon = false,
    viewport,
    onEndReached = undefined,
    onAssetChange,
    onAssetRemove,
    showAssetName = false,
    onReload = undefined,
    slidingWindowOffset = 0,
    pageHeaderOffset = 0,
    arrowNavigation = true,
    allowDeletion = true,
  }: Props = $props();

  const navigationAssets = $derived(viewerAssets ?? assets);

  const geometry = $derived(
    getJustifiedLayoutFromAssets(assets, {
      spacing: 2,
      heightTolerance: 0.5,
      rowHeight: Math.floor(viewport.width) < 850 ? 100 : 235,
      rowWidth: Math.floor(viewport.width),
    }),
  );

  const getStyle = (index: number) => {
    return `top: ${geometry.getTop(index)}px; left: ${geometry.getLeft(index)}px; width: ${geometry.getWidth(index)}px; height: ${geometry.getHeight(index)}px;`;
  };

  const isInOrNearViewport = (index: number) => {
    const window = slidingWindow;
    const top = geometry.getTop(index);
    return top + pageHeaderOffset < window.bottom && top + geometry.getHeight(index) > window.top;
  };

  let lastAssetMouseEvent: TimelineAsset | null = $state(null);
  let scrollTop = $state(0);

  let slidingWindow = $derived.by(() => {
    const top = (scrollTop || 0) - slidingWindowOffset - INTERSECTION_EXPAND_TOP;
    const bottom = top + viewport.height + slidingWindowOffset + INTERSECTION_EXPAND_BOTTOM;
    return {
      top,
      bottom,
    };
  });

  const updateCurrentAsset = (asset: AssetResponseDto) => {
    const index = assets.findIndex((oldAsset) => oldAsset.id === asset.id);
    assets[index] = asset;
    onAssetChange?.(asset);
  };

  const updateSlidingWindow = () => (scrollTop = document.scrollingElement?.scrollTop ?? 0);

  const debouncedOnEndReached = debounce(() => onEndReached?.(), 750, { maxWait: 100, leading: true });

  let lastEndReachedHeight = 0;
  $effect(() => {
    if (geometry.containerHeight - slidingWindow.bottom > viewport.height) {
      return;
    }

    const contentHeight = geometry.containerHeight;
    if (lastEndReachedHeight !== contentHeight) {
      debouncedOnEndReached();
      lastEndReachedHeight = contentHeight;
    }
  });

  const selectAllAssets = () => {
    assetInteraction.selectAssets(assets.map((a) => toTimelineAsset(a)));
  };

  const handleSelectAssets = (asset: TimelineAsset) => {
    if (!asset) {
      return;
    }
    const deselect = assetInteraction.hasSelectedAsset(asset.id);

    // Select/deselect already loaded assets
    if (deselect) {
      for (const candidate of assetInteraction.candidates) {
        assetInteraction.removeAssetFromMultiselectGroup(candidate.id);
      }
      assetInteraction.removeAssetFromMultiselectGroup(asset.id);
    } else {
      for (const candidate of assetInteraction.candidates) {
        assetInteraction.selectAsset(candidate);
      }
      assetInteraction.selectAsset(asset);
    }

    assetInteraction.clearCandidates();
    assetInteraction.setAssetSelectionStart(deselect ? null : asset);
  };

  const handleSelectAssetCandidates = (asset: TimelineAsset | null) => {
    if (asset) {
      selectAssetCandidates(asset);
    }
    lastAssetMouseEvent = asset;
  };

  const selectAssetCandidates = (endAsset: TimelineAsset) => {
    if (!keyboardManager.shift) {
      return;
    }

    const startAsset = assetInteraction.startAsset;
    if (!startAsset) {
      return;
    }

    let start = assets.findIndex((a) => a.id === startAsset.id);
    let end = assets.findIndex((a) => a.id === endAsset.id);

    if (start > end) {
      [start, end] = [end, start];
    }

    assetInteraction.setAssetSelectionCandidates(assets.slice(start, end + 1).map((a) => toTimelineAsset(a)));
  };

  const onSelectStart = (event: Event) => {
    if (assetInteraction.selectionActive && keyboardManager.shift) {
      event.preventDefault();
    }
  };

  const onDelete = () => {
    const hasTrashedAsset = assetInteraction.assets.some((asset) => asset.isTrashed);
    handlePromiseError(trashOrDelete(hasTrashedAsset));
  };

  const trashOrDelete = async (force: boolean = false) => {
    const forceOrNoTrash = force || !readPreloadedQuery(getUserConfigQuery()).trash.enabled;
    const selectedAssets = assetInteraction.assets;

    if ($showDeleteModal && forceOrNoTrash) {
      const confirmed = await modalManager.show(AssetDeleteConfirmModal, { size: selectedAssets.length });
      if (!confirmed) {
        return;
      }
    }

    await deleteAssets(
      forceOrNoTrash,
      (assetIds) => (assets = assets.filter((asset) => !assetIds.includes(asset.id))),
      selectedAssets,
      onReload,
    );

    assetInteraction.clear();
  };

  const focusNextAsset = () => moveFocus((element) => element.dataset.thumbnailFocusContainer !== undefined, 'next');
  const focusPreviousAsset = () =>
    moveFocus((element) => element.dataset.thumbnailFocusContainer !== undefined, 'previous');

  let isShortcutModalOpen = false;

  const handleOpenShortcutModal = async () => {
    if (isShortcutModalOpen) {
      return;
    }

    isShortcutModalOpen = true;
    await modalManager.show(ShortcutsModal, {});
    isShortcutModalOpen = false;
  };

  const shortcutList = $derived(
    (() => {
      if (assetViewerManager.isViewing) {
        return [];
      }

      const shortcuts: ShortcutOptions[] = [
        { shortcut: { key: '?', shift: true }, onShortcut: handleOpenShortcutModal },
        { shortcut: { key: '/' }, onShortcut: () => goto(Route.explore()) },
        { shortcut: { key: 'A', ctrl: true }, onShortcut: () => selectAllAssets() },
        ...(arrowNavigation
          ? [
              { shortcut: { key: 'ArrowRight' }, preventDefault: false, onShortcut: focusNextAsset },
              { shortcut: { key: 'ArrowLeft' }, preventDefault: false, onShortcut: focusPreviousAsset },
            ]
          : []),
      ];

      if (assetInteraction.selectionActive) {
        shortcuts.push(
          { shortcut: { key: 'Escape' }, onShortcut: () => assetInteraction.clear() },
          { shortcut: { key: 'D', ctrl: true }, onShortcut: () => assetInteraction.clear() },
        );
        if (allowDeletion) {
          shortcuts.push(
            { shortcut: { key: 'Delete' }, onShortcut: onDelete },
            { shortcut: { key: 'Delete', shift: true }, onShortcut: () => trashOrDelete(true) },
          );
        }
      }

      return shortcuts;
    })(),
  );

  const handleRandom = async (): Promise<{ id: string } | undefined> => {
    if (navigationAssets.length === 0) {
      return;
    }
    try {
      const randomIndex = Math.floor(Math.random() * navigationAssets.length);
      const asset = navigationAssets[randomIndex];

      await navigateToAsset(asset);
      return asset;
    } catch (error) {
      handleError(error, $t('errors.cannot_navigate_next_asset'));
      return;
    }
  };

  const onAssetsRemove = async (assetIds: string[]) => {
    if (assetIds.includes(assetCursor.current.id)) {
      await removeViewedAsset();
    }
  };

  const onAssetUpdate = async ({ id, isArchived }: AssetResponseDto) => {
    const listedAsset = assets.find((asset) => asset.id === id);
    if (id === assetCursor.current.id && isArchived && listedAsset && !listedAsset.isArchived) {
      await removeViewedAsset();
    }
  };

  const removeViewedAsset = async () => {
    const { current, nextAsset, previousAsset } =
      listedCursor?.current.id === assetCursor.current.id ? listedCursor : assetCursor;
    assets = assets.filter(({ id }) => id !== current.id);
    await (assets.length === 0
      ? navigate({ targetRoute: 'current', assetId: null })
      : navigateToAsset(nextAsset ?? previousAsset));
    onAssetRemove?.(current.id);
  };

  const assetMouseEventHandler = (asset: TimelineAsset | null) => {
    if (assetInteraction.selectionActive) {
      handleSelectAssetCandidates(asset);
    }
  };

  $effect(() => {
    if (!lastAssetMouseEvent) {
      assetInteraction.clearCandidates();
    }
  });

  $effect(() => {
    if (!keyboardManager.shift) {
      assetInteraction.clearCandidates();
    }
  });

  $effect(() => {
    if (keyboardManager.shift && lastAssetMouseEvent) {
      selectAssetCandidates(lastAssetMouseEvent);
    }
  });

  const assetCursor = $derived<AssetCursor>({
    current: assetViewerManager.asset!,
    nextAsset: getNextAsset(navigationAssets, assetViewerManager.asset),
    previousAsset: getPreviousAsset(navigationAssets, assetViewerManager.asset),
  });

  $effect(() => {
    if (!castManager.isCasting) {
      return;
    }
    const index = navigationAssets.findIndex(({ id }) => id === assetViewerManager.asset?.id);
    if (index === -1) {
      return;
    }
    const previousAssets = navigationAssets.slice(Math.max(0, index - NEARBY_PHOTO_COUNT), index).reverse();
    const nextAssets = navigationAssets.slice(index + 1, index + 1 + NEARBY_PHOTO_COUNT);
    const photos = getNearbyCastSources(
      previousAssets.map((asset) => toTimelineAsset(asset)),
      nextAssets.map((asset) => toTimelineAsset(asset)),
    );
    handlePromiseError(castManager.preloadPhotos(photos));
  });

  let listedCursor = $state<AssetCursor>();
  $effect(() => {
    if (navigationAssets.some(({ id }) => id === assetCursor.current?.id)) {
      listedCursor = assetCursor;
    }
  });
</script>

<svelte:window {@attach shortcuts(shortcutList)} />
<svelte:document onselectstart={onSelectStart} onscroll={() => updateSlidingWindow()} />

{#if assets.length > 0}
  <div
    style:position="relative"
    style:height={geometry.containerHeight + 'px'}
    style:width={geometry.containerWidth + 'px'}
  >
    {#each assets as asset, index (asset.id + '-' + index)}
      {#if isInOrNearViewport(index)}
        <div class="absolute" style:overflow="clip" style={getStyle(index)}>
          {const currentAsset = $derived(toTimelineAsset(asset))}
          <Thumbnail
            onClick={() => {
              if (assetInteraction.selectionActive) {
                handleSelectAssets(currentAsset);
                return;
              }
              void navigateToAsset(asset);
            }}
            onSelect={() => handleSelectAssets(currentAsset)}
            onPreview={assetInteraction.selectionActive ? () => void navigateToAsset(asset) : undefined}
            onMouseEvent={() => assetMouseEventHandler(currentAsset)}
            {showArchiveIcon}
            asset={currentAsset}
            selected={assetInteraction.hasSelectedAsset(currentAsset.id)}
            selectionCandidate={assetInteraction.hasSelectionCandidate(currentAsset.id)}
            thumbnailWidth={geometry.getWidth(index)}
            thumbnailHeight={geometry.getHeight(index)}
          />
          {#if showAssetName && !isTimelineAsset(asset)}
            <div
              class="absolute bottom-0 w-full overflow-clip bg-slate-50/75 bg-linear-to-t p-1 text-center font-mono text-xs font-semibold text-ellipsis whitespace-pre-wrap dark:bg-slate-800/75"
            >
              {asset.originalFileName}
            </div>
          {/if}
        </div>
      {/if}
    {/each}
  </div>
{/if}

<!-- Overlay Asset Viewer -->
{#if assetViewerManager.isViewing}
  <Portal target="body">
    {#await import('#lib/components/asset-viewer/AssetViewer.svelte') then { default: AssetViewer }}
      <OnEvents onAssetsDelete={onAssetsRemove} onAssetsArchive={onAssetsRemove} {onAssetUpdate} />
      <AssetViewer
        cursor={assetCursor}
        onRandom={handleRandom}
        onAssetChange={updateCurrentAsset}
        onClose={() => {
          assetViewerManager.showAssetViewer(false);
          handlePromiseError(navigate({ targetRoute: 'current', assetId: null }));
        }}
      />
    {/await}
  </Portal>
{/if}
