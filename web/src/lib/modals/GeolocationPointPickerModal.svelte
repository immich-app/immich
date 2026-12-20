<script lang="ts">
  import { isDefined } from '#lib';
  import { clickOutside } from '#lib/actions/click-outside.ts';
  import { listNavigation } from '#lib/actions/list-navigation.ts';
  import CoordinatesInput from '#lib/components/shared-components/CoordinatesInput.svelte';
  import type Map from '#lib/components/shared-components/map/Map.svelte';
  import { timeDebounceOnSearch, timeToLoadTheMap } from '#lib/constants.ts';
  import SearchBar from '#lib/elements/SearchBar.svelte';
  import { geolocationManager } from '#lib/managers/geolocation.manager.svelte.ts';
  import { queryClient } from '#lib/queries/client.ts';
  import { searchPlacesQuery } from '#lib/queries/search.query.ts';
  import type { LatLng } from '#lib/types.ts';
  import { delay } from '#lib/utils/asset-utils.ts';
  import { handleError } from '#lib/utils/handle-error.ts';
  import { type AssetResponseDto, type PlacesResponseDto } from '@immich/sdk';
  import { ConfirmModal, LoadingSpinner } from '@immich/ui';
  import { mdiMapMarkerMultipleOutline } from '@mdi/js';
  import { t } from 'svelte-i18n';

  type Props = {
    asset?: AssetResponseDto;
    point?: LatLng;
    onClose: (point?: LatLng) => void;
  };

  let { asset, point: initialPoint, onClose }: Props = $props();

  let places: PlacesResponseDto[] = $state([]);
  let suggestedPlaces: PlacesResponseDto[] = $derived(places.slice(0, 5));
  let searchWord: string = $state('');
  let latestSearchTimeout: number;
  let showLoadingSpinner = $state(false);
  let suggestionContainer: HTMLDivElement | undefined = $state();
  let hideSuggestion = $state(false);
  let mapElement = $state<ReturnType<typeof Map>>();

  let assetPoint = $derived.by<LatLng | undefined>(() => {
    if (!asset || !asset.exifInfo) {
      return;
    }

    const { latitude, longitude } = asset.exifInfo;
    if (!isDefined(latitude) || !isDefined(longitude)) {
      return;
    }

    return { lat: latitude, lng: longitude };
  });

  const DEFAULT_ZOOM = 12.5;

  let point = $state<LatLng | undefined>(initialPoint ?? assetPoint);
  let center = $state<LatLng | undefined>(point ?? geolocationManager.lastPoint);
  let zoom = $state<number | undefined>(center ? DEFAULT_ZOOM : undefined);

  $effect(() => {
    if (mapElement && initialPoint) {
      mapElement.addClipMapMarker(initialPoint.lng, initialPoint.lat);
    }
  });

  const handleConfirm = (confirmed?: boolean) => {
    if (point && confirmed) {
      geolocationManager.onSelected(point);
      onClose(point);
    } else {
      onClose();
    }
  };

  const getLocation = (name: string, admin1Name?: string, admin2Name?: string): string => {
    return [name, admin1Name, admin2Name].filter(Boolean).join(', ');
  };

  const handleSearchPlaces = () => {
    if (latestSearchTimeout) {
      clearTimeout(latestSearchTimeout);
    }
    showLoadingSpinner = true;

    // eslint-disable-next-line unicorn/prefer-global-this
    const searchTimeout = window.setTimeout(() => {
      if (searchWord === '') {
        places = [];
        showLoadingSpinner = false;
        return;
      }

      // Try to parse coordinate pair from search input in the format `LATITUDE, LONGITUDE` as floats
      const coordinateParts = searchWord.split(',').map((part) => part.trim());
      if (coordinateParts.length === 2) {
        const coordinateLat = Number(coordinateParts[0]);
        const coordinateLng = Number(coordinateParts[1]);

        if (
          !Number.isNaN(coordinateLat) &&
          !Number.isNaN(coordinateLng) &&
          coordinateLat >= -90 &&
          coordinateLat <= 90 &&
          coordinateLng >= -180 &&
          coordinateLng <= 180
        ) {
          places = [];
          showLoadingSpinner = false;
          handleUseSuggested(coordinateLat, coordinateLng);
          return;
        }
      }

      queryClient
        .query(searchPlacesQuery({ name: searchWord }))
        .then((searchResult) => {
          // skip result when a newer search is happening
          if (latestSearchTimeout !== searchTimeout) {
            return;
          }

          places = searchResult;
          showLoadingSpinner = false;
        })
        .catch((error) => {
          // skip error when a newer search is happening
          if (latestSearchTimeout !== searchTimeout) {
            return;
          }

          places = [];
          handleError(error, $t('errors.cant_search_places'));
          showLoadingSpinner = false;
        });
    }, timeDebounceOnSearch);
    latestSearchTimeout = searchTimeout;
  };

  const handleUseSuggested = (latitude: number, longitude: number) => {
    hideSuggestion = true;
    point = { lng: longitude, lat: latitude };
    center = { lng: longitude, lat: latitude };
    zoom = DEFAULT_ZOOM;
    mapElement?.addClipMapMarker(longitude, latitude);
  };

  const onUpdate = (lat: number, lng: number) => {
    point = { lat, lng };
    center = { lng, lat };
    zoom = Math.max(mapElement?.getZoom() ?? 0, DEFAULT_ZOOM);
    mapElement?.addClipMapMarker(lng, lat);
  };
