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
    datasetDescriptionCounts,
    datasetNames,
    figureText,
    formatAbout,
    formatDownloadBytes,
    formatFreeBytes,
    formatRequiredBytes,
    shortfallText,
    sizeText,
    widestFigure,
    widestPlaceCount,
    type DatasetChoice,
  } from '#lib/utils/geocoder-display.ts';
  import {
    GeocoderPreset,
    type GeocoderPresetDto,
    type GeocoderPresetsResponseDto,
    type GeocoderSelectionDto,
  } from '@immich/sdk';
  import { Alert, Text } from '@immich/ui';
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
    edited: boolean;
    savedBase: GeocoderPreset;
    savedSelection: Partial<GeocoderSelectionDto>;
    servingName?: DatasetChoice;
    citiesBytes?: number;
    baseLocked: boolean;
    canPick: (row: DatasetChoice) => boolean;
    axisLocked: (axis: keyof GeocoderSelectionDto) => boolean;
    lockNote: Snippet<[key: string]>;
    onPick: (choice: DatasetChoice) => void;
    onBase: (preset: GeocoderPreset) => void;
    onAxis: (axis: keyof GeocoderSelectionDto, value: string) => void;
    onRetry: () => void;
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
    edited,
    savedBase,
    savedSelection,
    servingName,
    citiesBytes,
    baseLocked,
    canPick,
    axisLocked,
    lockNote,
    onPick,
    onBase,
    onAxis,
    onRetry,
  }: Props = $props();

  const free = $derived(
    choice === 'custom' && preview.freeBytes !== undefined ? preview.freeBytes : catalog?.freeBytes,
  );
  const checkingText = $derived($t('admin.geocoder_checking_sizes'));
  const widest = $derived(widestFigure($locale));
  const bytes = (n: number) => formatDownloadBytes(n, $locale);
  const required = (n: number) => formatRequiredBytes(n, $locale);
  const figureFormats = { downloadBytes: bytes, diskBytes: required, updateBytes: required };
  const unpublished = $derived(breaksCatalogRule(selection, catalog?.constraints ?? []));
  const descriptions: Record<GeocoderPreset, Translations> = {
    cities: 'admin.geocoder_settings_cities',
    standard: 'admin.geocoder_settings_standard',
    streets: 'admin.geocoder_detail_streets',
    max: 'admin.geocoder_settings_max',
  };
  const countedDescriptions: Partial<Record<GeocoderPreset, Translations>> = {
    cities: 'admin.geocoder_settings_cities_count',
    max: 'admin.geocoder_settings_max_count',
  };
  const descriptionCounts = $derived(datasetDescriptionCounts(catalog));
  const describe = (row: GeocoderPreset, count: number | undefined) => {
    const counted = countedDescriptions[row];
    return counted && count
      ? $t(counted, { values: { count: formatAbout({ count }, $locale) } })
      : $t(descriptions[row]);
  };
  const sizePhrase = (
    key: Translations,
    name: 'download' | 'disk' | 'update',
    value: number | null | undefined,
    loading: boolean,
    format: (n: number) => string,
  ) => {
    const phrase = (figure: string) => $t(key, { values: { [name]: figure } });
    const figure = figureText(value, loading, format);
    return {
      text: figure === undefined ? undefined : phrase(figure),
      widest: phrase(widest),
      checking: phrase(checkingText),
    };
  };
  const rowSizes = (row: GeocoderPreset, card: GeocoderPresetDto | undefined) => {
    const cities = row === GeocoderPreset.Cities;
    const download = sizePhrase(
      cities ? 'admin.geocoder_preset_redownload' : 'admin.geocoder_preset_download',
      'download',
      card?.downloadBytes,
      checking,
      bytes,
    );
    const disk = sizePhrase(
      'admin.geocoder_preset_disk',
      'disk',
      cities ? (citiesBytes ?? catalog?.seedDiskBytes) : card?.diskBytes,
      checking,
      required,
    );
    const update = sizePhrase(
      'admin.geocoder_preset_update',
      'update',
      card?.updateBytes,
      checking || !!card?.updateBytesPending,
      required,
    );
    return cities ? [disk, download, update] : [download, disk, update];
  };
</script>

