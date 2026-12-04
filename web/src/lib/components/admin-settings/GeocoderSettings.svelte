<script lang="ts">
  import GeocoderCredits from '#lib/components/GeocoderCredits.svelte';
  import GeocoderStatus from '#lib/components/admin-settings/GeocoderStatus.svelte';
  import SettingAccordion from '#lib/components/shared-components/settings/SettingAccordion.svelte';
  import SettingInputField from '#lib/components/shared-components/settings/SettingInputField.svelte';
  import SettingSelect from '#lib/components/shared-components/settings/SettingSelect.svelte';
  import SettingSourceHint from '#lib/components/shared-components/settings/SettingSourceHint.svelte';
  import SettingSwitch from '#lib/components/shared-components/settings/SettingSwitch.svelte';
  import { SettingInputFieldType } from '#lib/constants.ts';
  import { createQuery } from '#lib/queries/client.ts';
  import { createAdminConfigField, type AdminConfigKey } from '#lib/queries/config-admin.query.ts';
  import { getGeocoderPresetsQuery, getGeocoderStatusQuery } from '#lib/queries/geocoder.query.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { getByteUnitString } from '#lib/utils/byte-units.ts';
  import {
    geocoderPresetText,
    getGeocoderOverrides,
    isGeocoderSelectionChanged,
    isGeocoderServingPreset,
  } from '#lib/utils/geocoder.ts';
  import {
    GeocoderUpdates,
    type AdminConfigGeocoderDto,
    type GeocoderAxesDto,
    type GeocoderPresetDto,
  } from '@immich/sdk';
  import { Alert, Badge, Checkbox, Heading, Label, Text } from '@immich/ui';
  import { t, type Translations } from 'svelte-i18n';

  type Props = {
    geocoder: AdminConfigGeocoderDto;
    saved: AdminConfigGeocoderDto;
    reverseGeocodingEnabled: boolean;
    regeocode?: boolean;
  };

  let { geocoder = $bindable(), saved, reverseGeocodingEnabled, regeocode = $bindable(false) }: Props = $props();

  type Axis = keyof AdminConfigGeocoderDto['customize'] & keyof GeocoderAxesDto;

  const axes: { axis: Axis; key: AdminConfigKey; title: Translations }[] = [
    { axis: 'region', key: 'reverseGeocoding.geocoder.customize.region', title: 'admin.geocoder_region' },
    { axis: 'mode', key: 'reverseGeocoding.geocoder.customize.mode', title: 'admin.geocoder_coverage' },
    { axis: 'quality', key: 'reverseGeocoding.geocoder.customize.quality', title: 'admin.geocoder_precision' },
    { axis: 'poiTier', key: 'reverseGeocoding.geocoder.customize.poiTier', title: 'admin.geocoder_points_of_interest' },
    { axis: 'water', key: 'reverseGeocoding.geocoder.customize.water', title: 'admin.geocoder_water' },
    { axis: 'names', key: 'reverseGeocoding.geocoder.customize.names', title: 'admin.geocoder_search_names' },
  ];

  const presetField = createAdminConfigField(() => 'reverseGeocoding.geocoder.preset');
  const statusQuery = createQuery(() => ({ ...getGeocoderStatusQuery(), enabled: saved.enabled }));
  const presetsQuery = createQuery(() => ({
    ...getGeocoderPresetsQuery(getGeocoderOverrides(geocoder)),
    enabled: geocoder.enabled,
  }));
  const catalog = $derived(presetsQuery.data);
  const selected = $derived(catalog?.presets.find(({ preset }) => preset === geocoder.preset));
  const selectionChanged = $derived(isGeocoderSelectionChanged(geocoder, saved));
  const needsUpdates = $derived(
    geocoder.updates === GeocoderUpdates.Off &&
      !!selected &&
      !selected.bundled &&
      !isGeocoderServingPreset(statusQuery.data?.serving ?? null, selected),
  );
  const credits = $derived(statusQuery.data?.credits ?? []);

  const formatBytes = (bytes: number) => getByteUnitString(bytes, $locale);

  const presetSizes = ({ bundled, downloadBytes, diskBytes, updateBytes }: GeocoderPresetDto) => {
    if (downloadBytes !== null && diskBytes !== null && updateBytes !== null) {
      return $t('admin.geocoder_preset_sizes', {
        values: {
          download: formatBytes(downloadBytes),
          disk: formatBytes(diskBytes),
          update: formatBytes(updateBytes),
        },
      });
    }
    if (diskBytes !== null) {
      return $t('admin.geocoder_preset_disk', { values: { disk: formatBytes(diskBytes) } });
    }
    return bundled ? '' : $t('admin.geocoder_preset_sizes_unknown');
  };

  const axisOptions = (axis: Axis) => {
    const current = geocoder.customize[axis];
    const values = catalog?.axes[axis] ?? [];
    const known = current === null || values.some(({ value }) => value === current);
    return [
      { value: '', text: $t('admin.geocoder_preset_default') },
      ...values.map(({ value, label }) => ({ value, text: label })),
      ...(known ? [] : [{ value: current, text: current }]),
    ];
  };

  const setAxis = (axis: Axis, value: string | number) => {
    geocoder.customize[axis] = value === '' ? null : String(value);
  };
