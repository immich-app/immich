<script lang="ts">
  import { scrollMemoryClearer } from '#lib/actions/scroll-memory.svelte.ts';
  import ActionMenuItem from '#lib/components/ActionMenuItem.svelte';
  import OnEvents from '#lib/components/OnEvents.svelte';
  import BirthdayConfetti from '#lib/components/memories/BirthdayConfetti.svelte';
  import ButtonContextMenu from '#lib/components/shared-components/context-menu/ButtonContextMenu.svelte';
  import MenuOption from '#lib/components/shared-components/context-menu/MenuOption.svelte';
  import GalleryViewer from '#lib/components/shared-components/gallery-viewer/GalleryViewer.svelte';
  import AssetSelectControlBar from '#lib/components/timeline/AssetSelectControlBar.svelte';
  import DeleteAssetsAction from '#lib/components/timeline/actions/DeleteAssetsAction.svelte';
  import DownloadAction from '#lib/components/timeline/actions/DownloadAction.svelte';
  import { assetMultiSelectManager } from '#lib/managers/asset-multi-select-manager.svelte.ts';
  import { assetViewerManager } from '#lib/managers/asset-viewer-manager.svelte.ts';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { historyManager } from '#lib/managers/history-manager.ts';
  import { memoryManager } from '#lib/managers/memory-manager.svelte.ts';
  import { onResourceDelete } from '#lib/managers/resource-manager.svelte.ts';
  import type { TimelineAsset, Viewport } from '#lib/managers/timeline-manager/types.ts';
  import { getAssetInfoQuery } from '#lib/queries/asset.query.ts';
  import { createPreloadedQuery, createQuery } from '#lib/queries/client.ts';
  import { searchMemoriesQuery } from '#lib/queries/memory.query.ts';
  import { Route } from '#lib/route.ts';
  import { getAssetBulkActions } from '#lib/services/asset.service.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { getAssetMediaUrl, handlePromiseError, memoryLaneTitle } from '#lib/utils.ts';
  import { fromISODateTimeUTC, toTimelineAsset } from '#lib/utils/timeline-util.ts';
  import { AssetMediaSize, AssetTypeEnum, MemoryType } from '@immich/sdk';
  import { ActionButton, CommandPaletteDefaultProvider, Icon, IconButton, Text, shortcuts } from '@immich/ui';
  import {
    mdiCakeVariant,
    mdiCardsOutline,
    mdiChevronDown,
    mdiChevronLeft,
    mdiChevronRight,
    mdiChevronUp,
    mdiClose,
    mdiDotsVertical,
    mdiHeart,
    mdiHeartOutline,
    mdiImageMinusOutline,
    mdiImageSearch,
    mdiPause,
    mdiPlay,
    mdiSelectAll,
    mdiVolumeHigh,
    mdiVolumeOff,
  } from '@mdi/js';
  import { DateTime } from 'luxon';
  import 'media-chrome/media-mute-button';
  import { untrack } from 'svelte';
  import { t } from 'svelte-i18n';
  import type { Attachment } from 'svelte/attachments';
  import { Tween } from 'svelte/motion';
  import { afterNavigate, goto } from '$app/navigation';
  import { page } from '$app/state';
  import MemoryPhotoViewer from './MemoryPhotoViewer.svelte';
  import MemoryVideoViewer from './MemoryVideoViewer.svelte';

  let memoryGallery: HTMLElement | undefined = $state();
  let memoryWrapper: HTMLElement | undefined = $state();
  let galleryInView = $state(false);
  let galleryFirstLoad = $state(true);
  let playerInitialized = $state(false);
  let paused = $state(false);
  const filters = memoryManager.filters;
  const memories = createPreloadedQuery(() => searchMemoriesQuery(filters));
  const current = $derived(memoryManager.getCurrent(memories.data));
  onResourceDelete(
    () => current && `/memories/${current.memory.id}`,
    () => void goto(memoryManager.memoriesHref, { replace: true, reset: false }),
  );
  const currentAssetId = $derived(current?.asset.id);
  // where the asset sits in its memory, for the progress bar and counter
  const assetIndex = $derived(current ? current.memory.assets.findIndex(({ id }) => id === currentAssetId) : -1);
  const queries = {
    asset: createQuery(() => ({
      ...getAssetInfoQuery({ ...authManager.params, id: currentAssetId ?? '' }),
      enabled: !!currentAssetId,
      meta: { error: { toast: 'error_retrieving_asset_information' } },
    })),
  };
  let currentTimelineAssets = $derived(current?.memory.assets ?? []);

  const birthdayAge = $derived.by(() => {
    if (current?.memory.type !== MemoryType.Birthday) {
      return;
    }

    const age = current.asset.localDateTime.year - current.memory.data.year;
    return age >= 0 ? age : undefined;
  });

  let viewerHeight = $state(0);

  const viewport: Viewport = $state({ width: 0, height: 0 });
  // need to include padding in the viewport for gallery
  const galleryViewport: Viewport = $derived({ height: viewport.height, width: viewport.width - 32 });
  let progressBarController: Tween<number> | undefined = $state(undefined);
  let videoPlayer: HTMLVideoElement | undefined = $state();
  const handleNavigate = async (href: string | undefined) => {
    if (assetViewerManager.isViewing || !href) {
      return;
    }

    await goto(href, { replace: true, reset: false });
  };

  const setProgressDuration = (asset: TimelineAsset) => {
    progressBarController = new Tween<number>(0, {
      duration: (from: number, to: number) =>
        to ? (asset.isVideo ? asset.duration! : authManager.preferences.memories.duration * 1000) * (to - from) : 0,
    });
  };

  const goBack = () => historyManager.back(memoryManager.memoriesHref);
  const handleSelectAll = () =>
    assetMultiSelectManager.selectAssets(current?.memory.assets.map((a) => toTimelineAsset(a)) || []);

  const handleAction = async (callingContext: string, action: 'reset' | 'pause' | 'play') => {
    // leaving these log statements here as comments. Very useful to figure out what's going on during dev!
    // console.log(`handleAction[${callingContext}] called with: ${action}`);
    if (!progressBarController) {
      // console.log(`handleAction[${callingContext}] NOT READY!`);
      return;
    }

    switch (action) {
      case 'play': {
        try {
          paused = false;
          await videoPlayer?.play();
          await progressBarController.set(1);
        } catch (error) {
          // this may happen if browser blocks auto-play of the video on first page load. This can either be a setting
          // or just default in certain browsers on page load without any DOM interaction by user.
          console.error(`handleAction[${callingContext}] videoPlayer play problem: ${error}`);
          paused = true;
          await progressBarController.set(0);
        }
        break;
      }

      case 'pause': {
        paused = true;
        videoPlayer?.pause();
        await progressBarController.set(progressBarController.current);
        break;
      }

      case 'reset': {
        paused = false;
        videoPlayer?.pause();
        await progressBarController.set(0);
        break;
      }
    }
  };

  const handleProgress = async (progress: number) => {
    if (!progressBarController) {
      return;
    }

    if (progress === 1 && !paused) {
      if (current?.nextHref) {
        await handleNavigate(current.nextHref);
      } else {
        await handleAction('handleProgressLast', 'pause');
      }
    }
  };

  const toProgressPercentage = (index: number) => {
    if (!progressBarController || assetIndex === -1) {
      return 0;
    }
    if (index < assetIndex) {
      return 100;
    }
    if (index > assetIndex) {
      return 0;
    }
    return progressBarController.current * 100;
  };

  const handleHideAssets = (ids: string[]) => handlePromiseError(memoryManager.hideAssets(current, ids));

  const handleGalleryScrollsIntoView = () => {
    galleryInView = true;
    handlePromiseError(handleAction('galleryInView', 'pause'));
  };

  const handleGalleryScrollsOutOfView = () => {
    galleryInView = false;
    // only call play after the first page load. When page first loads the gallery will not be visible
    // and calling play here will result in duplicate invocation.
    // also check if the element is visible to avoid playback in the background
    if (!galleryFirstLoad && videoPlayer?.checkVisibility()) {
      handlePromiseError(handleAction('galleryOutOfView', 'play'));
    }
    galleryFirstLoad = false;
  };

  const galleryObserver: Attachment<HTMLElement> = (element) => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          handleGalleryScrollsIntoView();
        } else {
          handleGalleryScrollsOutOfView();
        }
      },
      { rootMargin: '0px 0px -200px 0px' },
    );

    observer.observe(element);
    return () => observer.disconnect();
  };

  const initCurrent = () => {
    // Adjust the progress bar duration to the video length
    if (current) {
      setProgressDuration(current.asset);
    }
    playerInitialized = false;
    initPlayer();
  };

  const resetAndPlay = () => {
    handlePromiseError(handleAction('resetAndPlay', 'reset'));
    handlePromiseError(handleAction('resetAndPlay', 'play'));
  };

  const initPlayer = () => {
    const isVideo = current && current.asset.isVideo;
    const isVideoAssetButPlayerHasNotLoadedYet = isVideo && !videoPlayer;
    if (playerInitialized || isVideoAssetButPlayerHasNotLoadedYet) {
      return;
    }
    if (assetViewerManager.isViewing) {
      handlePromiseError(handleAction('initPlayer[AssetViewOpen]', 'pause'));
    } else if (isVideo) {
      // Image assets will start playing when the image is loaded. Only autostart video assets.
      resetAndPlay();
    }
    playerInitialized = true;
  };

  afterNavigate(({ type }) => {
    if (type === 'popstate' && page.url.href !== location.href) {
      void goto(page.url.href, { replace: true, reset: false });
    }
  });

  $effect(() => {
    // restart playback whenever the current asset changes
    void currentAssetId;
    untrack(initCurrent);
  });

  $effect(() => {
    if (current) {
      return;
    }

    handlePromiseError(goto(memoryManager.memoriesHref, { replace: true, reset: false }));
  });

  $effect(() => {
    if (progressBarController) {
      handlePromiseError(handleProgress(progressBarController.current));
    }
  });

  $effect(() => {
    if (videoPlayer) {
      initPlayer();
    }
  });
