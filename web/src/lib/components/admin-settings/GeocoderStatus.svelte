<script lang="ts">
  import { createMutation, createQuery } from '#lib/queries/client.ts';
  import {
    cancelGeocoderDownloadMutation,
    getGeocoderStatusQuery,
    updateGeocoderDatasetMutation,
  } from '#lib/queries/geocoder.query.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import {
    datasetNames,
    formatAxisValue,
    formatDatasetDate,
    formatDownloadBytes,
    formatRequiredBytes,
    formatShortfall,
    type DatasetChoice,
  } from '#lib/utils/geocoder-display.ts';
  import { geocoderPhaseText, isGeocoderInstalling, isGeocoderUpdating } from '#lib/utils/geocoder.ts';
  import { GeocoderPhase, GeocoderPlaceSearch, type GeocoderPreset } from '@immich/sdk';
  import { Alert, Badge, Button, Icon, Text } from '@immich/ui';
  import { mdiCheckCircleOutline, mdiRefresh, mdiTrayArrowDown } from '@mdi/js';
  import { DateTime } from 'luxon';
  import { t } from 'svelte-i18n';

  type Props = {
    updatesEnabled: boolean;
    desiredChoice: DatasetChoice;
  };

  const { updatesEnabled, desiredChoice }: Props = $props();

  const query = createQuery(getGeocoderStatusQuery);
  const status = $derived(query.data);
  const update = createMutation(updateGeocoderDatasetMutation);

  const presetTitle = (preset?: GeocoderPreset | null) => (preset ? $t(datasetNames[preset]) : '');
  const cancel = createMutation(cancelGeocoderDownloadMutation);
  const download = $derived(status?.download);
  const serving = $derived(status?.serving);
  const queued = $derived(status?.installQueued);
  const mirrorUnreachable = $derived(updatesEnabled && !!status && !status.desiredSelection);
  const placeSearchWarning = $derived.by(() => {
    if (!status?.serving || status.placeSearch === GeocoderPlaceSearch.Ready) {
      return;
    }
    return status.placeSearch === GeocoderPlaceSearch.Building
      ? 'admin.geocoder_place_search_building'
      : 'admin.geocoder_place_search_unavailable';
  });
  const pendingInstall = $derived(
    status && (queued || !status.desiredSelection || !serving || isGeocoderInstalling(status)),
  );
  const ready = $derived(
    serving &&
      !pendingInstall &&
      (status?.phase === GeocoderPhase.Ready || !status?.phase) &&
      !status?.error &&
      !status?.unsafeLocks &&
      !placeSearchWarning &&
      !status?.selectionUnpublished,
  );
  const servingName = $derived(
    serving?.custom ? $t(datasetNames.custom) : presetTitle(serving?.preset) || serving?.name,
  );
  const desiredName = $derived(
    desiredChoice === 'custom' ? $t(datasetNames.custom) : presetTitle(status?.desiredPreset),
  );
  const installAction = $derived(
    pendingInstall && !queued && !mirrorUnreachable && (!status?.phase || status.phase === GeocoderPhase.Ready),
  );
  const bytes = (value: number) => formatDownloadBytes(value, $locale);
  const checkedAgo = (lastCheck: string) => {
    const checked = DateTime.fromISO(lastCheck);
    return checked.diffNow().as('minutes') > -1 ? $t('just_now') : checked.setLocale($locale).toRelative();
  };
  const timeLeft = (seconds: number) => {
    const unit = seconds >= 3600 ? 'hour' : seconds >= 60 ? 'minute' : 'second';
    const divisor = unit === 'hour' ? 3600 : unit === 'minute' ? 60 : 1;
    return new Intl.NumberFormat($locale, { style: 'unit', unit, unitDisplay: 'long' }).format(
      Math.ceil(seconds / divisor),
    );
  };
</script>

