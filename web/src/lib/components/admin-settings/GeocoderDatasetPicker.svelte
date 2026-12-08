<script lang="ts">
  import FormatMessage from '#lib/elements/FormatMessage.svelte';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { getByteUnitString } from '#lib/utils/byte-units.ts';
  import {
    datasetChoices,
    datasetNames,
    exampleKeys,
    exampleModes,
    fields,
    formatAxisValue,
    formatFeatureCount,
    formatUpdateSeconds,
    type DatasetChoice,
  } from '#lib/utils/geocoder-display.ts';
  import {
    GeocoderPreset,
    type GeocoderPresetDto,
    type GeocoderPresetsResponseDto,
    type GeocoderSelectionDto,
  } from '@immich/sdk';
  import { Badge, Icon } from '@immich/ui';
  import { mdiAlertOutline, mdiMapMarkerOutline } from '@mdi/js';
  import type { Snippet } from 'svelte';
  import { t, type Translations } from 'svelte-i18n';

  interface Props {
    belowList?: Snippet;
    settings?: boolean;
    choice: DatasetChoice;
    catalog?: GeocoderPresetsResponseDto;
    checking: boolean;
    locked: boolean;
    updates: boolean;
    base: GeocoderPreset;
    selection: Partial<GeocoderSelectionDto>;
    customCard?: GeocoderPresetDto;
    checkingCustom: boolean;
    onPick: (choice: DatasetChoice) => void;
    onBase: (preset: GeocoderPreset) => void;
    onAxis: (axis: keyof GeocoderSelectionDto, value: string) => void;
    onRetry: () => void;
  }

  let {
    belowList,
    settings = false,
    choice,
    catalog,
    checking,
    locked,
    updates,
    base,
    selection,
    customCard,
    checkingCustom,
    onPick,
    onBase,
    onAxis,
    onRetry,
  }: Props = $props();
  const id = $props.id();
  const secondsPerHour = 3600;
  const cardFor = (preset: GeocoderPreset) => catalog?.presets.find((card) => card.preset === preset);
  const unavailable = $derived(updates && !checking && !catalog?.catalogDate);
  const bytes = (n: number) => getByteUnitString(n, $locale);
  const allPlaces = $derived(catalog?.axes.poiTier.find((option) => option.value === 'all')?.count);
  const customExample = $derived(selection.mode ? exampleModes[selection.mode] : undefined);
  const descriptions: Record<GeocoderPreset, Translations> = {
    cities: 'admin.geocoder_detail_cities',
    standard: 'admin.geocoder_detail_standard',
    streets: 'admin.geocoder_detail_streets',
    max: 'admin.geocoder_detail_max',
  };
  const settingsDescriptions: Record<GeocoderPreset, Translations> = {
    cities: 'admin.geocoder_settings_cities',
    standard: 'admin.geocoder_settings_standard',
    streets: 'admin.geocoder_detail_streets',
    max: 'admin.geocoder_settings_max',
  };
  const description = (row: GeocoderPreset) =>
    row === GeocoderPreset.Max && typeof allPlaces === 'number'
      ? $t(settings ? 'admin.geocoder_settings_max_count' : 'admin.geocoder_detail_max_count', {
          values: { count: formatFeatureCount(allPlaces, $locale) },
        })
      : $t((settings ? settingsDescriptions : descriptions)[row]);
  const reason = (row: DatasetChoice) => {
    if (row === GeocoderPreset.Cities) {
      return;
    }
    if (!updates) {
      return $t('admin.geocoder_enable_nightly');
    }
    if (checking) {
      return;
    }
    if (unavailable) {
      return $t('admin.geocoder_preset_sizes_unknown');
    }
    const offered =
      row === 'custom' ? catalog?.presets.some((item) => item.available && item.selection) : cardFor(row)?.available;
    return offered ? undefined : $t('admin.geocoder_preset_unavailable');
  };
  const sizeText = (value: number | null | undefined, loading: boolean) =>
    loading ? $t('admin.geocoder_checking_sizes') : typeof value === 'number' ? bytes(value) : '—';
