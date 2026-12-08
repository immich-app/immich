<script lang="ts">
  import GeocoderDatasetPicker from '#lib/components/admin-settings/GeocoderDatasetPicker.svelte';
  import GeocoderPrivacy from '#lib/components/admin-settings/GeocoderPrivacy.svelte';
  import SettingSwitch from '#lib/components/shared-components/settings/SettingSwitch.svelte';
  import { createMutation, createPreloadedQuery, createQuery, queryClient } from '#lib/queries/client.ts';
  import {
    getAdminConfigFieldsQuery,
    getAdminConfigQuery,
    updateAdminConfigMutation,
  } from '#lib/queries/config-admin.query.ts';
  import { createGeocodeRequestMutation, getGeocoderPresetsQuery } from '#lib/queries/geocoder.query.ts';
  import { getServerConfigQuery } from '#lib/queries/server-info.query.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { getByteUnitString } from '#lib/utils/byte-units.ts';
  import { nightlyUpperBound, type DatasetChoice } from '#lib/utils/geocoder-display.ts';
  import { getGeocoderOverrides, newRequestId } from '#lib/utils/geocoder.ts';
  import {
    GeocoderPreset,
    GeocoderUpdates,
    type AdminConfigGeocoderCustomizeDto,
    type GeocoderSelectionDto,
  } from '@immich/sdk';
  import { Checkbox } from '@immich/ui';
  import { isEqual } from 'lodash-es';
  import { t } from 'svelte-i18n';

  let { disabled = false }: { disabled?: boolean } = $props();
  const server = createPreloadedQuery(getServerConfigQuery);
  const upgrade = $derived(server.data.isOnboarded);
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
    const isCustom = choice === 'custom';
    const preset = isCustom ? base : choice;
    const mode = updateMode;
    const params = isCustom ? { ...custom } : {};
    const previous = { ...saved };
    const reverseGeocoding = { ...config.data.reverseGeocoding };
    let customize = emptyCustomize;
    if (isCustom || preset !== GeocoderPreset.Cities) {
      const query = getGeocoderPresetsQuery({ ...params, updates: mode });
      const cached = queryClient.getQueryData(query.queryKey);
      const cachedCard = cached?.presets.find((card) => card.preset === preset);
      const result =
        cached && (!cached.catalogDate || !cachedCard?.available || !cachedCard.selection || cachedCard.error)
          ? await queryClient.fetchQuery({ ...query, staleTime: 0 })
          : await queryClient.query(query);
      const card = result.presets.find((card) => card.preset === preset);
      if ((!result.catalogDate && isCustom) || !card?.available || !card.selection || card.error) {
        throw new Error(card?.error ?? $t('admin.geocoder_preset_unavailable'));
      }
      if (isCustom) {
        customize = card.selection;
      }
    }
    const geocoder = { ...previous, updates: mode, preset, customize };
    if (!isEqual(geocoder, previous)) {
      await updateConfig.mutateAsync({ reverseGeocoding: { ...reverseGeocoding, geocoder } });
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
  {disabled}
  customUnavailable={hasOverrides &&
    !checkingCustom &&
    (preview.isError || !preview.data?.catalogDate || !customCard?.available || !!customCard.error)}
  onRetryCustom={() => void preview.refetch()}
  {updates}
  {base}
  {selection}
  {customCard}
  customFreeBytes={hasOverrides ? preview.data?.freeBytes : undefined}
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
        <Checkbox {disabled} size="tiny" bind:checked={regeocode} aria-label={$t('admin.geocoder_lookup_existing')} />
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
    disabled={locked || disabled}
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
  <GeocoderPrivacy mirrorUrl={saved.mirrorUrl} {updates} />
</div>