{#if status?.enabled}
  <section
    class="flex flex-col gap-3 rounded-2xl p-4 text-sm {ready ? 'bg-success-50' : 'bg-primary/5'}"
    aria-label={$t('admin.geocoder_status')}
    aria-live="polite"
  >
    {#if status.phase === GeocoderPhase.Downloading && download}
      <div class="flex items-start gap-3">
        <Icon icon={mdiTrayArrowDown} size="24" class="shrink-0 text-primary" />
        <div>
          <p class="text-base font-medium">
            {$t('admin.geocoder_downloading_dataset', {
              values: { dataset: $t(datasetNames[download.custom ? 'custom' : download.preset]) },
            })}
          </p>
          {#if typeof download.downloadedBytes === 'number' && typeof download.totalBytes === 'number'}
            <p>
              {$t(
                typeof download.remainingSeconds === 'number'
                  ? 'admin.geocoder_transfer_remaining'
                  : 'admin.geocoder_transfer',
                {
                  values: {
                    done: bytes(download.downloadedBytes),
                    total: bytes(download.totalBytes),
                    time: typeof download.remainingSeconds === 'number' ? timeLeft(download.remainingSeconds) : '',
                  },
                },
              )}
            </p>
          {/if}
        </div>
      </div>
      <div
        class="h-3 overflow-hidden rounded-full bg-primary/15"
        role="progressbar"
        aria-label={$t('admin.geocoder_download_progress')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={download.percent}
      >
        <div class="h-full rounded-full bg-primary" style:width={download.percent + '%'}></div>
      </div>
      {#if servingName}<p>{$t('admin.geocoder_photos_use', { values: { dataset: servingName } })}</p>{/if}
      {#if status.lastCheck}<div>
          <Button
            size="small"
            variant="ghost"
            disabled={cancel.isPending}
            onclick={() => cancel.mutate(status!.lastCheck!)}
          >
            {$t('admin.geocoder_cancel_download')}
          </Button>
        </div>{/if}
    {:else}
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="grid gap-1">
          {#if ready}
            <div>
              <Badge size="small" color="success" shape="round">
                <Icon icon={mdiCheckCircleOutline} size="14" />
                {$t('admin.geocoder_ready')}
              </Badge>
            </div>
          {:else if status.phase === GeocoderPhase.Verifying}<p class="font-medium">
              {$t('admin.geocoder_installing', { values: { dataset: desiredName } })}
            </p>
          {:else if pendingInstall && (!status.phase || status.phase === GeocoderPhase.Ready)}<p class="font-medium">
              {#if queued}
                {$t('admin.geocoder_install_queued', { values: { dataset: desiredName } })}
              {:else if mirrorUnreachable}
                {$t('admin.geocoder_unreachable')}
              {:else if servingName}
                {$t('admin.geocoder_not_installed', { values: { dataset: desiredName, serving: servingName } })}
              {:else}
                {$t('admin.geocoder_waiting_for_install', { values: { dataset: desiredName } })}
              {/if}
            </p>
          {:else if status.phase}<p class="font-medium">{$t(geocoderPhaseText[status.phase])}</p>{/if}
          {#if serving}
            <p class="text-base font-medium">
              {$t('admin.geocoder_serving_date', {
                values: { dataset: servingName, date: formatDatasetDate(serving.buildDate, $locale) },
              })}
            </p>
            <p class="flex flex-wrap gap-x-1.5">
              <span class="flex gap-x-1.5">
                <span>
                  {formatAxisValue(
                    'region',
                    { value: serving.selection.region, label: serving.selection.region },
                    $t,
                    $locale,
                  )}
                </span>
                <span aria-hidden="true">·</span>
              </span>
              <span>
                {$t('admin.geocoder_preset_disk', {
                  values: { disk: formatRequiredBytes(serving.bytes, $locale) },
                })}
              </span>
            </p>
          {:else}<p>{$t('admin.geocoder_not_serving')}</p>{/if}
          {#if status.lastCheck}<p class="text-neutral-600 dark:text-neutral-400">
              {$t('admin.geocoder_checked_relative', { values: { time: checkedAgo(status.lastCheck) } })}
            </p>{/if}
        </div>
        <Button
          size="small"
          shape="round"
          variant="outline"
          leadingIcon={installAction ? mdiTrayArrowDown : mdiRefresh}
          disabled={!updatesEnabled || queued || isGeocoderUpdating(status) || update.isPending}
          onclick={() => update.mutate()}
        >
          {installAction
            ? $t('admin.geocoder_install_dataset', { values: { dataset: desiredName } })
            : mirrorUnreachable && !queued
              ? $t('retry')
              : $t('admin.geocoder_update_now')}
        </Button>
      </div>
    {/if}
    {#if status.geocodeRequest}
      <Alert size="small" color="info">
        {$t('admin.geocoder_regeocode_pending', { values: { preset: presetTitle(status.geocodeRequest.preset) } })}
      </Alert>
    {/if}
    {#if status.shortfall && status.requiredBytes}
      <Alert size="small" color="danger">
        {$t('admin.geocoder_shortfall', {
          values: {
            bytes: formatShortfall(status.requiredBytes, status.requiredBytes - status.shortfall, $locale),
          },
        })}
      </Alert>
    {/if}
    {#if status.selectionUnpublished || status.error || status.unsafeLocks || placeSearchWarning}
      <Alert size="small" color="danger" title={$t('admin.geocoder_error')}>
        {#if status.selectionUnpublished}<Text size="small">{$t('admin.geocoder_selection_unpublished')}</Text>{/if}
        {#if status.error}<Text size="small">{status.error}</Text>{/if}
        {#if status.unsafeLocks}<Text size="small">{$t('admin.geocoder_unsafe_locks')}</Text>{/if}
        {#if placeSearchWarning}<Text size="small">{$t(placeSearchWarning)}</Text>{/if}
        {#if placeSearchWarning && status.placeSearchError}<Text size="small">{status.placeSearchError}</Text>{/if}
      </Alert>
    {/if}
    {#if status.networkFilesystem}
      <Alert size="small" color="warning">{$t('admin.geocoder_network_filesystem')}</Alert>
    {/if}
  </section>
{/if}
