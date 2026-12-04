<script lang="ts">
  import GeocoderCredits from '#lib/components/GeocoderCredits.svelte';
  import GeocoderPresetCards from '#lib/components/admin-settings/GeocoderPresetCards.svelte';
  import GeocoderStatus from '#lib/components/admin-settings/GeocoderStatus.svelte';
  import SettingAccordion from '#lib/components/shared-components/settings/SettingAccordion.svelte';
  import SettingInputField from '#lib/components/shared-components/settings/SettingInputField.svelte';
  import SettingSelect from '#lib/components/shared-components/settings/SettingSelect.svelte';
  import SettingSwitch from '#lib/components/shared-components/settings/SettingSwitch.svelte';
  import { SettingInputFieldType } from '#lib/constants.ts';
  import { createQuery } from '#lib/queries/client.ts';
  import type { AdminConfigKey } from '#lib/queries/config-admin.query.ts';
  import { getGeocoderPresetsQuery, getGeocoderStatusQuery } from '#lib/queries/geocoder.query.ts';
  import { getGeocoderOverrides, isGeocoderSelectionChanged } from '#lib/utils/geocoder.ts';
  import { GeocoderUpdates, type AdminConfigGeocoderDto, type GeocoderAxesDto } from '@immich/sdk';
  import { Alert, Checkbox, Heading, Label, Text } from '@immich/ui';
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

  const statusQuery = createQuery(() => ({ ...getGeocoderStatusQuery(), enabled: saved.enabled }));
  const presetsQuery = createQuery(() => ({
    ...getGeocoderPresetsQuery(getGeocoderOverrides(geocoder)),
    enabled: geocoder.enabled,
  }));
  const catalog = $derived(presetsQuery.data);
  const selectionChanged = $derived(isGeocoderSelectionChanged(geocoder, saved));
  const credits = $derived(statusQuery.data?.credits ?? []);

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

    <GeocoderPresetCards
      bind:preset={geocoder.preset}
      {catalog}
      isError={presetsQuery.isError}
      updates={geocoder.updates}
      serving={statusQuery.data?.serving ?? null}
    />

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
