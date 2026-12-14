<script lang="ts">
  import GeocoderFigure from '#lib/components/admin-settings/GeocoderFigure.svelte';
  import ReservedText from '#lib/elements/ReservedText.svelte';
  import { locale } from '#lib/stores/preferences.store.ts';
  import {
    datasetChoices,
    datasetNames,
    datasetReason,
    formatFreeBytes,
    widestFreeFigure,
    type DatasetChoice,
  } from '#lib/utils/geocoder-display.ts';
  import { GeocoderPreset, type GeocoderPresetDto, type GeocoderPresetsResponseDto } from '@immich/sdk';
  import { Badge } from '@immich/ui';
  import { tick, type Snippet } from 'svelte';
  import { t } from 'svelte-i18n';

  type Props = {
    choice: DatasetChoice;
    catalog?: GeocoderPresetsResponseDto;
    checking: boolean;
    updates: boolean;
    freeBytes?: number | null;
    compact?: boolean;
    disabled?: boolean;
    locked?: boolean;
    edited?: boolean;
    canPick?: (row: DatasetChoice) => boolean;
    onPick: (choice: DatasetChoice) => void;
    onRetry?: () => void;
    details: Snippet<[row: DatasetChoice, card: GeocoderPresetDto | undefined, reason: string | undefined]>;
    aside?: Snippet<[row: DatasetChoice, card: GeocoderPresetDto | undefined]>;
  };

  const {
    choice,
    catalog,
    checking,
    updates,
    freeBytes,
    compact = false,
    disabled = false,
    locked = false,
    edited = false,
    canPick = () => true,
    onPick,
    onRetry,
    details,
    aside,
  }: Props = $props();
  let radioChoice = $derived(choice);
  async function selectDataset(row: DatasetChoice) {
    onPick(row);
    await tick();
    radioChoice = choice;
  }

  const id = $props.id();
  const cardFor = (preset: GeocoderPreset) => catalog?.presets.find((card) => card.preset === preset);
  const unavailable = $derived(updates && !checking && !catalog?.catalogDate);
  const freeText = $derived(
    typeof freeBytes === 'number'
      ? $t('admin.geocoder_free_on_server', { values: { size: formatFreeBytes(freeBytes, $locale) } })
      : '',
  );
  const widestFreeText = $derived($t('admin.geocoder_free_on_server', { values: { size: widestFreeFigure($locale) } }));
</script>

<div
  class="grid min-w-0 {compact ? 'gap-1' : 'gap-2'}"
  role="radiogroup"
  aria-label={$t('admin.geocoder_preset_setting')}
>
  <div class="flex flex-wrap items-center justify-between gap-x-2">
    <span class="flex items-center gap-x-1.5 text-sm font-medium text-primary">
      {$t('admin.geocoder_preset_setting')}
      {#if edited}<Badge size="tiny" color="warning" shape="round" class="-my-px">{$t('unsaved_change')}</Badge>{/if}
    </span>
    <span class="grid justify-items-end text-xs text-neutral-600 tabular-nums dark:text-neutral-400">
      {#if !compact}
        <ReservedText class="font-bold" text={`${$t('admin.geocoder_unreachable')} ${$t('try_again')}`} />
        {#if unavailable}<span class="col-start-1 row-start-1" role="status">
            <strong class="text-black dark:text-immich-dark-fg">{$t('admin.geocoder_unreachable')}</strong>
            <button type="button" class="text-primary underline" onclick={onRetry}>{$t('try_again')}</button>
          </span>{/if}
      {/if}
      <span class="col-start-1 row-start-1 grid justify-items-end text-end" class:invisible={!compact && unavailable}>
        <GeocoderFigure text={checking ? undefined : freeText} widest={widestFreeText} />
      </span>
    </span>
  </div>
  {#each datasetChoices as row (row)}
    {const card = $derived(row === 'custom' ? undefined : cardFor(row))}
    {const rowReason = $derived(datasetReason(row, { catalog, checking, updates }, $t))}
    {const rowDisabled = $derived(
      disabled || locked || !canPick(row) || !!rowReason || (row !== GeocoderPreset.Cities && !!card?.error),
    )}
    <label
      class="flex items-center border-2 {compact
        ? 'gap-2.5 rounded-xl px-3 py-1.5'
        : 'gap-3 rounded-2xl p-3.5'} has-focus-visible:outline-2 has-focus-visible:outline-primary {row === choice
        ? 'border-primary bg-primary/5'
        : 'border-primary/10'} {rowDisabled ? 'cursor-not-allowed opacity-55' : 'cursor-pointer'}"
    >
      <input
        type="radio"
        name={id}
        value={row}
        bind:group={radioChoice}
        disabled={rowDisabled}
        onchange={() => selectDataset(row)}
        class="size-4 shrink-0 accent-primary"
      />
      <span class="min-w-0 grow">
        <span class="flex flex-wrap items-center gap-x-2 font-medium {compact ? 'text-[15px]/[22px]' : 'text-base'}">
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
        {@render details(row, card, rowReason)}
      </span>
      {@render aside?.(row, card)}
    </label>
  {/each}
</div>