<div class="grid items-start gap-4">
  <div class="grid min-w-0 gap-2">
    <GeocoderDatasetList
      {choice}
      {catalog}
      {checking}
      {updates}
      freeBytes={free}
      {disabled}
      {edited}
      {canPick}
      {onPick}
      {onRetry}
    >
      {#snippet details(row, card, rowReason)}
        {const reasonShown = $derived(updates && (!!rowReason || !!card?.error))}
        {const rowShortfall = $derived(shortfallText(card?.updateBytes, free, $locale))}
        <span class="grid text-sm text-neutral-600 dark:text-neutral-400">
          <span class="col-start-1 row-start-1" class:invisible={row === 'custom' && reasonShown}>
            {row === 'custom' ? $t('admin.geocoder_settings_custom') : describe(row, descriptionCounts[row])}
          </span>
          {#if row !== 'custom'}<ReservedText text={describe(row, widestPlaceCount)} />{/if}
          {#if row === 'custom'}
            <span class="col-start-1 row-start-1 text-xs" class:invisible={!reasonShown}>
              {rowReason ?? card?.error}
            </span>
          {/if}
        </span>
        {#if row !== 'custom'}
          {const sizes = $derived(rowSizes(row, card))}
          <span class="grid text-sm text-neutral-600 dark:text-neutral-400">
            <span
              class="col-start-1 row-start-1 flex flex-wrap gap-x-1.5"
              class:invisible={reasonShown}
              aria-hidden={reasonShown}
            >
              {#each sizes as size, index (index)}<span class="flex gap-x-1.5">
                  <span class="grid tabular-nums">
                    <GeocoderFigure text={size.text} widest={size.widest} checkingLabel={size.checking} />
                  </span>
                  {#if index < sizes.length - 1}<span aria-hidden="true">·</span>{/if}
                </span>{/each}
            </span>
            <span
              class="col-start-1 row-start-1 text-xs text-black dark:text-immich-dark-fg"
              class:invisible={!reasonShown}
            >
              {rowReason ?? card?.error}
            </span>
          </span>
        {/if}
        {#if !updates && rowReason}<span class="block text-xs">{rowReason}</span>{/if}
        {#if row === choice && row !== 'custom'}
          <span class="mt-2 flex flex-wrap items-center gap-1 text-sm">
            {$t('admin.geocoder_preview')}
            <GeocoderExample preset={row} />
          </span>
        {/if}
        {#if rowShortfall}
          <span class="mt-2 block">
            <GeocoderWarning lines={[$t('admin.geocoder_shortfall', { values: { bytes: rowShortfall } })]} />
          </span>
        {/if}
      {/snippet}
    </GeocoderDatasetList>
    {@render lockNote('preset')}
  </div>
  {#if choice === 'custom'}
    <GeocoderDetailPane rows={['custom']} {choice}>
      {#snippet pane()}
        {const card = $derived(preview.card)}
        {const loading = $derived(checking || preview.checking)}
        {const shortfall = $derived(shortfallText(card?.updateBytes, free, $locale))}
        <GeocoderCustomForm
          {catalog}
          {base}
          {selection}
          {updates}
          {disabled}
          {baseLocked}
          {axisLocked}
          {savedBase}
          {savedSelection}
          {lockNote}
          {onBase}
          {onAxis}
        />
        <dl
          class="grid grid-cols-[repeat(auto-fit,minmax(min(160px,100%),1fr))] gap-2 rounded-xl bg-primary/5 px-4 py-3"
        >
          {#each [['downloadBytes', 'download'], ['diskBytes', 'admin.geocoder_on_disk'], ['updateBytes', 'admin.geocoder_free_for_updates']] as const as [key, label] (key)}
            {const sizing = $derived(loading || (key === 'updateBytes' && !!card?.updateBytesPending))}
            <div class="flex flex-col gap-0.5">
              <dt class="text-neutral-600 dark:text-neutral-400">{$t(label)}</dt>
              <dd
                class="grid text-base font-medium tabular-nums"
                class:text-danger={key === 'updateBytes' && !!shortfall}
              >
                {#each [widest, checkingText] as text, index (index)}<ReservedText {text} />{/each}
                <span class="col-start-1 row-start-1 justify-self-stretch">
                  {sizeText(card?.[key], sizing, figureFormats[key], checkingText)}
                </span>
              </dd>
            </div>
          {/each}
        </dl>
        <div class="grid">
          {#if shortfall}
            <div
              role="alert"
              class="col-start-1 row-start-1"
              class:invisible={!shortfall || preview.unavailable}
              aria-hidden={!shortfall || preview.unavailable}
            >
              <Alert color="warning" size="medium" class="text-base text-black dark:text-immich-dark-fg">
                <div class="flex flex-col gap-1">
                  <Text size="medium" fontWeight="semi-bold">{$t('admin.geocoder_wont_fit')}</Text>
                  <Text size="small">
                    {$t('admin.geocoder_wont_fit_detail', {
                      values: {
                        need: typeof card?.updateBytes === 'number' ? required(card.updateBytes) : '—',
                        free: typeof free === 'number' ? formatFreeBytes(free, $locale) : '—',
                      },
                    })}
                  </Text>
                </div>
              </Alert>
            </div>
          {/if}
          {#if preview.unavailable}
            <div
              class="col-start-1 row-start-1"
              class:invisible={!preview.unavailable}
              aria-hidden={!preview.unavailable}
            >
              {unpublished
                ? $t('admin.geocoder_selection_unpublished')
                : (card?.error ?? $t('admin.geocoder_preset_sizes_unknown'))}
              <button type="button" {disabled} class="text-primary underline" onclick={() => preview.retry()}>
                {$t('retry')}
              </button>
            </div>
          {/if}
        </div>
        {#if edited}<p class="text-sm text-neutral-600 dark:text-neutral-400">
            {servingName && servingName !== 'custom'
              ? $t('admin.geocoder_after_save', { values: { dataset: $t(datasetNames[servingName]) } })
              : $t('admin.geocoder_after_save_in_use')}
          </p>{/if}
      {/snippet}
    </GeocoderDetailPane>
  {/if}
</div>