</script>

<div class="flex flex-col gap-4">
  <SettingSwitch
    title={$t('admin.geocoder_enabled_setting')}
    subtitle={$t('admin.geocoder_enabled_setting_description')}
    key="reverseGeocoding.geocoder.enabled"
    bind:checked={geocoder.enabled}
    disabled={!reverseGeocodingEnabled}
    isEdited={geocoder.enabled !== saved.enabled}
  />

  {#if geocoder.enabled}
    {#if saved.enabled}
      <GeocoderStatus updatesEnabled={saved.updates === GeocoderUpdates.Mirror} />
    {/if}

    <fieldset class="flex flex-col gap-2">
      <legend class="mb-2">
        <Heading size="tiny" color="primary">{$t('admin.geocoder_preset_setting')}</Heading>
        <Text size="small">{$t('admin.geocoder_preset_setting_description')}</Text>
      </legend>
      {#if presetsQuery.isError}
        <Alert size="small" color="danger">{$t('errors.failed_to_load_geocoder_presets')}</Alert>
      {/if}
      {#each catalog?.presets ?? [] as card (card.preset)}
        {const text = geocoderPresetText[card.preset]}
        {const disabled = presetField.isLocked || (!!catalog?.catalogDate && !card.available)}
        <label
          class="flex items-start gap-3 rounded-2xl border-2 p-4 transition-colors {geocoder.preset === card.preset
            ? 'border-primary bg-primary/5'
            : 'border-primary/10 hover:border-primary/20'} {disabled
            ? 'cursor-not-allowed opacity-50'
            : 'cursor-pointer'}"
        >
          <input
            type="radio"
            name="geocoder-preset"
            class="mt-1 accent-primary focus-visible:ring"
            value={card.preset}
            checked={geocoder.preset === card.preset}
            {disabled}
            onchange={() => (geocoder.preset = card.preset)}
          />
          <div class="flex flex-col gap-1">
            <div class="flex items-center gap-2">
              <span class="font-medium">{$t(text.title)}</span>
              {#if card.bundled}
                <Badge size="tiny" color="success" shape="round">{$t('admin.geocoder_included')}</Badge>
              {/if}
            </div>
            <Text size="small" color="muted">{$t(text.description)}</Text>
            {#if card.error}
              <Text size="tiny" color="danger">{card.error}</Text>
            {:else if catalog?.catalogDate && !card.available}
              <Text size="tiny" color="muted">{$t('admin.geocoder_preset_unavailable')}</Text>
            {:else}
              <Text size="tiny" color="muted">{presetSizes(card)}</Text>
            {/if}
          </div>
        </label>
      {/each}
      <SettingSourceHint field={presetField.field} />
    </fieldset>

    {#if needsUpdates}
      <Alert size="small" color="warning">{$t('admin.geocoder_preset_needs_updates')}</Alert>
    {/if}

    {#if selectionChanged && reverseGeocodingEnabled}
      <div class="flex items-start gap-2">
        <Checkbox id="geocoder-regeocode" size="tiny" bind:checked={regeocode} />
        <div class="flex flex-col">
          <Label label={$t('admin.geocoder_regeocode')} for="geocoder-regeocode" size="small" />
          <Text size="tiny" color="muted">{$t('admin.geocoder_regeocode_description')}</Text>
        </div>
      </div>
    {/if}

    <SettingAccordion
      key="geocoder-customize"
      title={$t('admin.geocoder_customize')}
      subtitle={$t('admin.geocoder_customize_description')}
    >
      <div class="mt-4 flex flex-col">
        {#if geocoder.customize.region !== null}
          <Alert size="small" color="warning" class="mb-4">{$t('admin.geocoder_region_warning')}</Alert>
        {/if}
        {#each axes as { axis, key, title } (axis)}
          <SettingSelect
            label={$t(title)}
            name="geocoder-{axis}"
            {key}
            value={geocoder.customize[axis] ?? ''}
            options={axisOptions(axis)}
            isEdited={geocoder.customize[axis] !== saved.customize[axis]}
            onSelect={(value) => setAxis(axis, value)}
          />
        {/each}
      </div>
    </SettingAccordion>

    <SettingSelect
      label={$t('admin.geocoder_updates_setting')}
      desc={$t('admin.geocoder_updates_setting_description')}
      name="geocoder-updates"
      key="reverseGeocoding.geocoder.updates"
      value={geocoder.updates}
      options={[
        { value: GeocoderUpdates.Off, text: $t('admin.geocoder_updates_off') },
        { value: GeocoderUpdates.Mirror, text: $t('admin.geocoder_updates_mirror') },
      ]}
      isEdited={geocoder.updates !== saved.updates}
      onSelect={(value) => (geocoder.updates = value as GeocoderUpdates)}
    />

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
