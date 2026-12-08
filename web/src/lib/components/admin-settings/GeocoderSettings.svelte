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
  import { nightlyUpperBound, type DatasetChoice } from '#lib/utils/geocoder-display.ts';
  import { getGeocoderOverrides } from '#lib/utils/geocoder.ts';
  import { GeocoderPreset, GeocoderUpdates, type AdminConfigGeocoderDto } from '@immich/sdk';
  import { Heading } from '@immich/ui';
  import { isEqual } from 'lodash-es';
  import { t } from 'svelte-i18n';

  type Props = {
    geocoder: AdminConfigGeocoderDto;
    saved: AdminConfigGeocoderDto;
    enabled: boolean;
    savedEnabled: boolean;
    disabled: boolean;
  };
  let { geocoder = $bindable(), saved, enabled, savedEnabled, disabled }: Props = $props();
  const statusQuery = createQuery(() => ({ ...getGeocoderStatusQuery(), enabled: savedEnabled && enabled }));
  const credits = $derived(statusQuery.data?.credits ?? []);
  const fields = createQuery(getAdminConfigFieldsQuery);
  const lockedField = $derived(
    fields.data?.find(
      ({ key, isEditable }) =>
        !isEditable &&
        (key === 'reverseGeocoding.geocoder.preset' ||
          key === 'reverseGeocoding.geocoder.updates' ||
          key.startsWith('reverseGeocoding.geocoder.customize.')),
    ),
  );
  const updates = $derived(geocoder.updates === GeocoderUpdates.Mirror);
  const catalogQuery = createQuery(() => ({ ...getGeocoderPresetsQuery({ updates: geocoder.updates }), enabled }));
  const catalog = $derived(catalogQuery.data);
  const offered = $derived(catalog?.presets.filter((card) => card.available && card.selection));
  const customStart = $derived(offered?.find((card) => card.preset === GeocoderPreset.Standard) ?? offered?.[0]);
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
  const savedChoice = $derived(Object.keys(savedOverrides).length > 0 ? 'custom' : saved.preset);

  let pendingCustom = $state.raw<AdminConfigGeocoderDto>();
  const choice = $derived(
    updates
      ? Object.keys(custom).length > 0 || pendingCustom === geocoder
        ? 'custom'
        : geocoder.preset
      : GeocoderPreset.Cities,
  );
  let planned = $state<typeof custom>({});
  const debounceMs = 250;
  $effect(() => {
    const overrides = custom;
    const timer = setTimeout(() => (planned = overrides), debounceMs);
    return () => clearTimeout(timer);
  });
  const preview = createQuery(() => ({
    ...getGeocoderPresetsQuery({ ...planned, updates: geocoder.updates }),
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
  const largest = $derived(catalog?.presets.find((card) => card.preset === GeocoderPreset.Max)?.nightlyBytes);
  const emptyCustomize = { region: null, mode: null, quality: null, poiTier: null, water: null, names: null };
  function startFrom(preset: GeocoderPreset) {
    const base = catalog?.presets.find((card) => card.preset === preset)?.selection;
    geocoder = { ...geocoder, preset, customize: { ...emptyCustomize, ...base } };
    pendingCustom = base ? undefined : geocoder;
  }
  $effect(() => {
    if (
      pendingCustom === geocoder &&
      catalog?.presets.some((card) => card.preset === geocoder.preset && card.selection)
    ) {
      startFrom(geocoder.preset);
    }
  });
  function pick(row: DatasetChoice) {
    if (row === 'custom') {
      startFrom(customStart?.preset ?? GeocoderPreset.Standard);
    } else {
      pendingCustom = undefined;
      geocoder = { ...geocoder, preset: row, customize: { ...emptyCustomize } };
    }
  }
</script>

<div class="flex flex-col gap-4">
  {#if enabled}
    <div>
      <Heading size="small" color="primary">{$t('admin.geocoder_upgrade_title')}</Heading>
      <p class="text-sm text-neutral-600 dark:text-neutral-400">{$t('admin.geocoder_settings_intro')}</p>
    </div>
    {#if savedEnabled}<GeocoderStatus updatesEnabled={saved.updates === GeocoderUpdates.Mirror} />{/if}
    <GeocoderDatasetPicker
      settings
      {disabled}
      edited={choice !== savedChoice ||
        (choice === 'custom' && (geocoder.preset !== saved.preset || !isEqual(selection, savedSelection)))}
      savedBase={saved.preset}
      {savedSelection}
      servingName={statusQuery.data?.serving?.preset ?? GeocoderPreset.Cities}
      customUnavailable={choice === 'custom' &&
        !checkingCustom &&
        (preview.isError || !customCard?.available || !!customCard.error)}
      onRetryCustom={() => void preview.refetch()}
      {choice}
      {catalog}
      checking={catalogQuery.isLoading}
      locked={!!lockedField}
      {updates}
      base={geocoder.preset}
      {selection}
      {customCard}
      customFreeBytes={Object.keys(custom).length > 0 ? preview.data?.freeBytes : undefined}
      {checkingCustom}
      onPick={pick}
      onBase={startFrom}
      onAxis={(axis, value) => {
        pendingCustom = undefined;
        geocoder.customize[axis] = value;
      }}
      onRetry={() => void catalogQuery.refetch()}
    />
    <SettingSourceHint field={lockedField} />
    <SettingSwitch
      title={$t('admin.geocoder_nightly')}
      checked={updates}
      disabled={!!lockedField || disabled}
      subtitle={typeof largest === 'number'
        ? $t('admin.geocoder_settings_nightly_sizes', { values: { largest: nightlyUpperBound(largest, $locale) } })
        : $t('admin.geocoder_settings_nightly')}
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
