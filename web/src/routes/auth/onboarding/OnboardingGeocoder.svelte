<script lang="ts">
  import GeocoderDatasetPicker from '#lib/components/admin-settings/GeocoderDatasetPicker.svelte';
  import SettingSwitch from '#lib/components/shared-components/settings/SettingSwitch.svelte';
  import { openStreetMapCopyrightUrl } from '#lib/constants.ts';
  import FormatMessage from '#lib/elements/FormatMessage.svelte';
  import { createMutation, createPreloadedQuery, createQuery, queryClient } from '#lib/queries/client.ts';
  import {
    getAdminConfigDefaultsQuery,
    getAdminConfigFieldsQuery,
    getAdminConfigQuery,
    updateAdminConfigMutation,
  } from '#lib/queries/config-admin.query.ts';
  import { createGeocodeRequestMutation, getGeocoderPresetsQuery } from '#lib/queries/geocoder.query.ts';
  import { getServerConfigQuery } from '#lib/queries/server-info.query.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { getByteUnitString } from '#lib/utils/byte-units.ts';
  import { nightlyUpperBound, type DatasetChoice } from '#lib/utils/geocoder-display.ts';
  import { getGeocoderMirror, getGeocoderOverrides, newRequestId } from '#lib/utils/geocoder.ts';
  import {
    GeocoderPreset,
    GeocoderUpdates,
    type AdminConfigGeocoderCustomizeDto,
    type GeocoderSelectionDto,
  } from '@immich/sdk';
  import { Checkbox } from '@immich/ui';
  import { isEqual } from 'lodash-es';
  import { t } from 'svelte-i18n';

  const server = createPreloadedQuery(getServerConfigQuery);
  const upgrade = $derived(server.data.isOnboarded);
  const defaults = createQuery(getAdminConfigDefaultsQuery);
  const requestRegeocode = createMutation(createGeocodeRequestMutation);
  let regeocode = $state(false);
  let requestId: string | undefined;
  const config = createPreloadedQuery(getAdminConfigQuery);
  const configFields = createPreloadedQuery(getAdminConfigFieldsQuery);
  const locked = $derived(
    configFields.data.some(
      ({ key, isEditable }) =>
        !isEditable &&
        (key === 'reverseGeocoding.geocoder.preset' ||
          key === 'reverseGeocoding.geocoder.updates' ||
          key.startsWith('reverseGeocoding.geocoder.customize.')),
    ),
  );
  const updateConfig = createMutation(updateAdminConfigMutation);
  const saved = $derived(config.data.reverseGeocoding.geocoder);
  const overrides = $derived(getGeocoderOverrides(saved));
  const wasCustom = $derived(Object.keys(overrides).length > 0);
  let picked = $state<DatasetChoice>();
  let editedUpdates = $state<boolean>();
  let startFrom = $state<GeocoderPreset>();
  let edits = $state<Partial<GeocoderSelectionDto>>();
  const updates = $derived(editedUpdates ?? saved.updates === GeocoderUpdates.Mirror);
  const updateMode = $derived(updates ? GeocoderUpdates.Mirror : GeocoderUpdates.Off);
  const choice = $derived(updates ? (picked ?? (wasCustom ? 'custom' : saved.preset)) : GeocoderPreset.Cities);
  const catalogQuery = createQuery(() =>
    getGeocoderPresetsQuery({ updates: updateMode, includeLegacyPhotoCount: upgrade || undefined }),
  );
  const catalog = $derived(catalogQuery.data);
  const offered = $derived(catalog?.presets.filter((card) => card.available && card.selection));
  const defaultBase = $derived(
    offered?.find((card) => card.preset === GeocoderPreset.Standard)?.preset ??
      offered?.[0]?.preset ??
      GeocoderPreset.Standard,
  );
  const base = $derived(startFrom ?? (wasCustom ? saved.preset : defaultBase));
  const baseCard = $derived(catalog?.presets.find((card) => card.preset === base));
  const custom = $derived(edits ?? (wasCustom ? overrides : {}));
  const selection = $derived({ ...baseCard?.selection, ...custom });
  const debounceMs = 250;
  let planned = $state<Partial<GeocoderSelectionDto>>({});
  $effect(() => {
    const next = custom;
    const timer = setTimeout(() => (planned = next), debounceMs);
    return () => clearTimeout(timer);
  });
  const hasOverrides = $derived(Object.keys(custom).length > 0);
  const preview = createQuery(() => ({
    ...getGeocoderPresetsQuery({ ...planned, updates: updateMode }),
    enabled: updates && choice === 'custom' && Object.keys(planned).length > 0,
    placeholderData: undefined,
  }));
  const checkingCustom = $derived(hasOverrides && (!isEqual(custom, planned) || preview.isLoading));
  const customCard = $derived(
    hasOverrides ? (checkingCustom ? undefined : preview.data?.presets.find((card) => card.preset === base)) : baseCard,
  );
  const nightly = (preset: GeocoderPreset) => catalog?.presets.find((card) => card.preset === preset)?.nightlyBytes;
  const cities = $derived(nightly(GeocoderPreset.Cities));
  const largest = $derived(nightly(GeocoderPreset.Max));
  const mirror = $derived(getGeocoderMirror(saved.mirrorUrl));
  const mirrorAddress = $derived.by(() => {
    if (!mirror.isLocal) return mirror.address;
    const path = new URL(saved.mirrorUrl).pathname;
    try {
      return decodeURIComponent(path);
    } catch {
      return path;
    }
  });
  const privacyKey = $derived(
    mirror.isLocal
      ? 'admin.geocoder_privacy_local'
      : saved.mirrorUrl === defaults.data?.reverseGeocoding.geocoder.mirrorUrl
        ? 'admin.geocoder_privacy_futo'
        : 'admin.geocoder_privacy',
  );
  const emptyCustomize: AdminConfigGeocoderCustomizeDto = {
    region: null,
    mode: null,
    poiTier: null,
    water: null,
    quality: null,
    names: null,
  };

  export const save = async () => {
    if (
      locked ||
      (picked === undefined && editedUpdates === undefined && edits === undefined && startFrom === undefined)
    ) {
      return;
    }
    const preset = choice === 'custom' ? base : choice;
    let customize = emptyCustomize;
    if (choice === 'custom' || preset !== GeocoderPreset.Cities) {
      const params = choice === 'custom' ? custom : {};
      const result = await queryClient.query(getGeocoderPresetsQuery({ ...params, updates: updateMode }));
      const card = result.presets.find((card) => card.preset === preset);
      if (!card?.available || !card.selection || card.error) {
        throw new Error(card?.error ?? $t('admin.geocoder_preset_unavailable'));
      }
      if (choice === 'custom') {
        customize = card.selection;
      }
    }
    const geocoder = { ...saved, updates: updateMode, preset, customize };
    if (!isEqual(geocoder, saved)) {
      await updateConfig.mutateAsync({ reverseGeocoding: { ...config.data.reverseGeocoding, geocoder } });
    }
  };
  export const submit = async () => {
    if (!upgrade || !regeocode || !catalog?.legacyPhotoCount) return;
    const { preset, customize } = config.data.reverseGeocoding.geocoder;
    requestId ??= newRequestId();
    await requestRegeocode.mutateAsync([{ geocodeRequestCreateDto: { requestId, preset, customize } }]);
    regeocode = false;
    requestId = undefined;
  };