</script>

<ConfirmModal
  confirmColor="primary"
  title={$t('change_location')}
  icon={mdiMapMarkerMultipleOutline}
  size="medium"
  onClose={handleConfirm}
>
  {#snippet prompt()}
    <div class="flex size-full flex-col gap-2">
      <div class="relative z-1 w-64 sm:w-96" {@attach clickOutside({ onOutclick: () => (hideSuggestion = true) })}>
        {#if suggestionContainer}
          <div {@attach listNavigation(suggestionContainer)}>
            <button type="button" class="w-full" onclick={() => (hideSuggestion = false)}>
              <SearchBar
                placeholder={$t('search_places')}
                bind:name={searchWord}
                {showLoadingSpinner}
                onReset={() => (suggestedPlaces = [])}
                onSearch={handleSearchPlaces}
                roundedBottom={suggestedPlaces.length === 0 || hideSuggestion}
              />
            </button>
          </div>
        {/if}

        <div
          class="absolute w-full rounded-b-lg bg-gray-200 dark:bg-gray-700"
          id="suggestion"
          bind:this={suggestionContainer}
        >
          {#if !hideSuggestion}
            {#each suggestedPlaces as place (place.latitude + place.longitude)}
              <button
                type="button"
                class="flex h-12 w-full place-items-center border-t border-gray-400 px-5 last:rounded-b-lg last:border-b hover:bg-gray-300 focus:bg-gray-300 dark:border-immich-dark-gray hover:dark:bg-[#232932] focus:dark:bg-[#232932]"
                onclick={() => handleUseSuggested(place.latitude, place.longitude)}
              >
                <p class="truncate text-sm text-gray-700 dark:text-gray-100">
                  {getLocation(place.name, place.admin1name, place.admin2name)}
                </p>
              </button>
            {/each}
          {/if}
        </div>
      </div>

      <span>{$t('pick_a_location')}</span>
      <div class="z-0 h-125 min-h-75 w-full">
        {#await import('#lib/components/shared-components/map/Map.svelte')}
          {#await delay(timeToLoadTheMap) then}
            <!-- show the loading spinner only if loading the map takes too much time -->
            <div class="flex size-full items-center justify-center">
              <LoadingSpinner />
            </div>
          {/await}
        {:then { default: Map }}
          <Map
            bind:this={mapElement}
            mapMarkers={asset && assetPoint
              ? [
                  {
                    id: asset.id,
                    lat: assetPoint.lat,
                    lon: assetPoint.lng,
                    city: asset.exifInfo?.city ?? null,
                    state: asset.exifInfo?.state ?? null,
                    country: asset.exifInfo?.country ?? null,
                  },
                ]
              : []}
            {zoom}
            {center}
            simplified={true}
            clickable={true}
            onClickPoint={(selected) => (point = selected)}
            showSettings={false}
            rounded
          />
        {/await}
      </div>

      <div class="mt-4 grid gap-4 text-start text-sm sm:grid-cols-2">
        <CoordinatesInput lat={point?.lat} lng={point?.lng} {onUpdate} />
      </div>
    </div>
  {/snippet}
</ConfirmModal>
