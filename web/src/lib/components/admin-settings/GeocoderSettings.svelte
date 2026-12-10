<script lang="ts">
  import GeocoderCredits from '#lib/components/GeocoderCredits.svelte';
  import GeocoderDatasetPicker from '#lib/components/admin-settings/GeocoderDatasetPicker.svelte';
  import GeocoderPrivacy from '#lib/components/admin-settings/GeocoderPrivacy.svelte';
  import GeocoderStatus from '#lib/components/admin-settings/GeocoderStatus.svelte';
  import SettingAccordion from '#lib/components/shared-components/settings/SettingAccordion.svelte';
  import SettingInputField from '#lib/components/shared-components/settings/SettingInputField.svelte';
  import SettingSourceHint from '#lib/components/shared-components/settings/SettingSourceHint.svelte';
  import SettingSwitch from '#lib/components/shared-components/settings/SettingSwitch.svelte';
  import { SettingInputFieldType } from '#lib/constants.ts';
  import { createQuery } from '#lib/queries/client.ts';
  import { getAdminConfigFieldsQuery } from '#lib/queries/config-admin.query.ts';
  import { getGeocoderPresetsQuery, getGeocoderStatusQuery } from '#lib/queries/geocoder.query.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import {
    nightlyUpperBound,
    offeredSelection,
    widestFigure,
    type DatasetChoice,
  } from '#lib/utils/geocoder-display.ts';
  import { getGeocoderOverrides, isCustomDataset } from '#lib/utils/geocoder.ts';
  import { GeocoderPreset, GeocoderUpdates, type AdminConfigGeocoderDto, type GeocoderSelectionDto } from '@immich/sdk';
  import { Heading } from '@immich/ui';
  import { isEqual } from 'lodash-es';
  import { t } from 'svelte-i18n';

  type Props = {
    geocoder: AdminConfigGeocoderDto;
    saved: AdminConfigGeocoderDto;
    enabled: boolean;
    savedEnabled: boolean;
    disabled: boolean;
    saveDisabled?: boolean;
  };
  let {
    geocoder = $bindable(),
    saved,
    enabled,
    savedEnabled,
    disabled,
    saveDisabled = $bindable(false),
  }: Props = $props();
  const statusQuery = createQuery(() => ({ ...getGeocoderStatusQuery(), enabled: savedEnabled && enabled }));
  const credits = $derived(statusQuery.data?.credits ?? []);
  const fields = createQuery(getAdminConfigFieldsQuery);
  const lockedFields = $derived(
    fields.data?.filter(
      ({ key, isEditable }) =>
        !isEditable && key.startsWith('reverseGeocoding.geocoder.') && !key.endsWith('.mirrorUrl'),
    ) ?? [],
  );
  const locked = (key: string) => lockedFields.some((field) => field.key === 'reverseGeocoding.geocoder.' + key);
  const axisLocked = (axis: keyof AdminConfigGeocoderDto['customize']) => locked('customize.' + axis);
  const updates = $derived(geocoder.updates === GeocoderUpdates.Mirror);
  const catalogQuery = createQuery(() => ({ ...getGeocoderPresetsQuery({ updates: geocoder.updates }), enabled }));
  const catalog = $derived(catalogQuery.data);
  const offered = $derived(catalog?.presets.filter((card) => card.available && card.selection));
  const customStart = $derived(
    locked('preset')
      ? offered?.find((card) => card.preset === geocoder.preset)
      : (offered?.find((card) => card.preset === GeocoderPreset.Standard) ?? offered?.[0]),
  );
  const custom = $derived(getGeocoderOverrides(geocoder));
  const selection = $derived({
    ...catalog?.presets.find((card) => card.preset === geocoder.preset)?.selection,
    ...custom,
  });
  const savedOverrides = $derived(getGeocoderOverrides(saved));
  const savedSelection = $derived({
    ...catalog?.presets.find((card) => card.preset === saved.preset)?.selection,
    ...savedOverrides,
  });
  const emptyCustomize = { region: null, mode: null, quality: null, poiTier: null, water: null, names: null };
  const axes = Object.keys(emptyCustomize) as (keyof typeof emptyCustomize)[];
  const cardFor = (preset: GeocoderPreset) => catalog?.presets.find((card) => card.preset === preset);
  const datasetChoice = (dataset: AdminConfigGeocoderDto) => {
    if (dataset.updates === GeocoderUpdates.Off) return GeocoderPreset.Cities;
    return isCustomDataset(dataset, catalog, axisLocked) ? 'custom' : dataset.preset;
  };
  const savedChoice = $derived(datasetChoice(saved));
  const choice = $derived(datasetChoice(geocoder));
  const customReady = $derived(!!catalog?.catalogDate && !!offered?.some((card) => card.preset === geocoder.preset));
  let planned = $state<typeof custom>({});
  const debounceMs = 250;
  $effect(() => {
    const overrides = custom;
    const timer = setTimeout(() => (planned = overrides), debounceMs);
    return () => clearTimeout(timer);
  });
  const preview = createQuery(() => ({
    ...getGeocoderPresetsQuery({ ...planned, updates: geocoder.updates, includeNightly: false }),
    enabled: enabled && updates && choice === 'custom' && Object.keys(planned).length > 0,
    placeholderData: undefined,
  }));
  const checkingCustom = $derived(!isEqual(custom, planned) || preview.isLoading);
  const customCard = $derived.by(() => {
    if (choice !== 'custom') return;
    if (checkingCustom) return;
    const estimates = Object.keys(custom).length > 0 ? preview.data : catalog;
    return estimates?.presets.find((card) => card.preset === geocoder.preset);
  });
  const customUnavailable = $derived(
    choice === 'custom' && !checkingCustom && (preview.isError || !customCard?.available || !!customCard.error),
  );
  $effect(() => {
    saveDisabled =
      enabled &&
      choice === 'custom' &&
      (!customReady || customUnavailable) &&
      (geocoder.preset !== saved.preset || !isEqual(custom, savedOverrides));
  });
  const largest = $derived(catalog?.presets.find((card) => card.preset === GeocoderPreset.Max)?.nightlyBytes);
  const keepLocked = (values: AdminConfigGeocoderDto['customize']) => {
    const customize = { ...values };
    for (const axis of axes) {
      if (axisLocked(axis)) customize[axis] = saved.customize[axis];
    }
    return customize;
  };
  /** A selection Settings builds: the fields the environment locks as set, the rest as the catalog rules allow with them. */
  const withinRules = (values: Partial<GeocoderSelectionDto>) => {
    const selection = { ...values };
    for (const axis of axes) {
      const value = saved.customize[axis];
      if (axisLocked(axis) && value !== null) selection[axis] = value;
    }
    return offeredSelection(selection, catalog, { locked: axisLocked });
  };
  const canPick = (row: DatasetChoice) => {
    if (row === 'custom') return !!catalog?.catalogDate && !!customStart && axes.some((axis) => !axisLocked(axis));
    return !locked('preset') || saved.preset === row;
  };
  const canUseSeed = $derived(
    canPick(GeocoderPreset.Cities) &&
      (axes.every((axis) => !axisLocked(axis) || saved.customize[axis] === null) ||
        cardFor(GeocoderPreset.Cities)?.custom === false),
  );
  function startFrom(preset: GeocoderPreset) {
    const base = offered?.find((card) => card.preset === preset)?.selection;
    if (base) geocoder = { ...geocoder, preset, customize: { ...emptyCustomize, ...withinRules(base) } };
  }
  function pick(row: DatasetChoice) {
    if (row === 'custom') {
      if (customStart) startFrom(customStart.preset);
    } else {
      geocoder = { ...geocoder, preset: row, customize: keepLocked(emptyCustomize) };
    }
  }
  // A saved selection that a field the environment locks takes outside the catalog rules opens on the nearest one they
  // allow, ready to save.
  $effect(() => {
    if (choice !== 'custom' || !catalog?.catalogDate) {
      return;
    }
    const allowed = withinRules(selection);
    for (const axis of axes) {
      const value = allowed[axis];
      if (value !== undefined && value !== selection[axis]) {
        geocoder.customize[axis] = value;
      }
    }
  });
