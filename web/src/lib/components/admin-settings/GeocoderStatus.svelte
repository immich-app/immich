<script lang="ts">
  import FormatMessage from '#lib/elements/FormatMessage.svelte';
  import { createMutation, createQuery } from '#lib/queries/client.ts';
  import { getGeocoderStatusQuery, updateGeocoderDatasetMutation } from '#lib/queries/geocoder.query.ts';
  import { Route } from '#lib/route.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { getByteUnitString } from '#lib/utils/byte-units.ts';
  import { datasetNames } from '#lib/utils/geocoder-display.ts';
  import { geocoderPhaseText, isGeocoderInstalling, isGeocoderUpdating } from '#lib/utils/geocoder.ts';
  import { GeocoderSource, QueueName, type GeocoderPreset } from '@immich/sdk';
  import { Alert, Button, Text } from '@immich/ui';
  import { mdiRefresh } from '@mdi/js';
  import { DateTime } from 'luxon';
  import { t } from 'svelte-i18n';

  type Props = {
    updatesEnabled: boolean;
  };

  const { updatesEnabled }: Props = $props();

  const query = createQuery(getGeocoderStatusQuery);
  const status = $derived(query.data);
  const update = createMutation(updateGeocoderDatasetMutation);

  const presetTitle = (preset?: GeocoderPreset | null) => (preset ? $t(datasetNames[preset]) : '');
  const formatDate = (date: string) => DateTime.fromISO(date).toLocaleString(DateTime.DATE_MED, { locale: $locale });
  const formatDateTime = (date: string) =>
    DateTime.fromISO(date).toLocaleString(DateTime.DATETIME_MED, { locale: $locale });
</script>

{#if status?.enabled}
  <section class="flex flex-col gap-2 rounded-2xl bg-primary/5 p-4" aria-label={$t('admin.geocoder_status')}>
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div class="flex flex-col gap-1">
        {#if status.serving}
          <Text size="small">
            {$t('admin.geocoder_serving', {
              values: {
                preset: presetTitle(status.serving.preset) || status.serving.name,
                source:
                  status.serving.source === GeocoderSource.Bundled
                    ? $t('admin.geocoder_source_bundled')
                    : $t('admin.geocoder_source_live'),
                date: formatDate(status.serving.buildDate),
                size: getByteUnitString(status.serving.bytes, $locale),
              },
            })}
          </Text>
        {:else}
          <Text size="small">{$t('admin.geocoder_not_serving')}</Text>
        {/if}
        {#if isGeocoderInstalling(status)}
          <Text size="small" color="muted">
            {$t('admin.geocoder_selected', { values: { preset: presetTitle(status.desiredPreset) } })}
          </Text>
        {/if}
        {#if status.phase}
          <Text size="small" color="muted">{$t(geocoderPhaseText[status.phase])}</Text>
        {/if}
        {#if status.lastCheck}
          <Text size="small" color="muted">
            {$t('admin.geocoder_last_check', { values: { date: formatDateTime(status.lastCheck) } })}
          </Text>
        {/if}
      </div>
      <Button
        size="small"
        shape="round"
        color="secondary"
        leadingIcon={mdiRefresh}
        disabled={!updatesEnabled || isGeocoderUpdating(status) || update.isPending}
        onclick={() => update.mutate()}
      >
        {$t('admin.geocoder_update_now')}
      </Button>
    </div>

    {#if status.geocodeRequest}
      <Alert size="small" color="info">
        {$t('admin.geocoder_regeocode_pending', { values: { preset: presetTitle(status.geocodeRequest.preset) } })}
      </Alert>
    {/if}
    {#if status.shortfall}
      <Alert size="small" color="danger">
        {$t('admin.geocoder_shortfall', { values: { bytes: getByteUnitString(status.shortfall, $locale) } })}
      </Alert>
    {/if}
    {#if status.error}
      <Alert size="small" color="danger" title={$t('admin.geocoder_error')}>
        <Text size="small">{status.error}</Text>
      </Alert>
    {/if}
    {#if status.networkFilesystem}
      <Alert size="small" color="warning">{$t('admin.geocoder_network_filesystem')}</Alert>
    {/if}

    <Text size="small" color="muted">
      <FormatMessage key="admin.geocoder_jobs_link">
        {#snippet children({ message })}
          <a href={Route.viewQueue({ name: QueueName.Geocoding })} class="text-primary">{message}</a>
        {/snippet}
      </FormatMessage>
    </Text>
  </section>
{/if}
