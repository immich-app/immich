<script lang="ts">
  import GeocoderCustomForm from '#lib/components/admin-settings/GeocoderCustomForm.svelte';
  import GeocoderDatasetList from '#lib/components/admin-settings/GeocoderDatasetList.svelte';
  import GeocoderDetailPane from '#lib/components/admin-settings/GeocoderDetailPane.svelte';
  import GeocoderExample from '#lib/components/admin-settings/GeocoderExample.svelte';
  import GeocoderFigure from '#lib/components/admin-settings/GeocoderFigure.svelte';
  import GeocoderWarning from '#lib/components/admin-settings/GeocoderWarning.svelte';
  import ReservedText from '#lib/elements/ReservedText.svelte';
  import { locale } from '#lib/stores/preferences.store.ts';
  import type { GeocoderCustomPreview } from '#lib/utils/geocoder-custom-preview.svelte.ts';
  import {
    breaksCatalogRule,
    datasetChoices,
    datasetDescriptionCounts,
    datasetNames,
    datasetReason,
    figureText,
    formatAbout,
    formatDownloadBytes,
    formatRequiredBytes,
    formatUpdateSeconds,
    pendingText,
    shortfallText,
    sizeText,
    widestFigure,
    widestPlaceCount,
    widestUpdateRange,
    widestUpdateTimes,
    type DatasetChoice,
  } from '#lib/utils/geocoder-display.ts';
  import {
    GeocoderPreset,
    type GeocoderPresetDto,
    type GeocoderPresetsResponseDto,
    type GeocoderSelectionDto,
  } from '@immich/sdk';
  import type { Snippet } from 'svelte';
  import { t, type Translations } from 'svelte-i18n';

  type Props = {
    choice: DatasetChoice;
    catalog?: GeocoderPresetsResponseDto;
    checking: boolean;
    updates: boolean;
    base: GeocoderPreset;
    selection: Partial<GeocoderSelectionDto>;
    preview: GeocoderCustomPreview;
    disabled: boolean;
    locked: boolean;
    belowList?: Snippet;
    onPick: (choice: DatasetChoice) => void;
    onBase: (preset: GeocoderPreset) => void;
    onAxis: (axis: keyof GeocoderSelectionDto, value: string) => void;
  };

  const {
    choice,
    catalog,
    checking,
    updates,
    base,
    selection,
    preview,
    disabled,
    locked,
    belowList,
    onPick,
    onBase,
    onAxis,
  }: Props = $props();

  const secondsPerHour = 3600;
  const cardFor = (preset: GeocoderPreset) => catalog?.presets.find((card) => card.preset === preset);
  const free = $derived(
    choice === 'custom' && preview.freeBytes !== undefined ? preview.freeBytes : catalog?.freeBytes,
  );
  const customUnavailable = $derived(preview.hasOverrides && preview.unavailable);
  const checkingText = $derived($t('admin.geocoder_checking_sizes'));
  const widest = $derived(widestFigure($locale));
  const rowReasonTexts = $derived([
    $t('admin.geocoder_enable_nightly'),
    $t('admin.geocoder_preset_sizes_unknown'),
    $t('admin.geocoder_preset_unavailable'),
  ]);
  const paneReasonTexts = $derived(rowReasonTexts.slice(1));
  const widestTimes = $derived(widestUpdateTimes($t));
  const widestRange = $derived(widestUpdateRange($t));
  const bytes = (n: number) => formatDownloadBytes(n, $locale);
  const required = (n: number) => formatRequiredBytes(n, $locale);
  const figureFormats = { downloadBytes: bytes, diskBytes: required, updateBytes: required };
  const unpublished = $derived(breaksCatalogRule(selection, catalog?.constraints ?? []));
  const descriptions: Record<GeocoderPreset, Translations> = {
    cities: 'admin.geocoder_detail_cities',
    standard: 'admin.geocoder_detail_standard',
    streets: 'admin.geocoder_detail_streets',
    max: 'admin.geocoder_detail_max',
  };
  const countedDescriptions: Partial<Record<GeocoderPreset, Translations>> = {
    cities: 'admin.geocoder_detail_cities_count',
    max: 'admin.geocoder_detail_max_count',
  };
  const descriptionCounts = $derived(datasetDescriptionCounts(catalog));
  const describe = (row: GeocoderPreset, count: number | undefined) => {
    const counted = countedDescriptions[row];
    return counted && count
      ? $t(counted, { values: { count: formatAbout({ count }, $locale) } })
      : $t(descriptions[row]);
  };
  const widestMaxWarning = $derived(
    `${$t('admin.geocoder_ssd_memory', { values: { memory: widest } })} ${$t('admin.geocoder_ssd_warning_hour')}`,
  );
  const paneFigure = (
    row: DatasetChoice,
    key: keyof typeof figureFormats,
    card: GeocoderPresetDto | undefined,
    sizing: boolean,
  ) => {
    if (row === GeocoderPreset.Cities && key === 'downloadBytes') {
      const none = $t('none');
      const redownload = (size: string) => $t('admin.geocoder_none_redownload', { values: { size } });
      const text = sizing
        ? checkingText
        : typeof card?.downloadBytes === 'number'
          ? redownload(bytes(card.downloadBytes))
          : none;
      return { text, widest: [redownload(widest), none, checkingText] };
    }
    return { text: sizeText(card?.[key], sizing, figureFormats[key], checkingText), widest: [widest, checkingText] };
  };
