<script lang="ts">
  import GeocoderSettings from '#lib/components/admin-settings/GeocoderSettings.svelte';
  import SettingAccordion from '#lib/components/shared-components/settings/SettingAccordion.svelte';
  import SettingInputField from '#lib/components/shared-components/settings/SettingInputField.svelte';
  import SettingSwitch from '#lib/components/shared-components/settings/SettingSwitch.svelte';
  import SystemConfigButtonRow from '#lib/components/shared-components/settings/SystemConfigButtonRow.svelte';
  import { SettingInputFieldType } from '#lib/constants.ts';
  import FormatMessage from '#lib/elements/FormatMessage.svelte';
  import { createPreloadedQuery, executeMutation } from '#lib/queries/client.ts';
  import { getAdminConfigQuery } from '#lib/queries/config-admin.query.ts';
  import { createGeocodeRequestMutation } from '#lib/queries/geocoder.query.ts';
  import { isGeocoderSelectionChanged, newRequestId } from '#lib/utils/geocoder.ts';
  import type { AdminConfigDto } from '@immich/sdk';
  import { Link } from '@immich/ui';
  import { cloneDeep } from 'lodash-es';
  import { t } from 'svelte-i18n';
  import { fade } from 'svelte/transition';

  const query = createPreloadedQuery(getAdminConfigQuery);
  const config = $derived(query.data);

  let configToEdit = $state(cloneDeep(config));
  let regeocode = $state(false);
  let regeocodeOnSave = false;

  const handleBeforeSave = () => {
    const { enabled, geocoder } = configToEdit.reverseGeocoding;
    regeocodeOnSave = regeocode && enabled && isGeocoderSelectionChanged(geocoder, config.reverseGeocoding.geocoder);
    return Promise.resolve(true);
  };

  const handleSave = async ({ reverseGeocoding }: AdminConfigDto) => {
    regeocode = false;
    if (!regeocodeOnSave) {
      return;
    }

    regeocodeOnSave = false;
    const { preset, customize } = reverseGeocoding.geocoder;
    await executeMutation(createGeocodeRequestMutation, [
      { geocodeRequestCreateDto: { requestId: newRequestId(), preset, customize } },
    ]);
  };
</script>

<div class="mt-2">
  <div in:fade={{ duration: 500 }}>
    <form autocomplete="off" onsubmit={(event) => event.preventDefault()}>
      <div class="flex flex-col gap-4">
        <SettingAccordion key="map" title={$t('admin.map_settings')} subtitle={$t('admin.map_settings_description')}>
          <div class="ms-4 mt-4 flex flex-col gap-4">
            <SettingSwitch
              title={$t('admin.map_enable_description')}
              subtitle={$t('admin.map_implications')}
              key="map.enabled"
              bind:checked={configToEdit.map.enabled}
            />

            <hr />

            <SettingInputField
              inputType={SettingInputFieldType.TEXT}
              label={$t('admin.map_light_style')}
              description={$t('admin.map_style_description')}
              key="map.lightStyle"
              bind:value={configToEdit.map.lightStyle}
              disabled={!configToEdit.map.enabled}
              isEdited={configToEdit.map.lightStyle !== config.map.lightStyle}
            />
            <SettingInputField
              inputType={SettingInputFieldType.TEXT}
              label={$t('admin.map_dark_style')}
              description={$t('admin.map_style_description')}
              key="map.darkStyle"
              bind:value={configToEdit.map.darkStyle}
              disabled={!configToEdit.map.enabled}
              isEdited={configToEdit.map.darkStyle !== config.map.darkStyle}
            />
          </div>
        </SettingAccordion>

        <SettingAccordion key="reverse-geocoding" title={$t('admin.map_reverse_geocoding_settings')}>
          {#snippet subtitleSnippet()}
            <p class="text-sm dark:text-immich-dark-fg">
              <FormatMessage key="admin.map_manage_reverse_geocoding_settings">
                {#snippet children({ message })}
                  <Link href="https://docs.immich.app/features/reverse-geocoding">{message}</Link>
                {/snippet}
              </FormatMessage>
            </p>
          {/snippet}
          <div class="ms-4 mt-4 flex flex-col gap-4">
            <SettingSwitch
              title={$t('admin.map_reverse_geocoding_enable_description')}
              key="reverseGeocoding.enabled"
              bind:checked={configToEdit.reverseGeocoding.enabled}
            />

            <hr />

            <GeocoderSettings
              bind:geocoder={configToEdit.reverseGeocoding.geocoder}
              saved={config.reverseGeocoding.geocoder}
              enabled={configToEdit.reverseGeocoding.enabled}
              savedEnabled={config.reverseGeocoding.enabled}
              bind:regeocode
            />
          </div>
        </SettingAccordion>

        <SystemConfigButtonRow
          bind:configToEdit
          keys={['map', 'reverseGeocoding']}
          onBeforeSave={handleBeforeSave}
          onSave={handleSave}
        />
      </div>
    </form>
  </div>
</div>