</script>

{#snippet example(preset: GeocoderPreset)}
  <span class="flex items-center gap-1">
    <Icon icon={mdiMapMarkerOutline} size="14" class="shrink-0 text-neutral-600 dark:text-neutral-400" />
    <span>
      <FormatMessage key={exampleKeys[preset]}>
        {#snippet children({ message })}<strong class="font-semibold">{message}</strong>{/snippet}
      </FormatMessage>
    </span>
  </span>
{/snippet}

{#if unavailable}
  <div class="rounded-xl bg-warning-50 px-3 py-2 text-sm" role="status">
    <strong>{$t('admin.geocoder_unreachable')}</strong>
    {$t('admin.geocoder_unreachable_hint')}
    <button type="button" class="text-primary underline" onclick={onRetry}>{$t('retry')}</button>
  </div>
{/if}
{#if locked}
  <p class="rounded-xl bg-primary/5 px-3 py-2 text-sm">{$t('admin.geocoder_choice_locked')}</p>
{/if}
<div class="grid items-start gap-4 {settings ? '' : 'min-[760px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]'}">
  <div class="grid min-w-0 gap-2">
    <div
      class="grid min-w-0 {settings ? 'gap-2' : 'gap-1'}"
      role="radiogroup"
      aria-label={$t('admin.geocoder_preset_setting')}
    >
      <div class="flex flex-wrap items-center justify-between gap-x-2">
        <span class="text-sm font-medium text-primary">{$t('admin.geocoder_preset_setting')}</span>
        {#if typeof catalog?.freeBytes === 'number'}
          <span class="text-xs text-neutral-600 dark:text-neutral-400">
            {$t('admin.geocoder_free_on_server', { values: { size: bytes(catalog.freeBytes) } })}
          </span>
        {/if}
      </div>
      {#each datasetChoices as row (row)}
        {const card = $derived(row === 'custom' ? undefined : cardFor(row))}
        {const rowReason = $derived(reason(row))}
        {const disabled = $derived(locked || !!rowReason || (row !== GeocoderPreset.Cities && !!card?.error))}
        <label
          class="flex items-center border-2 {settings
            ? 'gap-3 rounded-2xl p-3.5'
            : 'gap-2.5 rounded-xl px-3 py-1.5'} has-focus-visible:outline-2 has-focus-visible:outline-primary {row ===
          choice
            ? 'border-primary bg-primary/5'
            : 'border-primary/10'} {disabled ? 'cursor-not-allowed opacity-55' : 'cursor-pointer'}"
        >
          <input
            type="radio"
            name={id}
            value={row}
            checked={row === choice}
            {disabled}
            onchange={() => onPick(row)}
            class="size-4 shrink-0 accent-primary"
          />
          <span class="min-w-0 grow">
            <span
              class="flex flex-wrap items-center gap-x-2 font-medium {settings ? 'text-base' : 'text-[15px]/[22px]'}"
            >
              {$t(datasetNames[row])}
              {#if row === GeocoderPreset.Cities}
                <Badge size="tiny" class="px-1.5 py-0 text-[11px]/[15px]" color="success" shape="round">
                  {$t('admin.geocoder_included')}
                </Badge>
              {:else if row === GeocoderPreset.Max}
                <Badge size="tiny" class="px-1.5 py-0 text-[11px]/[15px]" color="warning" shape="round">
                  {$t('admin.geocoder_ssd_recommended')}
                </Badge>
              {/if}
            </span>
            {#if settings}
              <span class="block text-sm text-neutral-600 dark:text-neutral-400">
                {row === 'custom' ? $t('admin.geocoder_settings_custom') : description(row)}
              </span>
              {const stats = $derived(row === 'custom' ? customCard : card)}
              <span class="block text-sm text-neutral-600 dark:text-neutral-400">
                {$t('admin.geocoder_settings_sizes', {
                  values: {
                    download: sizeText(
                      stats?.downloadBytes,
                      checking || (row === 'custom' && choice === 'custom' && checkingCustom),
                    ),
                    disk: sizeText(
                      stats?.diskBytes,
                      checking || (row === 'custom' && choice === 'custom' && checkingCustom),
                    ),
                    update: sizeText(
                      stats?.updateBytes,
                      checking || (row === 'custom' && choice === 'custom' && checkingCustom),
                    ),
                  },
                })}
              </span>
              {#if rowReason || card?.error}<span class="block text-xs">{rowReason ?? card?.error}</span>{/if}
              {#if row === choice && (row !== 'custom' || customExample)}
                <span class="mt-2 flex flex-wrap items-center gap-1 text-sm">
                  {$t('admin.geocoder_preview')}
                  {@render example(row === 'custom' ? customExample! : row)}
                </span>
              {/if}
              {#if card?.updateBytes && typeof catalog?.freeBytes === 'number' && card.updateBytes > catalog.freeBytes}
                <span class="text-xs text-warning-800">
                  {$t('admin.geocoder_shortfall', { values: { bytes: bytes(card.updateBytes - catalog.freeBytes) } })}
                </span>
              {/if}
            {:else}
              <span class="grid text-[13px]/[18px]">
                <span class="col-start-1 row-start-1" class:invisible={!!rowReason || !!card?.error}>
                  {#if row === 'custom'}<span class="text-neutral-600 dark:text-neutral-400">
                      {$t('admin.geocoder_custom_hint')}
                    </span>{:else}{@render example(row)}{/if}
                </span>
                <span
                  class="col-start-1 row-start-1 text-neutral-600 dark:text-neutral-400"
                  class:invisible={!rowReason && !card?.error}
                >
                  {rowReason ?? card?.error}
                </span>
              </span>
            {/if}
          </span>
          {#if !settings}<span class="shrink-0 text-end text-[13px] text-neutral-600 dark:text-neutral-400">
              {row === 'custom'
                ? $t('admin.geocoder_choose_size')
                : row === GeocoderPreset.Cities
                  ? $t('admin.geocoder_no_download')
                  : sizeText(card?.downloadBytes, checking)}
            </span>{/if}
        </label>
      {/each}
    </div>
    {@render belowList?.()}
  </div>
  {#if !settings || choice === 'custom'}
    <div
      class="grid min-w-0 rounded-2xl border border-primary/10 bg-white px-4 py-3.5 dark:bg-immich-dark-bg"
      aria-live="polite"
    >
      {#each settings ? (['custom'] as const) : datasetChoices as row (row)}
        {const custom = $derived(row === 'custom')}
        {const card = $derived(row === 'custom' ? customCard : cardFor(row))}
        {const loading = $derived(checking || (custom && checkingCustom))}
        {const shortfall = $derived((card?.updateBytes ?? 0) - (catalog?.freeBytes ?? Infinity))}
        <div
          data-pane={row}
          class="col-start-1 row-start-1 flex min-w-0 flex-col gap-2.5 text-[13px]/[18px]"
          class:invisible={row !== choice}
        >
          <div>
            <h2 class="text-base font-medium">{$t(datasetNames[row])}</h2>
            {#if row !== 'custom'}
              <p class="mt-1 text-neutral-600 dark:text-neutral-400">
                {description(row)}
              </p>
            {/if}
          </div>
          {#if custom}
            <div class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1">
              <label class="field">
                {$t('admin.geocoder_start_from')}
                <select
                  value={base}
                  disabled={locked || !updates}
                  onchange={(event) => onBase(event.currentTarget.value as GeocoderPreset)}
                >
                  {#each Object.values(GeocoderPreset) as preset (preset)}
                    <option value={preset} disabled={!cardFor(preset)?.available}>{$t(datasetNames[preset])}</option>
                  {/each}
                </select>
              </label>
              {#each fields as [axis, label] (axis)}
                {const selected = $derived(selection[axis])}
                <label class="field">
                  {$t(label)}
                  <select
                    value={selected}
                    disabled={locked || !updates}
                    onchange={(event) => onAxis(axis, event.currentTarget.value)}
                  >
                    {#if settings && selected && !catalog?.axes[axis].some((option) => option.value === selected)}<option
                        value={selected}
                      >
                        {selected}
                      </option>{/if}
                    {#each catalog?.axes[axis] ?? [] as option (option.value)}
                      <option value={option.value}>{formatAxisValue(axis, option, $t, $locale)}</option>
                    {/each}
                  </select>
                </label>
              {/each}
            </div>
            {#if customExample}{@render example(customExample)}{/if}
          {/if}
          {#if updates && (reason(row) || card?.error)}
            <p class="text-neutral-600 dark:text-neutral-400">{reason(row) ?? card?.error}</p>
          {/if}
          <dl
            class={custom
              ? 'flex flex-wrap gap-x-3 gap-y-0.5 text-xs'
              : 'grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1'}
          >
            {#each [['downloadBytes', 'download'], ['diskBytes', 'admin.geocoder_on_disk'], ['updateBytes', 'admin.geocoder_free_for_updates']] as const as [key, label] (key)}
              <div class={custom ? 'flex gap-1' : 'contents'}>
                <dt class="text-neutral-600 dark:text-neutral-400">{$t(label)}</dt>
                <dd class="text-end font-medium">
                  {#if row === GeocoderPreset.Cities && key === 'downloadBytes' && !loading}
                    {typeof card?.downloadBytes === 'number'
                      ? $t('admin.geocoder_none_redownload', { values: { size: bytes(card.downloadBytes) } })
                      : $t('none')}
                  {:else}
                    {sizeText(card?.[key], loading)}
                  {/if}
                </dd>
              </div>
            {/each}
            {#if !custom}
              <dt class="text-neutral-600 dark:text-neutral-400">{$t('admin.geocoder_nightly_update')}</dt>
              <dd class="text-end font-medium">
                {#each ['ssd', 'hdd'] as const as drive (drive)}
                  <div>
                    <span class="font-normal text-neutral-600 dark:text-neutral-400">
                      {$t(drive === 'ssd' ? 'admin.geocoder_ssd' : 'admin.geocoder_hdd')}
                    </span>
                    {card?.updateSeconds ? formatUpdateSeconds(card.updateSeconds[drive], $t) : sizeText(null, loading)}
                  </div>
                {/each}
              </dd>
            {/if}
          </dl>
          {#if row === GeocoderPreset.Max || shortfall > 0}
            <div
              class="flex items-start gap-2 rounded-[10px] bg-warning-50 px-2.5 py-2 text-xs/[17px] text-warning-900"
            >
              <Icon icon={mdiAlertOutline} size="16" class="shrink-0" />
              <div>
                {#if row === GeocoderPreset.Max}
                  <p>
                    {typeof card?.recommendedMemoryBytes === 'number'
                      ? $t('admin.geocoder_ssd_memory', { values: { memory: bytes(card.recommendedMemoryBytes) } })
                      : $t('admin.geocoder_ssd_intro')}
                    {$t(
                      (card?.updateSeconds?.hdd[1] ?? 0) > secondsPerHour
                        ? 'admin.geocoder_ssd_warning_hour'
                        : 'admin.geocoder_ssd_warning',
                    )}
                  </p>
                {/if}
                {#if shortfall > 0}<p>{$t('admin.geocoder_shortfall', { values: { bytes: bytes(shortfall) } })}</p>{/if}
              </div>
            </div>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</div>

<style lang="postcss">
  @reference "../../../app.css";
  .field {
    @apply col-span-2 grid grid-cols-subgrid items-center text-xs font-medium text-primary;
  }
  .field select {
    @apply min-w-0 rounded-lg border border-primary/10 bg-light-200 px-2 py-1 text-[13px]/[18px] font-normal text-black dark:bg-immich-dark-gray dark:text-immich-dark-fg;
  }
</style>