</script>

<div class="flex flex-col gap-4">
  {#if enabled}
    <div>
      <Heading size="small" color="primary">{$t('admin.geocoder_upgrade_title')}</Heading>
      <p class="text-sm text-neutral-600 dark:text-neutral-400">{$t('admin.geocoder_settings_intro')}</p>
    </div>
    {#if savedEnabled}<GeocoderStatus
        desiredChoice={savedChoice}
        updatesEnabled={saved.updates === GeocoderUpdates.Mirror}
      />{/if}
    <GeocoderDatasetPicker
      settings
      {disabled}
      edited={choice !== savedChoice ||
        (choice === 'custom' && (geocoder.preset !== saved.preset || !isEqual(selection, savedSelection)))}
      savedBase={saved.preset}
      {savedSelection}
      servingName={statusQuery.data?.serving?.custom ? 'custom' : (statusQuery.data?.serving?.preset ?? undefined)}
      {customUnavailable}
      onRetryCustom={() => void preview.refetch()}
      {choice}
      {catalog}
      checking={catalogQuery.isLoading}
      locked={false}
      {canPick}
      {axisLocked}
      baseLocked={locked('preset')}
      citiesBytes={statusQuery.data?.serving?.preset === GeocoderPreset.Cities &&
      (statusQuery.data.serving.source === 'bundled' ||
        isEqual(
          statusQuery.data.serving.selection,
          catalog?.presets.find((card) => card.preset === GeocoderPreset.Cities)?.selection,
        ))
        ? statusQuery.data.serving.bytes
        : undefined}
      {updates}
      base={geocoder.preset}
      {selection}
      {customCard}
      customFreeBytes={Object.keys(custom).length > 0 ? preview.data?.freeBytes : undefined}
      {checkingCustom}
      onPick={pick}
      onBase={startFrom}
      onAxis={(axis, value) => {
        geocoder.customize[axis] = value;
      }}
      onRetry={() => void catalogQuery.refetch()}
    >
      {#snippet lockNote(key)}
        <SettingSourceHint field={lockedFields.find((field) => field.key === 'reverseGeocoding.geocoder.' + key)} />
      {/snippet}
    </GeocoderDatasetPicker>
    <SettingSwitch
      key="reverseGeocoding.geocoder.updates"
      title={$t('admin.geocoder_nightly')}
      checked={updates}
      disabled={disabled || (updates && !canUseSeed)}
      subtitle={typeof largest === 'number'
        ? $t('admin.geocoder_settings_nightly_sizes', { values: { largest: nightlyUpperBound(largest, $locale) } })
        : $t('admin.geocoder_settings_nightly')}
      subtitlePlaceholder={$t('admin.geocoder_settings_nightly_sizes', { values: { largest: widestFigure($locale) } })}
      onToggle={(value) => {
        geocoder.updates = value ? GeocoderUpdates.Mirror : GeocoderUpdates.Off;
        if (!value) pick(GeocoderPreset.Cities);
      }}
    />
    <GeocoderPrivacy settings mirrorUrl={geocoder.mirrorUrl} {updates} />
    <SettingAccordion key="geocoder-advanced" title={$t('advanced')}>
      <div class="mt-4">
        <SettingInputField
          inputType={SettingInputFieldType.TEXT}
          label={$t('admin.geocoder_mirror_url_setting')}
          description={$t('admin.geocoder_mirror_url_setting_description')}
          key="reverseGeocoding.geocoder.mirrorUrl"
          bind:value={geocoder.mirrorUrl}
          required
          isEdited={geocoder.mirrorUrl !== saved.mirrorUrl}
        />
      </div>
    </SettingAccordion>

    {#if credits.length > 0}
      <div class="flex flex-col gap-1">
        <Heading size="tiny" color="primary">{$t('place_data')}</Heading>
        <GeocoderCredits {credits} label={$t('place_data')} showNotices />
      </div>
    {/if}
  {/if}
</div>
