<script lang="ts">
  import GeocoderDatasetPicker from '#lib/components/admin-settings/GeocoderDatasetPicker.svelte';
  import GeocoderPrivacy from '#lib/components/admin-settings/GeocoderPrivacy.svelte';
  import SettingSwitch from '#lib/components/shared-components/settings/SettingSwitch.svelte';
  import ReservedText from '#lib/elements/ReservedText.svelte';
  import {
    createMutation,
    createPreloadedQuery,
    createQuery,
    queryClient,
    withoutErrorToast,
  } from '#lib/queries/client.ts';
  import {
    getAdminConfigFieldsQuery,
    getAdminConfigQuery,
    updateAdminConfigMutation,
  } from '#lib/queries/config-admin.query.ts';
  import {
    createGeocodeRequestMutation,
    getGeocoderLegacyCountQuery,
    getGeocoderPresetsQuery,
  } from '#lib/queries/geocoder.query.ts';
  import { getServerConfigQuery } from '#lib/queries/server-info.query.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { formatAbout, nightlyUpperBound, widestFigure, type DatasetChoice } from '#lib/utils/geocoder-display.ts';
  import { getGeocoderOverrides, isCustomDataset, newRequestId } from '#lib/utils/geocoder.ts';
  import {
    GeocoderPreset,
    GeocoderUpdates,
    type AdminConfigGeocoderCustomizeDto,
    type GeocodeRequestCreateDto,
    type GeocoderSelectionDto,
  } from '@immich/sdk';
  import { Checkbox } from '@immich/ui';
  import { isEqual } from 'lodash-es';
  import { t } from 'svelte-i18n';

  let { disabled = false }: { disabled?: boolean } = $props();
  const server = createPreloadedQuery(getServerConfigQuery);
  const upgrade = $derived(server.data.isOnboarded);
  // The step reports a failed save or request beside its buttons.
  const requestRegeocode = createMutation(() => withoutErrorToast(createGeocodeRequestMutation()));
  let regeocode = $state(false);
  let pendingRequest: GeocodeRequestCreateDto | undefined;
  const count = createQuery(() => ({ ...getGeocoderLegacyCountQuery(), enabled: upgrade }));
  const widestPhotoCount = 999_999;
  export const canSubmit = () => !upgrade || count.isSuccess;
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
  const updateConfig = createMutation(() => withoutErrorToast(updateAdminConfigMutation()));
  const saved = $derived(config.data.reverseGeocoding.geocoder);
  const overrides = $derived(getGeocoderOverrides(saved));
  const axisLocked = (axis: string) =>
    configFields.data.some(
      ({ key, isEditable }) => !isEditable && key === 'reverseGeocoding.geocoder.customize.' + axis,
    );
  let picked = $state<DatasetChoice>();
  let editedUpdates = $state<boolean>();
  let startFrom = $state<GeocoderPreset>();
  let edits = $state<Partial<GeocoderSelectionDto>>();
  const updates = $derived(editedUpdates ?? saved.updates === GeocoderUpdates.Mirror);
  const updateMode = $derived(updates ? GeocoderUpdates.Mirror : GeocoderUpdates.Off);
  const catalogQuery = createQuery(() => getGeocoderPresetsQuery({ updates: updateMode }));
  const catalog = $derived(catalogQuery.data);
  const unreachable = $derived(updates && !catalogQuery.isLoading && !catalog?.catalogDate);
  /** What the step tells the admin beside its buttons, where it leaves the card its height. */
  export const notice = () => (locked ? lockedNotice : unreachableNotice);
  const wasCustom = $derived(isCustomDataset(saved, catalog, axisLocked));
  const choice = $derived(updates ? (picked ?? (wasCustom ? 'custom' : saved.preset)) : GeocoderPreset.Cities);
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
    ...getGeocoderPresetsQuery({ ...planned, updates: updateMode, includeNightly: false }),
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
      const query = getGeocoderPresetsQuery({ ...params, updates: mode, includeNightly: false });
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
    if (!upgrade || !regeocode || !count.data?.count) return;
    const { preset, customize } = config.data.reverseGeocoding.geocoder;
    if (pendingRequest?.preset !== preset || !isEqual(pendingRequest.customize, customize)) {
      pendingRequest = { requestId: newRequestId(), preset, customize: { ...customize } };
    }
    await requestRegeocode.mutateAsync([{ geocodeRequestCreateDto: pendingRequest }]);
    regeocode = false;
    pendingRequest = undefined;
  };
