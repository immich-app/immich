<script lang="ts">
  import GeocoderExample from '#lib/components/admin-settings/GeocoderExample.svelte';
  import { locale } from '#lib/stores/preferences.store.ts';
  import {
    axisOptions,
    datasetNames,
    exampleModes,
    fields,
    formatAxisValue,
    formatSelectedAxisValue,
    isOptionOffered,
    offeredSelection,
    onboardingAxisValues,
  } from '#lib/utils/geocoder-display.ts';
  import {
    GeocoderPreset,
    type GeocoderAxesDto,
    type GeocoderPresetsResponseDto,
    type GeocoderSelectionDto,
  } from '@immich/sdk';
  import { Badge } from '@immich/ui';
  import type { Snippet } from 'svelte';
  import { locale as language, t, type Translations } from 'svelte-i18n';

  type Props = {
    catalog?: GeocoderPresetsResponseDto;
    base: GeocoderPreset;
    selection: Partial<GeocoderSelectionDto>;
    updates: boolean;
    compact?: boolean;
    disabled?: boolean;
    locked?: boolean;
    baseLocked?: boolean;
    axisLocked?: (axis: keyof GeocoderSelectionDto) => boolean;
    savedBase?: GeocoderPreset;
    savedSelection?: Partial<GeocoderSelectionDto>;
    lockNote?: Snippet<[key: string]>;
    onBase: (preset: GeocoderPreset) => void;
    onAxis: (axis: keyof GeocoderSelectionDto, value: string) => void;
  };

  const {
    catalog,
    base,
    selection,
    updates,
    compact = false,
    disabled = false,
    locked = false,
    baseLocked = false,
    axisLocked = () => false,
    savedBase,
    savedSelection,
    lockNote,
    onBase,
    onAxis,
  }: Props = $props();

  const id = $props.id();
  const cardFor = (preset: GeocoderPreset) => catalog?.presets.find((card) => card.preset === preset);
  const axisValues = (axis: keyof GeocoderAxesDto) => {
    const options = catalog?.axes[axis] ?? [];
    return compact ? onboardingAxisValues(axis, options) : options;
  };
  const rules = $derived(catalog?.constraints ?? []);
  const pickOption = (axis: keyof GeocoderSelectionDto, value: string) => {
    const before = { ...selection };
    const after = offeredSelection({ ...before, [axis]: value }, catalog, { locked: axisLocked, picked: axis });
    onAxis(axis, value);
    for (const other of Object.keys(after) as (keyof GeocoderSelectionDto)[]) {
      if (other !== axis && after[other] !== undefined && after[other] !== before[other]) {
        onAxis(other, after[other]);
      }
    }
  };
  const customExample = $derived(selection.mode ? exampleModes[selection.mode] : undefined);
  const [region, detail, pointsOfInterest, water, precision, names] = fields;
  const settingsFields = [region, detail, precision, pointsOfInterest, water, names] as const;
  const hints: Partial<Record<keyof GeocoderSelectionDto, Translations>> = {
    region: 'admin.geocoder_region_help',
    quality: 'admin.geocoder_precision_help',
    water: 'admin.geocoder_water_help',
  };
  const firstRegion = $derived(catalog?.axes.region.find((option) => option.value !== 'planet')?.value);
</script>

