<script lang="ts">
  import FormatMessage from '#lib/elements/FormatMessage.svelte';
  import ReservedText from '#lib/elements/ReservedText.svelte';
  import { locale } from '#lib/stores/preferences.store.ts';
  import {
    axisOptions,
    breaksCatalogRule,
    datasetChoices,
    datasetNames,
    exampleKeys,
    exampleModes,
    fields,
    formatAbout,
    formatAxisValue,
    formatDownloadBytes,
    formatFreeBytes,
    formatRequiredBytes,
    formatSelectedAxisValue,
    formatShortfall,
    formatUpdateSeconds,
    hasShortfall,
    isOptionOffered,
    offeredSelection,
    onboardingAxisValues,
    poiTierCount,
    widestFigure,
    widestFreeFigure,
    widestUpdateRange,
    widestUpdateTimes,
    type DatasetChoice,
  } from '#lib/utils/geocoder-display.ts';
  import {
    GeocoderPreset,
    type GeocoderAxesDto,
    type GeocoderPresetDto,
    type GeocoderPresetsResponseDto,
    type GeocoderSelectionDto,
  } from '@immich/sdk';
  import { Alert, Badge, Icon, Text } from '@immich/ui';
  import { mdiAlertOutline, mdiMapMarkerOutline } from '@mdi/js';
  import { tick, type Snippet } from 'svelte';
  import { locale as language, t, type Translations } from 'svelte-i18n';

  interface Props {
    belowList?: Snippet;
    /** Says where a setting the config file or the environment sets comes from, by its key under the geocoder's. */
    lockNote?: Snippet<[key: string]>;
    canPick?: (row: DatasetChoice) => boolean;
    axisLocked?: (axis: keyof GeocoderSelectionDto) => boolean;
    baseLocked?: boolean;
    citiesBytes?: number;
    disabled?: boolean;
    edited?: boolean;
    savedBase?: GeocoderPreset;
    savedSelection?: Partial<GeocoderSelectionDto>;
    servingName?: DatasetChoice;
    customUnavailable?: boolean;
    onRetryCustom?: () => void;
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
    customFreeBytes?: number | null;
    onPick: (choice: DatasetChoice) => void;
    onBase: (preset: GeocoderPreset) => void;
    onAxis: (axis: keyof GeocoderSelectionDto, value: string) => void;
    onRetry: () => void;
  }

  let {
    belowList,
    lockNote,
    citiesBytes,
    canPick = () => true,
    axisLocked = () => false,
    baseLocked = false,
    disabled = false,
    edited = false,
    savedBase,
    savedSelection = {},
    servingName,
    customUnavailable = false,
    onRetryCustom,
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
    customFreeBytes,
    onPick,
    onBase,
    onAxis,
    onRetry,
  }: Props = $props();
  let radioChoice = $derived(choice);
  async function selectDataset(row: DatasetChoice) {
    onPick(row);
    await tick();
    radioChoice = choice;
  }

  const id = $props.id();
  const secondsPerHour = 3600;
  const widestPlaceCount = 88_800_000;
  const cardFor = (preset: GeocoderPreset) => catalog?.presets.find((card) => card.preset === preset);
  const free = $derived(choice === 'custom' && customFreeBytes !== undefined ? customFreeBytes : catalog?.freeBytes);
  const unavailable = $derived(updates && !checking && !catalog?.catalogDate);
  const checkingText = $derived($t('admin.geocoder_checking_sizes'));
  const widest = $derived(widestFigure($locale));
  const freeText = $derived(
    typeof free === 'number'
      ? $t('admin.geocoder_free_on_server', { values: { size: formatFreeBytes(free, $locale) } })
      : '',
  );
  const widestFreeText = $derived($t('admin.geocoder_free_on_server', { values: { size: widestFreeFigure($locale) } }));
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
  const shortfallText = (need: number | null | undefined) =>
    typeof need === 'number' && typeof free === 'number' && hasShortfall(need, free)
      ? formatShortfall(need, free, $locale)
      : undefined;
  const axisValues = (axis: keyof GeocoderAxesDto) => {
    const options = catalog?.axes[axis] ?? [];
    return settings ? options : onboardingAxisValues(axis, options);
  };
  const rules = $derived(catalog?.constraints ?? []);
  // The server's message for a combination the catalog rules out is for the API; the admin reads it translated.
  const unpublished = $derived(breaksCatalogRule(selection, rules));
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
  const allPlaces = $derived(poiTierCount(catalog, 'all'));
  const citiesSelection = $derived(cardFor(GeocoderPreset.Cities)?.selection);
  const landmarks = $derived(
    citiesSelection?.poiTier === 'landmarks'
      ? poiTierCount(catalog, citiesSelection.poiTier, citiesSelection.region)
      : undefined,
  );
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
  const countedDescriptions: Partial<Record<GeocoderPreset, Translations>> = {
    cities: 'admin.geocoder_detail_cities_count',
    max: 'admin.geocoder_detail_max_count',
  };
  const countedSettingsDescriptions: Partial<Record<GeocoderPreset, Translations>> = {
    cities: 'admin.geocoder_settings_cities_count',
    max: 'admin.geocoder_settings_max_count',
  };
  const descriptionCounts = $derived<Partial<Record<GeocoderPreset, number>>>({ cities: landmarks, max: allPlaces });
  const [region, detail, pointsOfInterest, water, precision, names] = fields;
  const settingsFields = [region, detail, precision, pointsOfInterest, water, names] as const;
  const hints: Partial<Record<keyof GeocoderSelectionDto, Translations>> = {
    region: 'admin.geocoder_region_help',
    quality: 'admin.geocoder_precision_help',
    water: 'admin.geocoder_water_help',
  };
  const firstRegion = $derived(catalog?.axes.region.find((option) => option.value !== 'planet')?.value);

  const describe = (row: GeocoderPreset, count: number | undefined) => {
    const counted = (settings ? countedSettingsDescriptions : countedDescriptions)[row];
    return counted && count
      ? $t(counted, { values: { count: formatAbout({ count }, $locale) } })
      : $t((settings ? settingsDescriptions : descriptions)[row]);
  };
  const description = (row: GeocoderPreset) => describe(row, descriptionCounts[row]);
  const widestDescription = (row: GeocoderPreset) => describe(row, widestPlaceCount);
  const widestMaxWarning = $derived(
    `${$t('admin.geocoder_ssd_memory', { values: { memory: widest } })} ${$t('admin.geocoder_ssd_warning_hour')}`,
  );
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
  const pendingText = (loading: boolean) => (loading ? checkingText : '—');
  const sizeText = (value: number | null | undefined, loading: boolean, format: (n: number) => string) =>
    !loading && typeof value === 'number' ? format(value) : pendingText(loading);
  const figureText = (value: number | null | undefined, loading: boolean, format: (n: number) => string) =>
    loading ? undefined : sizeText(value, false, format);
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
    return { text: sizeText(card?.[key], sizing, figureFormats[key]), widest: [widest, checkingText] };
  };
