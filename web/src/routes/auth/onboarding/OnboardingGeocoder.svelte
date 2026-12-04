<script lang="ts">
  import GeocoderPresetCards from '#lib/components/admin-settings/GeocoderPresetCards.svelte';
  import { createMutation, createPreloadedQuery, createQuery } from '#lib/queries/client.ts';
  import { getAdminConfigQuery, updateAdminConfigMutation } from '#lib/queries/config-admin.query.ts';
  import {
    createGeocodeRequestMutation,
    getGeocoderPresetsQuery,
    getGeocoderStatusQuery,
  } from '#lib/queries/geocoder.query.ts';
  import { getGeocoderMirror, getGeocoderOverrides, newRequestId } from '#lib/utils/geocoder.ts';
  import { GeocoderUpdates, type GeocoderPreset } from '@immich/sdk';
  import { Checkbox, Label, Text } from '@immich/ui';
  import { t } from 'svelte-i18n';

  const config = createPreloadedQuery(getAdminConfigQuery);
  const saved = $derived(config.data.reverseGeocoding.geocoder);
  const presetsQuery = createQuery(() => getGeocoderPresetsQuery(getGeocoderOverrides(saved)));
  const statusQuery = createQuery(() => getGeocoderStatusQuery());
  const updateConfig = createMutation(updateAdminConfigMutation);
  const requestRegeocode = createMutation(createGeocodeRequestMutation);

  let picked = $state<GeocoderPreset>();
  const preset = $derived(picked ?? saved.preset);
  let regeocode = $state(false);
  const mirror = $derived(getGeocoderMirror(saved.mirrorUrl));

  export const save = async () => {
    const { reverseGeocoding } = config.data;
    if (picked === undefined || picked === reverseGeocoding.geocoder.preset) {
      return;
    }

    await updateConfig.mutateAsync({
      reverseGeocoding: { ...reverseGeocoding, geocoder: { ...reverseGeocoding.geocoder, preset: picked } },
    });
  };

  export const submit = async () => {
    if (!regeocode) {
      return;
    }

    const { customize } = config.data.reverseGeocoding.geocoder;
    await requestRegeocode.mutateAsync([{ geocodeRequestCreateDto: { requestId: newRequestId(), preset, customize } }]);
    regeocode = false;
  };
</script>

<div class="flex flex-col gap-4">
  <p>{$t('admin.geocoder_onboarding_description')}</p>
  <Text size="small" color="muted">
    {#if saved.updates !== GeocoderUpdates.Mirror && mirror.isLocal}
      {$t('admin.geocoder_onboarding_updates_off_local', { values: { path: mirror.address } })}
    {:else if saved.updates !== GeocoderUpdates.Mirror}
      {$t('admin.geocoder_onboarding_updates_off', { values: { host: mirror.address } })}
    {:else if mirror.isLocal}
      {$t('admin.geocoder_onboarding_mirror_local', { values: { path: mirror.address } })}
    {:else}
      {$t('admin.geocoder_onboarding_mirror', { values: { host: mirror.address } })}
    {/if}
  </Text>

  <GeocoderPresetCards
    bind:preset={() => preset, (value) => (picked = value)}
    catalog={presetsQuery.data}
    isError={presetsQuery.isError}
    updates={saved.updates}
    serving={statusQuery.data?.serving ?? null}
  />

  <div class="flex items-start gap-2">
    <Checkbox id="geocoder-regeocode" size="tiny" bind:checked={regeocode} />
    <div class="flex flex-col">
      <Label label={$t('admin.geocoder_regeocode')} for="geocoder-regeocode" size="small" />
      <Text size="tiny" color="muted">{$t('admin.geocoder_regeocode_description')}</Text>
    </div>
  </div>
</div>