</script>

<svelte:window
  {@attach shortcuts(
    assetViewerManager.isViewing
      ? []
      : [
          { shortcut: { key: 'ArrowRight' }, onShortcut: () => handleNavigate(current?.nextHref) },
          { shortcut: { key: 'd' }, onShortcut: () => handleNavigate(current?.nextHref) },
          { shortcut: { key: 'ArrowLeft' }, onShortcut: () => handleNavigate(current?.previousHref) },
          { shortcut: { key: 'a' }, onShortcut: () => handleNavigate(current?.previousHref) },
          { shortcut: { key: 'Escape' }, onShortcut: goBack },
        ],
  )}
/>

<OnEvents onAssetsArchive={handleHideAssets} onAssetsDelete={handleHideAssets} />

{#if assetMultiSelectManager.selectionActive}
  <div class="dark sticky top-0 z-1">
    <AssetSelectControlBar>
      {const Actions = $derived(getAssetBulkActions($t))}
      <CommandPaletteDefaultProvider name={$t('assets')} actions={Object.values(Actions)} />

      <ActionButton action={Actions.CreateSharedLink} />
      <IconButton
        shape="round"
        color="secondary"
        variant="ghost"
        aria-label={$t('select_all')}
        icon={mdiSelectAll}
        onclick={handleSelectAll}
      />

      <ActionButton action={Actions.AddToAlbum} />

      <ActionButton action={Actions.Favorite} />
      <ActionButton action={Actions.Unfavorite} />

      <ButtonContextMenu icon={mdiDotsVertical} title={$t('menu')}>
        <DownloadAction menuItem />
        <ActionMenuItem action={Actions.ChangeDate} />
        <ActionMenuItem action={Actions.ChangeDescription} />
        <ActionMenuItem action={Actions.ChangeLocation} />
        <ActionMenuItem action={Actions.Archive} />
        <ActionMenuItem action={Actions.Tag} />
        <DeleteAssetsAction menuItem onAssetDelete={handleHideAssets} />
      </ButtonContextMenu>
    </AssetSelectControlBar>
  </div>
{/if}

<section
  data-testid="memory-viewer"
  data-sveltekit-reset={false}
  class="dark w-full bg-immich-dark-gray text-white"
  {@attach scrollMemoryClearer({ routeStartsWith: Route.memories() })}
  bind:this={memoryWrapper}
  bind:clientHeight={viewport.height}
  bind:clientWidth={viewport.width}
>
  {#if current}
    {#key current.memory.id}
      {#if current.memory.type === MemoryType.Birthday}
        <div class="pointer-events-none fixed inset-x-0 -top-12 z-1 flex h-screen justify-center overflow-hidden">
          <BirthdayConfetti
            x={[-5, 5]}
            y={[0, 0.1]}
            delay={[0, 1500]}
            duration={4000}
            amount={200}
            fallDistance="100vh"
          />
        </div>
      {/if}
    {/key}
    <div class="dark grid grid-cols-[100%] p-2 max-md:h-auto max-md:flex-col md:grid-cols-[25%_50%_25%] md:p-4">
      {#if current}
        <div class="flex items-center gap-2 md:gap-6">
          <IconButton
            shape="round"
            variant="ghost"
            color="secondary"
            icon={mdiClose}
            aria-label={$t('close')}
            size="large"
            onclick={goBack}
          />
          <p class="flex items-center gap-2 text-lg">
            {#if current.memory.type === MemoryType.Birthday}
              <Icon icon={mdiCakeVariant} size="1.25em" />
            {/if}
            {$memoryLaneTitle(current.memory)}
          </p>
        </div>
      {/if}

      <div class="dark flex w-full place-content-center place-items-center gap-2">
        <IconButton
          shape="round"
          variant="ghost"
          color="secondary"
          aria-label={paused ? $t('play_memories') : $t('pause_memories')}
          icon={paused ? mdiPlay : mdiPause}
          onclick={() => handlePromiseError(handleAction('PlayPauseButtonClick', paused ? 'play' : 'pause'))}
        />

        {#each current.memory.assets as asset, index (asset.id)}
          <a
            class="relative grow py-2"
            href={current.getAssetHref(asset.id)}
            aria-label={$t('view')}
            data-sveltekit-replacestate
          >
            <span class="absolute inset-s-0 h-0.5 w-full bg-gray-500"></span>
            <span class="absolute inset-s-0 h-0.5 bg-white" style:width={`${toProgressPercentage(index)}%`}></span>
          </a>
        {/each}

        <Text size="small">
          {$t('x_of_total', {
            values: {
              x: (assetIndex + 1).toLocaleString($locale),
              total: current.memory.assets.length.toLocaleString($locale),
            },
          })}
        </Text>

        {#if currentTimelineAssets.some((asset) => asset.type === AssetTypeEnum.Video)}
          <media-mute-button
            mediacontroller={videoPlayer ? 'memory-video' : ''}
            disabled={!videoPlayer}
            class="rounded-full bg-transparent outline-offset-2 outline-dark focus-visible:outline-2"
            style="--media-focus-box-shadow: none;"
          >
            <IconButton
              slot="off"
              disabled={!videoPlayer}
              tabindex={-1}
              shape="round"
              variant="ghost"
              color="secondary"
              aria-label={$t('unmute_memories')}
              icon={mdiVolumeOff}
              onclick={() => {}}
            />
            <IconButton
              slot="high"
              disabled={!videoPlayer}
              tabindex={-1}
              shape="round"
              variant="ghost"
              color="secondary"
              aria-label={$t('mute_memories')}
              icon={mdiVolumeHigh}
              onclick={() => {}}
            />
          </media-mute-button>
        {/if}
      </div>
    </div>

    {#if galleryInView}
      <div
        class="dark fixed inset-s-1/2 top-10 z-1 -translate-x-1/2 transition-opacity"
        class:opacity-0={!galleryInView}
        class:opacity-100={galleryInView}
      >
        <button
          type="button"
          onclick={() => memoryWrapper?.scrollIntoView({ behavior: 'smooth' })}
          disabled={!galleryInView}
        >
          <IconButton
            shape="round"
            color="secondary"
            aria-label={$t('hide_gallery')}
            icon={mdiChevronUp}
            onclick={() => {}}
          />
        </button>
      </div>
    {/if}
    <!-- Viewer -->
    <section class="overflow-hidden pt-6 md:pt-0" bind:clientHeight={viewerHeight}>
      <div
        class="ms-[-100%] box-border flex h-[calc(100vh-224px)] w-[300%] items-center justify-center gap-10 overflow-hidden md:h-[calc(100vh-180px)]"
      >
        <!-- PREVIOUS MEMORY -->
        <div class="h-1/2 w-[20vw] rounded-2xl {current.previousMemory ? 'opacity-25 hover:opacity-70' : 'opacity-0'}">
          {#if current.previousMemory}
            <a
              class="relative block size-full rounded-2xl"
              href={current.previousMemory.href}
              data-sveltekit-replacestate
            >
              <img
                class="size-full rounded-2xl object-cover"
                src={getAssetMediaUrl({ id: current.previousMemory.assetId, size: AssetMediaSize.Preview })}
                alt={$t('previous_memory')}
                draggable="false"
              />

              <div class="absolute inset-e-4 bottom-4 text-start text-white">
                <p class="text-xs font-semibold text-gray-200 uppercase">{$t('previous')}</p>
                <p class="text-xl">{current.previousMemory.title}</p>
              </div>
            </a>
          {/if}
        </div>

        <!-- CURRENT MEMORY -->
        <div
          class="main-view relative flex h-full w-[70vw] place-content-center place-items-center rounded-2xl bg-black"
        >
          <div class="relative size-full rounded-2xl bg-black">
            {#key current.asset.id}
              {#if current.asset.isVideo}
                <MemoryVideoViewer asset={current.asset} bind:videoPlayer />
              {:else}
                <MemoryPhotoViewer asset={current.asset} onImageLoad={resetAndPlay} />
              {/if}
            {/key}

            <div
              class="dark absolute inset-e-0 bottom-0 flex h-full flex-col items-end justify-between gap-2 p-2 transition-all"
              class:opacity-0={galleryInView}
              class:opacity-100={!galleryInView}
            >
              <div class="flex items-center">
                <IconButton
                  icon={current.memory.isSaved ? mdiHeart : mdiHeartOutline}
                  shape="round"
                  variant="ghost"
                  color="secondary"
                  aria-label={current.memory.isSaved ? $t('unfavorite') : $t('favorite')}
                  onclick={() => memoryManager.toggleSaved(current)}
                />
                <!-- <IconButton
                  icon={mdiShareVariantOutline}
                  shape="round"
                  variant="ghost"
                  size="giant"
                  color="secondary"
                  aria-label={$t('share')}
                /> -->
                <ButtonContextMenu
                  icon={mdiDotsVertical}
                  title={$t('menu')}
                  onclick={() => handlePromiseError(handleAction('ContextMenuClick', 'pause'))}
                  direction="left"
                  size="medium"
                  align="bottom-right"
                >
                  <MenuOption
                    onClick={() => memoryManager.deleteCurrentMemory(current)}
                    text={$t('remove_memory')}
                    icon={mdiCardsOutline}
                  />
                  <MenuOption
                    onClick={() => memoryManager.deleteCurrentAsset(current)}
                    text={$t('remove_photo_from_memory')}
                    icon={mdiImageMinusOutline}
                  />
                  <!-- shortcut={{ key: 'l', shift: shared }} -->
                </ButtonContextMenu>
              </div>

              <div>
                {#if queries.asset.data}
                  {const asset = $derived(queries.asset.data)}
                  <IconButton
                    href={Route.photos({ at: asset.stack?.primaryAssetId ?? asset.id })}
                    icon={mdiImageSearch}
                    aria-label={$t('view_in_timeline')}
                    color="secondary"
                    variant="ghost"
                    shape="round"
                  />
                {/if}
              </div>
            </div>
            <!-- CONTROL BUTTONS -->
            {#if current.previousHref}
              <div class="dark absolute inset-s-0 top-1/2 ms-4">
                <IconButton
                  shape="round"
                  aria-label={$t('previous_memory')}
                  icon={mdiChevronLeft}
                  variant="ghost"
                  color="secondary"
                  size="giant"
                  href={current.previousHref}
                  data-sveltekit-replacestate
                />
              </div>
            {/if}

            {#if current.nextHref}
              <div class="dark absolute inset-e-0 top-1/2 me-4">
                <IconButton
                  shape="round"
                  aria-label={$t('next_memory')}
                  icon={mdiChevronRight}
                  variant="ghost"
                  color="secondary"
                  size="giant"
                  href={current.nextHref}
                  data-sveltekit-replacestate
                />
              </div>
            {/if}

            <div class="absolute inset-s-8 top-4 text-sm font-medium text-white">
              <p>
                {fromISODateTimeUTC(current.memory.assets[assetIndex].localDateTime).toLocaleString(
                  DateTime.DATE_FULL,
                  {
                    locale: $locale,
                  },
                )}
              </p>
              <p>
                {queries.asset.data?.exifInfo?.city || ''}
                {queries.asset.data?.exifInfo?.country || ''}
              </p>
              {#if birthdayAge !== undefined}
                <p class="mt-1 flex items-center gap-2">
                  <span class="rounded-sm bg-logo-yellow px-1.5 py-0.5 whitespace-nowrap text-black">
                    {$t('birthday_memory_age', { values: { age: birthdayAge } })}
                  </span>
                </p>
              {/if}
            </div>
          </div>
        </div>

        <!-- NEXT MEMORY -->
        <div class="h-1/2 w-[20vw] rounded-2xl {current.nextMemory ? 'opacity-25 hover:opacity-70' : 'opacity-0'}">
          {#if current.nextMemory}
            <a class="relative block size-full rounded-2xl" href={current.nextMemory.href} data-sveltekit-replacestate>
              <img
                class="size-full rounded-2xl object-cover"
                src={getAssetMediaUrl({ id: current.nextMemory.assetId, size: AssetMediaSize.Preview })}
                alt={$t('next_memory')}
                draggable="false"
              />

              <div class="absolute inset-s-4 bottom-4 text-start text-white">
                <p class="text-xs font-semibold text-gray-200 uppercase">{$t('up_next')}</p>
                <p class="text-xl">{current.nextMemory.title}</p>
              </div>
            </a>
          {/if}
        </div>
      </div>
    </section>
  {/if}
</section>

{#if current}
  <!-- GALLERY VIEWER -->
  <section class="bg-immich-dark-gray p-4">
    <div
      class="dark sticky mb-10 flex place-content-center place-items-center transition-all"
      class:opacity-0={galleryInView}
      class:opacity-100={!galleryInView}
    >
      <IconButton
        shape="round"
        color="secondary"
        aria-label={$t('show_gallery')}
        icon={mdiChevronDown}
        onclick={() => memoryGallery?.scrollIntoView({ behavior: 'smooth' })}
      />
    </div>

    <div data-testid="memory-gallery" {@attach galleryObserver} bind:this={memoryGallery}>
      <GalleryViewer
        assets={currentTimelineAssets}
        viewerAssets={current.viewerAssets}
        viewport={galleryViewport}
        assetInteraction={assetMultiSelectManager}
        slidingWindowOffset={viewerHeight}
        arrowNavigation={false}
      />
    </div>
  </section>
{/if}

<style>
  .main-view {
    box-shadow:
      0 4px 4px 0 rgba(0, 0, 0, 0.3),
      0 8px 12px 6px rgba(0, 0, 0, 0.15);
  }
</style>