</script>

<p class="text-sm/5">{$t(upgrade ? 'admin.geocoder_upgrade_intro' : 'admin.geocoder_new_intro')}</p>
<GeocoderDatasetPicker
  {choice}
  {catalog}
  {locked}
  {updates}
  {base}
  {selection}
  {customCard}
  {checkingCustom}
  checking={catalogQuery.isLoading}
  onPick={(value) => (picked = value)}
  onBase={(value) => {
    startFrom = value;
    edits = {};
  }}
  onAxis={(axis, value) => (edits = { ...custom, [axis]: value })}
  onRetry={() => void catalogQuery.refetch()}
>
  {#snippet belowList()}
    {#if upgrade && catalog?.legacyPhotoCount}
      <label class="flex items-start gap-2 rounded-xl bg-primary/5 px-3 py-2 text-[13px]/[18px]">
        <Checkbox size="tiny" bind:checked={regeocode} aria-label={$t('admin.geocoder_lookup_existing')} />
        <span>
          <strong class="block font-medium">{$t('admin.geocoder_lookup_existing')}</strong>
          {$t('admin.geocoder_lookup_legacy', { values: { n: catalog.legacyPhotoCount } })}
          <span class="block text-xs text-neutral-600 dark:text-neutral-400">{$t('admin.geocoder_lookup_later')}</span>
        </span>
      </label>
    {/if}
  {/snippet}
</GeocoderDatasetPicker>
<div class="grid gap-2 border-t border-primary/10 pt-2.5">
  <SettingSwitch
    title={$t('admin.geocoder_nightly')}
    checked={updates}
    disabled={locked}
    subtitle={typeof cities === 'number' && typeof largest === 'number'
      ? $t('admin.geocoder_nightly_sizes', {
          values: { cities: getByteUnitString(cities, $locale), largest: nightlyUpperBound(largest, $locale) },
        })
      : $t('admin.geocoder_nightly_hint')}
    onToggle={(value) => {
      editedUpdates = value;
      if (!value) picked = GeocoderPreset.Cities;
    }}
  />
  <p class="text-xs/[17px] text-neutral-600 dark:text-neutral-400">
    {#if updates}
      <FormatMessage key={privacyKey} values={{ host: mirrorAddress }}>
        {#snippet children({ message })}<bdi class="wrap-anywhere">{message}</bdi>{/snippet}
      </FormatMessage>
    {:else}
      {$t('admin.geocoder_nightly_off')}
    {/if}
    <FormatMessage key="admin.geocoder_attribution">
      {#snippet children({ message })}<a
          class="text-primary underline"
          href={openStreetMapCopyrightUrl}
          target="_blank"
          rel="noreferrer"
        >
          {message}
        </a>{/snippet}
    </FormatMessage>
  </p>
</div>