</script>

{#snippet tryAgain()}
  <button type="button" class="text-primary underline" onclick={() => void catalogQuery.refetch()}>
    {$t('try_again')}
  </button>
{/snippet}

{#snippet lockedNotice()}
  <p class="rounded-xl bg-primary/5 px-3 py-1 text-[13px]/4">
    <span>{$t('admin.geocoder_choice_locked')}</span>
    <!-- Nothing in a locked step chooses another dataset, so the mirror's state and a retry are all that follow. -->
    <span class:invisible={!unreachable} aria-hidden={!unreachable} role="status">
      <strong>{$t('admin.geocoder_unreachable')}</strong>
      {@render tryAgain()}
    </span>
  </p>
{/snippet}

{#snippet unreachableNotice()}
  <div
    class="rounded-xl bg-warning-50 px-3 py-1 text-[13px]/4"
    class:invisible={!unreachable}
    aria-hidden={!unreachable}
    role="status"
  >
    <strong>{$t('admin.geocoder_unreachable')}</strong>
    {$t('admin.geocoder_unreachable_hint')}
    {@render tryAgain()}
  </div>
{/snippet}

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
    {#if upgrade}
      <div class="grid" aria-live="polite">
        <label
          aria-hidden={!count.data?.count}
          inert={!count.data?.count}
          class:invisible={!count.data?.count}
          class="col-start-1 row-start-1 flex items-start gap-2 rounded-xl bg-primary/5 px-3 py-1.5 text-[13px]/[18px]"
        >
          <Checkbox {disabled} size="tiny" bind:checked={regeocode} aria-label={$t('admin.geocoder_lookup_existing')} />
          <span>
            <strong class="block font-medium">{$t('admin.geocoder_lookup_existing')}</strong>
            <span class="grid">
              <span class="col-start-1 row-start-1">
                {$t('admin.geocoder_lookup_legacy', { values: { n: count.data?.count ?? 0 } })}
              </span>
              <ReservedText text={$t('admin.geocoder_lookup_legacy', { values: { n: widestPhotoCount } })} />
            </span>
            <span class="block text-xs text-neutral-600 dark:text-neutral-400">
              {$t('admin.geocoder_lookup_later')}
            </span>
          </span>
        </label>
        {#if !count.isSuccess}
          <div class="col-start-1 row-start-1 self-center text-sm">
            {count.isError ? $t('admin.geocoder_legacy_count_failed') : $t('admin.geocoder_legacy_count_loading')}
            {#if count.isError}<button
                type="button"
                class="text-primary underline"
                onclick={() => void count.refetch()}
              >
                {$t('retry')}
              </button>{/if}
          </div>
        {/if}
      </div>
    {/if}
  {/snippet}
</GeocoderDatasetPicker>
<div class="grid gap-2 border-t border-primary/10 pt-2.5">
  <SettingSwitch
    title={$t('admin.geocoder_nightly')}
    checked={updates}
    disabled={locked || disabled}
    subtitlePlaceholder={$t('admin.geocoder_nightly_sizes', {
      values: { cities: widestFigure($locale), largest: widestFigure($locale) },
    })}
    subtitle={typeof cities === 'number' && typeof largest === 'number'
      ? $t('admin.geocoder_nightly_sizes', {
          values: { cities: formatAbout({ bytes: cities }, $locale), largest: nightlyUpperBound(largest, $locale) },
        })
      : $t('admin.geocoder_nightly_hint')}
    onToggle={(value) => {
      editedUpdates = value;
      if (!value) picked = GeocoderPreset.Cities;
    }}
  />
  <GeocoderPrivacy mirrorUrl={saved.mirrorUrl} {updates} />
</div>
