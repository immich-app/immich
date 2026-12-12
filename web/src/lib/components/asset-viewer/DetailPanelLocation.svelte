<script lang="ts">
  import OpenStreetMapCredit from '#lib/components/shared-components/OpenStreetMapCredit.svelte';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import GeolocationPointPickerModal from '#lib/modals/GeolocationPointPickerModal.svelte';
  import { updateAssetMutation } from '#lib/queries/asset.query.ts';
  import { executeMutation } from '#lib/queries/client.ts';
  import { Route } from '#lib/route.ts';
  import { copyToClipboard } from '#lib/utils.ts';
  import { getFullAddress, getPlaceSearch } from '#lib/utils/location-utils.ts';
  import type { AssetResponseDto, MetadataSearchDto } from '@immich/sdk';
  import { Icon, IconButton, Link, modalManager } from '@immich/ui';
  import { mdiContentCopy, mdiMapMarkerOutline, mdiPencil } from '@mdi/js';
  import { t } from 'svelte-i18n';

  type Props = {
    isOwner: boolean;
    asset: AssetResponseDto;
  };

  let { isOwner, asset = $bindable() }: Props = $props();

  const location = $derived(asset.exifInfo?.location);
  const landmark = $derived(location?.landmark);
  const fullAddress = $derived(location && getFullAddress(location));
  const city = $derived(asset.exifInfo?.city);
  const state = $derived(asset.exifInfo?.state);
  const country = $derived(asset.exifInfo?.country);
  const isGeocoded = $derived(!!location && !!(landmark || fullAddress || city || state || country));

  const onAction = async () => {
    const point = await modalManager.show(GeolocationPointPickerModal, { asset });
    if (!point) {
      return;
    }

    await executeMutation(
      () => updateAssetMutation({ error: { toast: 'errors.unable_to_change_location' } }),
      [{ id: asset.id, updateAssetDto: { latitude: point.lat, longitude: point.lng } }],
      { onSuccess: (response) => (asset = response) },
    );
  };
</script>

{#snippet placeName(name: string, search: MetadataSearchDto)}
  {#if authManager.isSharedLink}
    <p>{name}</p>
  {:else}
    <Link href={Route.search(search)} underline={false} class="block w-fit hover:text-primary hover:underline">
      {name}
    </Link>
  {/if}
{/snippet}

{#if isGeocoded}
  <div class="flex w-full place-items-start justify-between gap-4 py-4 text-start">
    <div class="flex min-w-0 gap-4">
      <div><Icon icon={mdiMapMarkerOutline} size="24" /></div>

      <div class="flex min-w-0 flex-col">
        {#if landmark}
          <p class="font-medium">{landmark}</p>
        {/if}
        {#if city}
          <div class={landmark ? 'text-sm' : ''}>
            {@render placeName(city, getPlaceSearch({ country, state, city }))}
          </div>
        {/if}
        {#if state}
          <div class="text-sm">{@render placeName(state, getPlaceSearch({ country, state }))}</div>
        {/if}
        {#if country}
          <div class="text-sm">{@render placeName(country, getPlaceSearch({ country }))}</div>
        {/if}
        {#if fullAddress}
          <div class="mt-2 flex items-start gap-1">
            <p class="text-sm wrap-break-word text-gray-600 dark:text-gray-300">{fullAddress}</p>
            <IconButton
              shape="round"
              variant="ghost"
              color="secondary"
              size="small"
              icon={mdiContentCopy}
              aria-label={$t('copy_to_clipboard')}
              onclick={() => copyToClipboard(fullAddress)}
            />
          </div>
        {/if}
        <OpenStreetMapCredit class="mt-1" />
      </div>
    </div>

    {#if isOwner}
      <IconButton
        shape="round"
        variant="ghost"
        color="secondary"
        icon={mdiPencil}
        aria-label={$t('edit_location')}
        title={$t('edit_location')}
        onclick={onAction}
      />
    {/if}
  </div>
{:else if asset.exifInfo?.country}
  <button
    type="button"
    class="flex w-full place-items-start justify-between gap-4 py-4 text-start"
    onclick={isOwner ? onAction : undefined}
    title={isOwner ? $t('edit_location') : ''}
    class:hover:text-primary={isOwner}
  >
    <div class="flex gap-4">
      <div><Icon icon={mdiMapMarkerOutline} size="24" /></div>

      <div>
        {#if asset.exifInfo?.city}
          <p>{asset.exifInfo.city}</p>
        {/if}
        {#if asset.exifInfo?.state}
          <div class="flex gap-2 text-sm">
            <p>{asset.exifInfo.state}</p>
          </div>
        {/if}
        {#if asset.exifInfo?.country}
          <div class="flex gap-2 text-sm">
            <p>{asset.exifInfo.country}</p>
          </div>
        {/if}
      </div>
    </div>

    {#if isOwner}
      <div>
        <Icon icon={mdiPencil} size="20" />
      </div>
    {/if}
  </button>
{:else if !asset.exifInfo?.city && isOwner}
  <button
    type="button"
    class="flex w-full place-items-start justify-between gap-4 rounded-lg py-4 text-start hover:text-primary"
    onclick={onAction}
    title={$t('add_location')}
  >
    <div class="flex gap-4">
      <div><Icon icon={mdiMapMarkerOutline} size="24" /></div>
      <p>{$t('add_a_location')}</p>
    </div>
    <div class="p-1 focus:outline-none">
      <Icon icon={mdiPencil} size="20" />
    </div>
  </button>
{/if}
