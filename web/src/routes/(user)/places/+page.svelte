<script lang="ts">
  import UserPageLayout from '#lib/components/layouts/UserPageLayout.svelte';
  import OpenStreetMapCredit from '#lib/components/shared-components/OpenStreetMapCredit.svelte';
  import { createPreloadedQuery } from '#lib/queries/client.ts';
  import { getCitySummaryQuery } from '#lib/queries/search.query.ts';
  import { locale, placesViewSettings } from '#lib/stores/preferences.store.ts';
  import { t } from 'svelte-i18n';
  import PlacesControls from './PlacesControls.svelte';
  import PlacesList from './PlacesList.svelte';

  const query = createPreloadedQuery(getCitySummaryQuery);
  const summary = $derived(query.data);

  let searchQuery = $state('');
  let searchResultCount = $state(0);
  let placesGroups: string[] = $state([]);

  let places = $derived(summary.cities);
  let countVisiblePlaces = $derived(searchQuery ? searchResultCount : places.length);

  let innerHeight: number = $state(0);
</script>

<svelte:window bind:innerHeight />

<UserPageLayout
  title={$t('places')}
  description={countVisiblePlaces === 0 && !searchQuery ? undefined : `(${countVisiblePlaces.toLocaleString($locale)})`}
>
  {#snippet buttons()}
    <div class="flex place-items-center gap-2">
      <PlacesControls {placesGroups} bind:searchQuery />
    </div>
  {/snippet}

  <PlacesList
    {places}
    showCounts={summary.geocoded}
    userSettings={$placesViewSettings}
    {searchQuery}
    bind:searchResultCount
    bind:placesGroupIds={placesGroups}
  />

  {#if summary.geocoded && places.length > 0}
    <div class="mt-6 flex justify-end">
      <OpenStreetMapCredit />
    </div>
  {/if}
</UserPageLayout>
