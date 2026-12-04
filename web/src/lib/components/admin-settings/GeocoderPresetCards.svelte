<script lang="ts">
  import SettingSourceHint from '#lib/components/shared-components/settings/SettingSourceHint.svelte';
  import { createAdminConfigField } from '#lib/queries/config-admin.query.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { getByteUnitString } from '#lib/utils/byte-units.ts';
  import { geocoderPresetText, isGeocoderServingPreset } from '#lib/utils/geocoder.ts';
  import {
    GeocoderUpdates,
    type GeocoderPreset,
    type GeocoderPresetDto,
    type GeocoderPresetsResponseDto,
    type GeocoderStatusResponseDto,
  } from '@immich/sdk';
  import { Alert, Badge, Heading, Text } from '@immich/ui';
  import { t } from 'svelte-i18n';

  type Props = {
    preset: GeocoderPreset;
    catalog: GeocoderPresetsResponseDto | undefined;
    isError: boolean;
    updates: GeocoderUpdates;
    serving: GeocoderStatusResponseDto['serving'];
  };

  let { preset = $bindable(), catalog, isError, updates, serving }: Props = $props();

  const presetField = createAdminConfigField(() => 'reverseGeocoding.geocoder.preset');
  const selected = $derived(catalog?.presets.find((card) => card.preset === preset));
  const needsUpdates = $derived(
    updates === GeocoderUpdates.Off && !!selected && !selected.bundled && !isGeocoderServingPreset(serving, selected),
  );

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
</script>

<fieldset class="flex flex-col gap-2">
  <legend class="mb-2">
    <Heading size="tiny" color="primary">{$t('admin.geocoder_preset_setting')}</Heading>
    <Text size="small">{$t('admin.geocoder_preset_setting_description')}</Text>
  </legend>
  {#if isError}
    <Alert size="small" color="danger">{$t('errors.failed_to_load_geocoder_presets')}</Alert>
  {/if}
  {#each catalog?.presets ?? [] as card (card.preset)}
    {const text = geocoderPresetText[card.preset]}
    {const disabled = presetField.isLocked || (!!catalog?.catalogDate && !card.available)}
    <label
      class="flex items-start gap-3 rounded-2xl border-2 p-4 transition-colors {preset === card.preset
        ? 'border-primary bg-primary/5'
        : 'border-primary/10 hover:border-primary/20'} {disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}"
    >
      <input
        type="radio"
        name="geocoder-preset"
        class="mt-1 accent-primary focus-visible:ring"
        value={card.preset}
        checked={preset === card.preset}
        {disabled}
        onchange={() => (preset = card.preset)}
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