{#snippet changed()}
  <Badge size="tiny" color="warning" shape="round" class="-my-px">{$t('unsaved_change')}</Badge>
{/snippet}

<div class={compact ? 'fields' : 'settings-fields'}>
  <label class="field">
    <span>
      {$t('admin.geocoder_start_from')}
      {#if savedBase !== undefined && base !== savedBase}{@render changed()}{/if}
    </span>
    <span class="option-label">
      <span aria-hidden="true">{$t(datasetNames[base])}</span>
      <select
        aria-label={$t('admin.geocoder_start_from')}
        title={$t(datasetNames[base])}
        value={base}
        disabled={disabled || locked || baseLocked || !updates}
        onchange={(event) => onBase(event.currentTarget.value as GeocoderPreset)}
      >
        {#each Object.values(GeocoderPreset) as preset (preset)}
          <option value={preset} disabled={!cardFor(preset)?.available}>{$t(datasetNames[preset])}</option>
        {/each}
      </select>
    </span>
    {#if !compact}<span class="helper">{$t('admin.geocoder_start_help')}</span>{/if}
  </label>
  {#each compact ? fields : settingsFields as [axis, label] (axis)}
    {const selected = $derived(selection[axis])}
    {const option = $derived(axisValues(axis).find((option) => option.value === selected))}
    {const optionLabel = $derived(option ? formatAxisValue(axis, option, $t, $locale, selection.region) : selected)}
    {const selectedLabel = $derived(
      option ? formatSelectedAxisValue(axis, option, $t, $locale, selection.region) : selected,
    )}
    {const hint = hints[axis]}
    {const choices = $derived(
      axisOptions(
        axis,
        axisValues(axis).filter(
          (option) =>
            (compact || axis !== 'region' || option.value !== 'planet') &&
            (option.value === selected || isOptionOffered(axis, option.value, selection, rules, axisLocked)),
        ),
        { t: $t, locale: $locale, language: $language, region: selection.region },
      ),
    )}
    <div class="field">
      <label for={`${id}-${axis}`}>
        {$t(label)}
        {#if savedSelection && selected !== savedSelection[axis]}{@render changed()}{/if}
      </label>
      {#if !compact && axis === 'region'}
        <label class="flex items-center gap-2 text-base font-normal text-black dark:text-immich-dark-fg">
          <input
            type="checkbox"
            id={selected === 'planet' ? `${id}-region` : undefined}
            aria-label={$t('admin.geocoder_world')}
            checked={selected === 'planet'}
            disabled={disabled || locked || axisLocked('region') || !updates || !firstRegion}
            onchange={(event) => pickOption('region', event.currentTarget.checked ? 'planet' : firstRegion!)}
          />
          {$t('admin.geocoder_world')}
        </label>
      {/if}
      {#if compact || axis !== 'region' || selected !== 'planet'}<div class="option-label">
          <span aria-hidden="true">{selectedLabel}</span>
          <select
            id={`${id}-${axis}`}
            aria-label={$t(label)}
            title={optionLabel}
            value={selected}
            disabled={disabled || locked || axisLocked(axis) || !updates}
            onchange={(event) => pickOption(axis, event.currentTarget.value)}
          >
            {#if !compact && selected && !catalog?.axes[axis].some((option) => option.value === selected)}<option
                value={selected}
              >
                {selected}
              </option>{/if}
            {#each choices as option (option.value)}
              <option value={option.value}>{option.text}</option>
            {/each}
          </select>
        </div>{/if}
      {#if !compact && axis === 'region' && selected !== 'planet'}<span class="helper">
          {$t('admin.geocoder_region_picked_help', { values: { region: optionLabel } })}
        </span>{:else if !compact && hint}<span class="helper">{$t(hint)}</span>{/if}
      {@render lockNote?.(`customize.${axis}`)}
    </div>
  {/each}
</div>
<div class="grid">
  {#each Object.values(GeocoderPreset) as preset (preset)}
    <div
      class="col-start-1 row-start-1"
      class:invisible={preset !== customExample}
      aria-hidden={preset !== customExample}
    >
      <GeocoderExample {preset} />
    </div>
  {/each}
</div>

<style lang="postcss">
  @reference "../../../app.css";
  .field {
    @apply text-xs font-medium text-primary;
  }
  .fields {
    @apply grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1;
  }
  .fields .field {
    @apply col-span-full grid grid-cols-subgrid items-center gap-y-0.5;
  }
  .fields .field > :first-child {
    @apply leading-[14px] whitespace-nowrap;
  }
  @container (width < 18.75rem) {
    .fields {
      @apply grid-cols-1;
    }
    .fields .field > :first-child {
      @apply whitespace-normal;
    }
  }
  .fields .option-label {
    @apply min-w-0 tracking-normal;
  }
  /* selects ignore line-height, so the height is fixed */
  .fields .option-label select {
    @apply h-7 w-full py-[5px] text-[13px]/[16px];
  }
  .settings-fields {
    @apply grid gap-4;
    grid-template-columns: repeat(auto-fit, minmax(min(310px, 100%), 1fr));
  }
  .settings-fields .field {
    @apply flex min-w-0 flex-col items-stretch gap-1.5 text-sm;
  }
  .settings-fields .field select {
    @apply w-full px-3 py-2.5 text-base;
  }
  .settings-fields .field > :first-child {
    @apply flex flex-wrap items-center gap-x-1.5;
  }
  .option-label {
    @apply relative isolate grid;
  }
  .option-label > span {
    @apply pointer-events-none z-1 m-px min-w-0 rounded-s-lg bg-light-200 font-normal text-black dark:bg-immich-dark-gray dark:text-immich-dark-fg;
  }
  .settings-fields .option-label > span {
    @apply me-7 py-2.5 ps-3 text-base;
    overflow-wrap: anywhere;
  }
  .fields .option-label > * {
    @apply col-start-1 row-start-1;
  }
  .fields .option-label > span {
    @apply me-4 content-center truncate ps-2 text-[13px]/[18px];
  }
  .settings-fields .option-label select {
    @apply absolute inset-0 h-full;
  }
  .helper {
    @apply text-[13px]/[18px] font-normal text-neutral-600 dark:text-neutral-400;
  }

  .field select {
    @apply min-w-0 rounded-lg border border-primary/10 bg-light-200 px-2 py-1 text-[13px]/[18px] font-normal text-black dark:bg-immich-dark-gray dark:text-immich-dark-fg;
  }
  .field select:disabled {
    @apply cursor-not-allowed bg-gray-300 text-dark dark:bg-gray-900 dark:text-gray-200;
  }
  .option-label:has(select:disabled) > span {
    @apply bg-gray-300 text-dark dark:bg-gray-900 dark:text-gray-200;
  }
</style>
