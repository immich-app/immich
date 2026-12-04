<script lang="ts">
  import { Route } from '#lib/route.ts';
  import { placesViewSettings } from '#lib/stores/preferences.store.ts';
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import { formatLocationLine, getPlaceSearch } from '#lib/utils/location-utils.ts';
  import {
    getPlaceKey,
    getRepeatedCityNames,
    isPlacesGroupCollapsed,
    togglePlacesGroupCollapsing,
    type PlacesGroup,
  } from '#lib/utils/places-utils.ts';
  import { AssetMediaSize, type GeoSummaryCityDto } from '@immich/sdk';
  import { Icon } from '@immich/ui';
  import { mdiChevronRight } from '@mdi/js';
  import { t } from 'svelte-i18n';

  interface Props {
    places: GeoSummaryCityDto[];
    group?: PlacesGroup | undefined;
    showCounts?: boolean;
  }

  let { places, group = undefined, showCounts = false }: Props = $props();

  let isCollapsed = $derived(!!group && isPlacesGroupCollapsed($placesViewSettings, group.id));
  let iconRotation = $derived(isCollapsed ? 'rotate-0' : 'rotate-90');
  let repeatedCityNames = $derived(getRepeatedCityNames(places));
</script>

{#if group}
  <div class="grid">
    <button
      type="button"
      onclick={() => togglePlacesGroupCollapsing(group.id)}
      class="my-2 w-fit pe-2 pt-2 dark:text-immich-dark-fg"
      aria-expanded={!isCollapsed}
    >
      <Icon icon={mdiChevronRight} size="24" class="-mt-2.5 inline-block transition-all duration-250 {iconRotation}" />
      <span class="text-3xl font-bold text-black dark:text-white">{group.name}</span>
      <span class="ms-1.5">({$t('places_count', { values: { count: places.length } })})</span>
    </button>
    <hr class="dark:border-immich-dark-gray" />
  </div>
{/if}

<div class="mt-4">
  {#if !isCollapsed}
    <div class="flex flex-row flex-wrap gap-4">
      {#each places as place (getPlaceKey(place))}
        <a class="relative" href={Route.search(getPlaceSearch(place))} draggable="false">
          <div
            class="flex w-[calc((100vw-(72px+5rem))/2)] max-w-39 justify-center overflow-hidden rounded-xl brightness-75 filter"
          >
            <img
              src={getAssetMediaUrl({ id: place.coverAssetId, size: AssetMediaSize.Thumbnail })}
              alt={place.city}
              class="size-39 object-cover"
              loading="lazy"
            />
          </div>
          <span
            class="absolute bottom-2 w-full px-1 text-center text-sm font-medium text-ellipsis text-white capitalize backdrop-blur-[1px] hover:cursor-pointer"
          >
            {place.city}
            {#if repeatedCityNames.has(place.city)}
              <span class="block truncate text-xs font-normal normal-case opacity-90">
                {formatLocationLine({ state: place.state, country: place.country })}
              </span>
            {/if}
            {#if showCounts}
              <span class="block text-xs font-normal normal-case opacity-90">
                {$t('items_count', { values: { count: place.assetCount } })}
              </span>
            {/if}
          </span>
        </a>
      {/each}
    </div>
  {/if}
</div>