</script>

{#snippet changed()}
  <!-- The tiny badge is 2 px taller than the label's line, so it overhangs by a pixel each side instead of moving the field. -->
  <Badge size="tiny" color="warning" shape="round" class="-my-px">{$t('unsaved_change')}</Badge>
{/snippet}

{#snippet warning(lines: (string | false)[], widestFirstLine = '')}
  <span
    class="flex items-start gap-2 rounded-[10px] border border-warning-200 bg-warning-100 px-2.5 py-2 text-xs/[17px] text-warning-800"
  >
    <Icon icon={mdiAlertOutline} size="16" class="shrink-0" />
    <!-- Each line is a paragraph of its own, as far from the next as the box is padded. -->
    <span class="grid gap-2">
      {#each lines.filter(Boolean) as line, index (line)}<span class="grid">
          <span class="col-start-1 row-start-1">{line}</span>
          {#if index === 0 && widestFirstLine}{@render reserve([widestFirstLine])}{/if}
        </span>{/each}
    </span>
  </span>
{/snippet}

{#snippet reserve(texts: string[])}
  {#each texts as text, index (index)}<ReservedText {text} />{/each}
{/snippet}

{#snippet figure(text: string | undefined, widestText: string, checkingLabel?: string)}
  {@render reserve([widestText])}
  {#if text === undefined}<span class="col-start-1 row-start-1 grid" aria-hidden={!checkingLabel}>
      <ReservedText text={widestText} />
      <span class="col-start-1 row-start-1 my-[0.3em] animate-pulse rounded-sm bg-gray-400/35"></span>
      {#if checkingLabel}<span class="sr-only">{checkingLabel}</span>{/if}
    </span>{:else}<span class="col-start-1 row-start-1 justify-self-stretch">{text}</span>{/if}
{/snippet}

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

<!-- Onboarding gives the notices beside its buttons. -->
{#if locked && settings}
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
        <span class="flex items-center gap-x-1.5 text-sm font-medium text-primary">
          {$t('admin.geocoder_preset_setting')}
          {#if settings && edited}{@render changed()}{/if}
        </span>
        <span class="grid justify-items-end text-xs text-neutral-600 tabular-nums dark:text-neutral-400">
          {#if settings}
            <ReservedText class="font-bold" text={`${$t('admin.geocoder_unreachable')} ${$t('try_again')}`} />
            {#if unavailable}<span class="col-start-1 row-start-1" role="status">
                <strong class="text-black dark:text-immich-dark-fg">{$t('admin.geocoder_unreachable')}</strong>
                <button type="button" class="text-primary underline" onclick={onRetry}>{$t('try_again')}</button>
              </span>{/if}
          {/if}
          <span
            class="col-start-1 row-start-1 grid justify-items-end text-end"
            class:invisible={settings && unavailable}
          >
            {@render figure(checking ? undefined : freeText, widestFreeText)}
          </span>
        </span>
      </div>
      {#each datasetChoices as row (row)}
        {const card = $derived(row === 'custom' ? undefined : cardFor(row))}
        {const rowReason = $derived(reason(row))}
        {const rowShortfall = $derived(shortfallText(card?.updateBytes))}
        {const rowDisabled = $derived(
          disabled || locked || !canPick(row) || !!rowReason || (row !== GeocoderPreset.Cities && !!card?.error),
        )}
        <label
          class="flex items-center border-2 {settings
            ? 'gap-3 rounded-2xl p-3.5'
            : 'gap-2.5 rounded-xl px-3 py-1.5'} has-focus-visible:outline-2 has-focus-visible:outline-primary {row ===
          choice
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
              {const reasonShown = $derived(updates && (!!rowReason || !!card?.error))}
              <span class="grid text-sm text-neutral-600 dark:text-neutral-400">
                <span class="col-start-1 row-start-1" class:invisible={row === 'custom' && reasonShown}>
                  {row === 'custom' ? $t('admin.geocoder_settings_custom') : description(row)}
                </span>
                {#if row !== 'custom'}{@render reserve([widestDescription(row)])}{/if}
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
                    <!-- A separator keeps to the size before it, so a wrapped line never starts with one. -->
                    {#each sizes as size, index (index)}<span class="flex gap-x-1.5">
                        <span class="grid tabular-nums">{@render figure(size.text, size.widest, size.checking)}</span>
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
                  {@render example(row)}
                </span>
              {/if}
              {#if rowShortfall}
                <span class="mt-2 block">
                  {@render warning([$t('admin.geocoder_shortfall', { values: { bytes: rowShortfall } })])}
                </span>
              {/if}
            {:else}
              <span class="grid text-[13px]/[18px]">
                <span class="col-start-1 row-start-1" class:invisible={!!rowReason || !!card?.error}>
                  {#if row === 'custom'}<span class="text-neutral-600 dark:text-neutral-400">
                      {$t('admin.geocoder_custom_hint')}
                    </span>{:else}{@render example(row)}{/if}
                </span>
                {#if row !== GeocoderPreset.Cities}{@render reserve(rowReasonTexts)}{/if}
                <span
                  class="col-start-1 row-start-1 text-neutral-600 dark:text-neutral-400"
                  class:invisible={!rowReason && !card?.error}
                >
                  {rowReason ?? card?.error}
                </span>
              </span>
            {/if}
          </span>
          {#if !settings && (row === 'custom' || row === GeocoderPreset.Cities)}<span
              class="shrink-0 text-end text-[13px] text-neutral-600 dark:text-neutral-400"
            >
              {row === 'custom' ? $t('admin.geocoder_choose_size') : $t('admin.geocoder_no_download')}
            </span>{:else if !settings}<span
              class="grid shrink-0 justify-items-end text-end text-[13px] text-neutral-600 tabular-nums dark:text-neutral-400"
            >
              {@render figure(figureText(card?.downloadBytes, checking, bytes), widest, checkingText)}
            </span>{/if}
        </label>
      {/each}
    </div>
    {#if settings}{@render lockNote?.('preset')}{/if}
    {@render belowList?.()}
  </div>
  {#if !settings || choice === 'custom'}
    <div
      class="grid min-w-0 rounded-2xl border border-primary/10 bg-white px-4 py-3.5 dark:bg-neutral-900"
      aria-live="polite"
    >
      {#each settings ? (['custom'] as const) : datasetChoices as row (row)}
        {const custom = $derived(row === 'custom')}
        {const card = $derived(row === 'custom' ? customCard : cardFor(row))}
        {const loading = $derived(checking || (custom && checkingCustom))}
        {const shortfall = $derived(shortfallText(card?.updateBytes))}
        <div
          data-pane={row}
          class="@container col-start-1 row-start-1 flex min-w-0 flex-col text-[13px]/[18px]"
          class:gap-1.5={custom && !settings}
          class:gap-2.5={!custom || settings}
          class:invisible={row !== choice}
        >
          {#if !settings}<div>
              <h2 class="text-base font-medium">{$t(datasetNames[row])}</h2>
              {#if row !== 'custom'}
                {const paneReason = $derived(updates ? (reason(row) ?? card?.error) : undefined)}
                <p class="mt-1 grid text-neutral-600 dark:text-neutral-400">
                  <span class="col-start-1 row-start-1" class:invisible={!!paneReason}>{description(row)}</span>
                  {@render reserve([widestDescription(row), ...paneReasonTexts])}
                  <span class="col-start-1 row-start-1" class:invisible={!paneReason}>{paneReason}</span>
                </p>
              {/if}
            </div>{/if}
          {#if custom}
            <div class={settings ? 'settings-fields' : 'fields'}>
              <label class="field">
                <span>
                  {$t('admin.geocoder_start_from')}
                  {#if settings && base !== savedBase}{@render changed()}{/if}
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
                {#if settings}<span class="helper">{$t('admin.geocoder_start_help')}</span>{/if}
              </label>
              {#each settings ? settingsFields : fields as [axis, label] (axis)}
                {const selected = $derived(selection[axis])}
                {const option = $derived(axisValues(axis).find((option) => option.value === selected))}
                {const optionLabel = $derived(
                  option ? formatAxisValue(axis, option, $t, $locale, selection.region) : selected,
                )}
                {const selectedLabel = $derived(
                  option ? formatSelectedAxisValue(axis, option, $t, $locale, selection.region) : selected,
                )}
                {const hint = hints[axis]}
                {const choices = $derived(
                  axisOptions(
                    axis,
                    axisValues(axis).filter(
                      (option) =>
                        (!settings || axis !== 'region' || option.value !== 'planet') &&
                        (option.value === selected ||
                          isOptionOffered(axis, option.value, selection, rules, axisLocked)),
                    ),
                    { t: $t, locale: $locale, language: $language, region: selection.region },
                  ),
                )}
                <div class="field">
                  <label for={`${id}-${axis}`}>
                    {$t(label)}
                    {#if settings && selected !== savedSelection[axis]}{@render changed()}{/if}
                  </label>
                  {#if settings && axis === 'region'}
                    <label class="flex items-center gap-2 text-base font-normal text-black dark:text-immich-dark-fg">
                      <input
                        type="checkbox"
                        id={selected === 'planet' ? `${id}-region` : undefined}
                        aria-label={$t('admin.geocoder_world')}
                        checked={selected === 'planet'}
                        disabled={disabled || locked || axisLocked('region') || !updates || !firstRegion}
                        onchange={(event) =>
                          pickOption('region', event.currentTarget.checked ? 'planet' : firstRegion!)}
                      />
                      {$t('admin.geocoder_world')}
                    </label>
                  {/if}
                  {#if !settings || axis !== 'region' || selected !== 'planet'}<div class="option-label">
                      <span aria-hidden="true">{selectedLabel}</span>
                      <select
                        id={`${id}-${axis}`}
                        aria-label={$t(label)}
                        title={optionLabel}
                        value={selected}
                        disabled={disabled || locked || axisLocked(axis) || !updates}
                        onchange={(event) => pickOption(axis, event.currentTarget.value)}
                      >
                        {#if settings && selected && !catalog?.axes[axis].some((option) => option.value === selected)}<option
                            value={selected}
                          >
                            {selected}
                          </option>{/if}
                        {#each choices as option (option.value)}
                          <option value={option.value}>{option.text}</option>
                        {/each}
                      </select>
                    </div>{/if}
                  {#if settings && axis === 'region' && selected !== 'planet'}<span class="helper">
                      {$t('admin.geocoder_region_picked_help', { values: { region: optionLabel } })}
                    </span>{:else if settings && hint}<span class="helper">{$t(hint)}</span>{/if}
                  {#if settings}{@render lockNote?.(`customize.${axis}`)}{/if}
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
                  {@render example(preset)}
                </div>
              {/each}
            </div>
          {/if}
          <dl
            class={settings
              ? 'grid grid-cols-[repeat(auto-fit,minmax(min(160px,100%),1fr))] gap-2 rounded-xl bg-primary/5 px-4 py-3'
              : custom
                ? 'flex flex-wrap gap-x-3 gap-y-0.5 text-xs'
                : 'grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1'}
          >
            {#each [['downloadBytes', 'download'], ['diskBytes', 'admin.geocoder_on_disk'], ['updateBytes', 'admin.geocoder_free_for_updates']] as const as [key, label] (key)}
              {const sizing = $derived(loading || (key === 'updateBytes' && !!card?.updateBytesPending))}
              <div
                class={settings ? 'flex flex-col gap-0.5' : custom ? 'flex gap-1' : 'contents'}
                class:basis-full={custom && !settings && key === 'updateBytes'}
              >
                <dt class="text-neutral-600 dark:text-neutral-400">{$t(label)}</dt>
                <dd
                  class="grid font-medium tabular-nums {settings ? 'text-base' : 'justify-items-end text-end'}"
                  class:text-danger={settings && key === 'updateBytes' && !!shortfall}
                >
                  {#if custom && !settings}
                    {@render figure(figureText(card?.[key], sizing, figureFormats[key]), widest)}
                  {:else}
                    {const shown = $derived(paneFigure(row, key, card, sizing))}
                    {@render reserve(shown.widest)}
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
                    {@render reserve(
                      drive === 'ssd' ? [...widestTimes, checkingText] : [...widestTimes, widestRange, checkingText],
                    )}
                    <span class="col-start-1 row-start-1">
                      {card?.updateSeconds ? formatUpdateSeconds(card.updateSeconds[drive], $t) : pendingText(loading)}
                    </span>
                  </span>
                {/each}
              </dd>
            {/if}
          </dl>
          {#if custom}
            <!-- Two lines, so a message as long as a mirror's reason leaves the pane its height. -->
            <div class={settings ? 'grid' : 'grid min-h-9 text-xs/[18px]'}>
              {#if !settings || shortfall}
                <div
                  role={settings ? 'alert' : undefined}
                  class="col-start-1 row-start-1"
                  class:invisible={!shortfall || customUnavailable}
                  aria-hidden={!shortfall || customUnavailable}
                >
                  {#if settings}
                    <!-- The design's title is semibold, not the Alert's bold, over text in the page colour; a 16 px base makes the icon 24 px. -->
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
                  {:else}<span class="text-warning-900">
                      {$t('admin.geocoder_shortfall', { values: { bytes: shortfall ?? required(0) } })}
                    </span>{/if}
                </div>
              {/if}
              {#if !settings}
                <div
                  class="col-start-1 row-start-1 text-neutral-600 dark:text-neutral-400"
                  class:invisible={!loading && !card?.updateBytesPending}
                  aria-hidden={!loading && !card?.updateBytesPending}
                >
                  {$t('admin.geocoder_checking_sizes')}
                </div>
              {/if}
              {#if !settings || customUnavailable}
                <div
                  class="col-start-1 row-start-1"
                  class:invisible={!customUnavailable}
                  aria-hidden={!customUnavailable}
                >
                  {unpublished
                    ? $t('admin.geocoder_selection_unpublished')
                    : (card?.error ?? $t('admin.geocoder_preset_sizes_unknown'))}
                  <button
                    type="button"
                    disabled={disabled || locked}
                    class="text-primary underline"
                    onclick={onRetryCustom}
                  >
                    {$t('retry')}
                  </button>
                </div>
              {/if}
            </div>
            {#if settings && edited}<p class="text-sm text-neutral-600 dark:text-neutral-400">
                {servingName && servingName !== 'custom'
                  ? $t('admin.geocoder_after_save', { values: { dataset: $t(datasetNames[servingName]) } })
                  : $t('admin.geocoder_after_save_in_use')}
              </p>{/if}
          {:else if row === GeocoderPreset.Max || shortfall}
            {@render warning(
              [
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
              ],
              row === GeocoderPreset.Max ? widestMaxWarning : '',
            )}
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</div>

<style lang="postcss">
  @reference "../../../app.css";
  .field {
    @apply text-xs font-medium text-primary;
  }
  /* One column of names, each on one line, beside one of selects that take the width left. An 8px gap (the design has
     10px) and the design's normal letter spacing in the selects give a counted option such as "Landmarks (about 400K)"
     the room it needs. */
  .fields {
    @apply grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1.5;
  }
  .fields .field {
    @apply col-span-full grid grid-cols-subgrid items-center gap-y-0.5;
  }
  .fields .field > :first-child {
    @apply leading-[14px] whitespace-nowrap;
  }
  /* A pane too narrow for both columns puts every name above its select. */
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
  /* A fixed height, as a select takes its line height from the font rather than from the line-height. */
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
  /* A disabled option looks like Immich's other disabled inputs, the text over it too. */
  .field select:disabled {
    @apply cursor-not-allowed bg-gray-300 text-dark dark:bg-gray-900 dark:text-gray-200;
  }
  .option-label:has(select:disabled) > span {
    @apply bg-gray-300 text-dark dark:bg-gray-900 dark:text-gray-200;
  }
</style>