</script>

<div class="grid items-start gap-4 min-[760px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
  <div class="grid min-w-0 gap-2">
    <GeocoderDatasetList compact {choice} {catalog} {checking} {updates} freeBytes={free} {disabled} {locked} {onPick}>
      {#snippet details(row, card, rowReason)}
        <span class="grid text-[13px]/[18px]">
          <span class="col-start-1 row-start-1" class:invisible={!!rowReason || !!card?.error}>
            {#if row === 'custom'}<span class="text-neutral-600 dark:text-neutral-400">
                {$t('admin.geocoder_custom_hint')}
              </span>{:else}<GeocoderExample preset={row} />{/if}
          </span>
          {#if row !== GeocoderPreset.Cities}{#each rowReasonTexts as text, index (index)}<ReservedText
                {text}
              />{/each}{/if}
          <span
            class="col-start-1 row-start-1 text-neutral-600 dark:text-neutral-400"
            class:invisible={!rowReason && !card?.error}
          >
            {rowReason ?? card?.error}
          </span>
        </span>
      {/snippet}
      {#snippet aside(row, card)}
        {#if row === 'custom' || row === GeocoderPreset.Cities}<span
            class="shrink-0 text-end text-[13px] text-neutral-600 dark:text-neutral-400"
          >
            {row === 'custom' ? $t('admin.geocoder_choose_size') : $t('admin.geocoder_no_download')}
          </span>{:else}<span
            class="grid shrink-0 justify-items-end text-end text-[13px] text-neutral-600 tabular-nums dark:text-neutral-400"
          >
            <GeocoderFigure
              text={figureText(card?.downloadBytes, checking, bytes)}
              {widest}
              checkingLabel={checkingText}
            />
          </span>{/if}
      {/snippet}
    </GeocoderDatasetList>
    {@render belowList?.()}
  </div>
  <GeocoderDetailPane compact rows={datasetChoices} {choice}>
    {#snippet pane(row)}
      {const custom = $derived(row === 'custom')}
      {const card = $derived(row === 'custom' ? preview.card : cardFor(row))}
      {const loading = $derived(checking || (custom && preview.checking))}
      {const shortfall = $derived(shortfallText(card?.updateBytes, free, $locale))}
      <div>
        <h2 class="text-base font-medium">{$t(datasetNames[row])}</h2>
        {#if row !== 'custom'}
          {const paneReason = $derived(
            updates ? (datasetReason(row, { catalog, checking, updates }, $t) ?? card?.error) : undefined,
          )}
          <p class="mt-1 grid text-neutral-600 dark:text-neutral-400">
            <span class="col-start-1 row-start-1" class:invisible={!!paneReason}>
              {describe(row, descriptionCounts[row])}
            </span>
            {#each [describe(row, widestPlaceCount), ...paneReasonTexts] as text, index (index)}<ReservedText
                {text}
              />{/each}
            <span class="col-start-1 row-start-1" class:invisible={!paneReason}>{paneReason}</span>
          </p>
        {/if}
      </div>
      {#if custom}
        <GeocoderCustomForm compact {catalog} {base} {selection} {updates} {disabled} {locked} {onBase} {onAxis} />
      {/if}
      <dl
        class={custom
          ? 'flex flex-wrap gap-x-3 gap-y-0.5 text-xs'
          : 'grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1'}
      >
        {#each [['downloadBytes', 'download'], ['diskBytes', 'admin.geocoder_on_disk'], ['updateBytes', 'admin.geocoder_free_for_updates']] as const as [key, label] (key)}
          {const sizing = $derived(loading || (key === 'updateBytes' && !!card?.updateBytesPending))}
          <div class={custom ? 'flex gap-1' : 'contents'} class:basis-full={custom && key === 'updateBytes'}>
            <dt class="text-neutral-600 dark:text-neutral-400">{$t(label)}</dt>
            <dd class="grid justify-items-end text-end font-medium tabular-nums">
              {#if custom}
                <GeocoderFigure text={figureText(card?.[key], sizing, figureFormats[key])} {widest} />
              {:else}
                {const shown = $derived(paneFigure(row, key, card, sizing))}
                {#each shown.widest as text, index (index)}<ReservedText {text} />{/each}
                <span class="col-start-1 row-start-1 justify-self-stretch">{shown.text}</span>
              {/if}
            </dd>
          </div>
        {/each}
        {#if !custom}
          <dt class="text-neutral-600 dark:text-neutral-400">{$t('admin.geocoder_nightly_update')}</dt>
          <dd class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-1.5 font-medium">
            {#each ['ssd', 'hdd'] as const as drive (drive)}
              <span class="font-normal text-neutral-600 dark:text-neutral-400">
                {$t(drive === 'ssd' ? 'admin.geocoder_ssd' : 'admin.geocoder_hdd')}
              </span>
              <span class="grid text-end">
                {#each drive === 'ssd' ? [...widestTimes, checkingText] : [...widestTimes, widestRange, checkingText] as text, index (index)}<ReservedText
                    {text}
                  />{/each}
                <span class="col-start-1 row-start-1">
                  {card?.updateSeconds
                    ? formatUpdateSeconds(card.updateSeconds[drive], $t)
                    : pendingText(loading, checkingText)}
                </span>
              </span>
            {/each}
          </dd>
        {/if}
      </dl>
      {#if custom}
        <div class="grid min-h-9 text-xs/[18px]">
          <div
            class="col-start-1 row-start-1"
            class:invisible={!shortfall || customUnavailable}
            aria-hidden={!shortfall || customUnavailable}
          >
            <span class="text-warning-900">
              {$t('admin.geocoder_shortfall', { values: { bytes: shortfall ?? required(0) } })}
            </span>
          </div>
          <div
            class="col-start-1 row-start-1 text-neutral-600 dark:text-neutral-400"
            class:invisible={!loading && !card?.updateBytesPending}
            aria-hidden={!loading && !card?.updateBytesPending}
          >
            {$t('admin.geocoder_checking_sizes')}
          </div>
          <div class="col-start-1 row-start-1" class:invisible={!customUnavailable} aria-hidden={!customUnavailable}>
            {unpublished
              ? $t('admin.geocoder_selection_unpublished')
              : (card?.error ?? $t('admin.geocoder_preset_sizes_unknown'))}
            <button
              type="button"
              disabled={disabled || locked}
              class="text-primary underline"
              onclick={() => preview.retry()}
            >
              {$t('retry')}
            </button>
          </div>
        </div>
      {:else if row === GeocoderPreset.Max || shortfall}
        <GeocoderWarning
          lines={[
            row === GeocoderPreset.Max &&
              `${
                typeof card?.recommendedMemoryBytes === 'number'
                  ? $t('admin.geocoder_ssd_memory', { values: { memory: required(card.recommendedMemoryBytes) } })
                  : $t('admin.geocoder_ssd_intro')
              } ${$t(
                (card?.updateSeconds?.hdd[1] ?? 0) > secondsPerHour
                  ? 'admin.geocoder_ssd_warning_hour'
                  : 'admin.geocoder_ssd_warning',
              )}`,
            !!shortfall && $t('admin.geocoder_shortfall', { values: { bytes: shortfall } }),
          ]}
          widestFirstLine={row === GeocoderPreset.Max ? widestMaxWarning : ''}
        />
      {/if}
    {/snippet}
  </GeocoderDetailPane>
</div>
