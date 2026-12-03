<script lang="ts">
  import SettingAccordion from '#lib/components/shared-components/settings/SettingAccordion.svelte';
  import SettingInputField from '#lib/components/shared-components/settings/SettingInputField.svelte';
  import SettingSelect from '#lib/components/shared-components/settings/SettingSelect.svelte';
  import SettingSwitch from '#lib/components/shared-components/settings/SettingSwitch.svelte';
  import SystemConfigButtonRow from '#lib/components/shared-components/settings/SystemConfigButtonRow.svelte';
  import { SettingInputFieldType } from '#lib/constants.ts';
  import { createPreloadedQuery } from '#lib/queries/client.ts';
  import { getAdminConfigQuery } from '#lib/queries/config-admin.query.ts';
  import { Colorspace, ImageEffort, ImageFormat } from '@immich/sdk';
  import { cloneDeep } from 'lodash-es';
  import { t } from 'svelte-i18n';
  import { fade } from 'svelte/transition';

  const query = createPreloadedQuery(getAdminConfigQuery);
  const config = $derived(query.data);

  let configToEdit = $state(cloneDeep(config));

  const effortOptions = $derived([
    { value: ImageEffort.Low, text: $t('admin.image_effort_low') },
    { value: ImageEffort.Medium, text: $t('admin.image_effort_medium') },
    { value: ImageEffort.High, text: $t('admin.image_effort_high') },
    { value: ImageEffort.Max, text: $t('admin.image_effort_max') },
  ]);
</script>

<div>
  <div in:fade={{ duration: 500 }}>
    <form autocomplete="off" onsubmit={(event) => event.preventDefault()}>
      <div class="ms-4 mt-4">
        <SettingAccordion
          key="thumbnail-settings"
          title={$t('admin.image_thumbnail_title')}
          subtitle={$t('admin.image_thumbnail_description')}
        >
          <SettingSelect
            label={$t('admin.image_format')}
            desc={$t('admin.image_format_description')}
            key="image.thumbnail.format"
            bind:value={configToEdit.image.thumbnail.format}
            options={[
              { value: ImageFormat.Jpeg, text: 'JPEG' },
              { value: ImageFormat.Jxl, text: 'JPEG XL' },
              { value: ImageFormat.Webp, text: 'WebP' },
            ]}
            name="format"
            isEdited={configToEdit.image.thumbnail.format !== config.image.thumbnail.format}
            onSelect={(value) => {
              if (value !== ImageFormat.Jpeg) {
                configToEdit.image.thumbnail.progressive = false;
              }
            }}
          />

          <SettingSelect
            label={$t('admin.image_resolution')}
            desc={$t('admin.image_resolution_description')}
            number
            key="image.thumbnail.size"
            bind:value={configToEdit.image.thumbnail.size}
            options={[
              { value: 1080, text: '1080p' },
              { value: 720, text: '720p' },
              { value: 480, text: '480p' },
              { value: 360, text: '360p' },
              { value: 250, text: '250p' },
              { value: 200, text: '200p' },
            ]}
            name="resolution"
            isEdited={configToEdit.image.thumbnail.size !== config.image.thumbnail.size}
          />

          <SettingInputField
            inputType={SettingInputFieldType.NUMBER}
            label={$t('admin.image_quality')}
            description={$t('admin.image_thumbnail_quality_description')}
            key="image.thumbnail.quality"
            bind:value={configToEdit.image.thumbnail.quality}
            isEdited={configToEdit.image.thumbnail.quality !== config.image.thumbnail.quality}
          />

          <SettingSelect
            label={$t('admin.image_effort')}
            desc={$t('admin.image_effort_description')}
            key="image.thumbnail.effort"
            bind:value={configToEdit.image.thumbnail.effort}
            options={effortOptions}
            name="effort"
            isEdited={configToEdit.image.thumbnail.effort !== config.image.thumbnail.effort}
            disabled={configToEdit.image.thumbnail.format === ImageFormat.Jpeg}
          />

          <SettingSwitch
            title={$t('admin.image_progressive')}
            subtitle={$t('admin.image_progressive_description')}
            key="image.thumbnail.progressive"
            checked={configToEdit.image.thumbnail.progressive}
            onToggle={(isChecked) => (configToEdit.image.thumbnail.progressive = isChecked)}
            isEdited={configToEdit.image.thumbnail.progressive !== config.image.thumbnail.progressive}
            disabled={configToEdit.image.thumbnail.format !== ImageFormat.Jpeg}
          />
        </SettingAccordion>

        <SettingAccordion
          key="preview-settings"
          title={$t('admin.image_preview_title')}
          subtitle={$t('admin.image_preview_description')}
        >
          <SettingSelect
            label={$t('admin.image_format')}
            desc={$t('admin.image_format_description')}
            key="image.preview.format"
            bind:value={configToEdit.image.preview.format}
            options={[
              { value: ImageFormat.Jpeg, text: 'JPEG' },
              { value: ImageFormat.Jxl, text: 'JPEG XL' },
              { value: ImageFormat.Webp, text: 'WebP' },
            ]}
            name="format"
            isEdited={configToEdit.image.preview.format !== config.image.preview.format}
            onSelect={(value) => {
              if (value !== ImageFormat.Jpeg) {
                configToEdit.image.preview.progressive = false;
              }
            }}
          />

          <SettingSelect
            label={$t('admin.image_resolution')}
            desc={$t('admin.image_resolution_description')}
            number
            key="image.preview.size"
            bind:value={configToEdit.image.preview.size}
            options={[
              { value: 2160, text: '4K' },
              { value: 1440, text: '1440p' },
              { value: 1080, text: '1080p' },
              { value: 720, text: '720p' },
            ]}
            name="resolution"
            isEdited={configToEdit.image.preview.size !== config.image.preview.size}
          />

          <SettingInputField
            inputType={SettingInputFieldType.NUMBER}
            label={$t('admin.image_quality')}
            description={$t('admin.image_preview_quality_description')}
            key="image.preview.quality"
            bind:value={configToEdit.image.preview.quality}
            isEdited={configToEdit.image.preview.quality !== config.image.preview.quality}
          />

          <SettingSelect
            label={$t('admin.image_effort')}
            desc={$t('admin.image_effort_description')}
            key="image.preview.effort"
            bind:value={configToEdit.image.preview.effort}
            options={effortOptions}
            name="effort"
            isEdited={configToEdit.image.preview.effort !== config.image.preview.effort}
            disabled={configToEdit.image.preview.format === ImageFormat.Jpeg}
          />

          <SettingSwitch
            title={$t('admin.image_progressive')}
            subtitle={$t('admin.image_progressive_description')}
            key="image.preview.progressive"
            checked={configToEdit.image.preview.progressive}
            onToggle={(isChecked) => (configToEdit.image.preview.progressive = isChecked)}
            isEdited={configToEdit.image.preview.progressive !== config.image.preview.progressive}
            disabled={configToEdit.image.preview.format !== ImageFormat.Jpeg}
          />
        </SettingAccordion>

        <SettingAccordion
          key="fullsize-settings"
          title={$t('admin.image_fullsize_title')}
          subtitle={$t('admin.image_fullsize_description')}
        >
          <SettingSwitch
            title={$t('admin.image_fullsize_enabled')}
            subtitle={$t('admin.image_fullsize_enabled_description')}
            key="image.fullsize.enabled"
            checked={configToEdit.image.fullsize.enabled}
            onToggle={(isChecked) => (configToEdit.image.fullsize.enabled = isChecked)}
            isEdited={configToEdit.image.fullsize.enabled !== config.image.fullsize.enabled}
          />

          <hr class="my-4" />

          <SettingSelect
            label={$t('admin.image_format')}
            desc={$t('admin.image_format_description')}
            key="image.fullsize.format"
            bind:value={configToEdit.image.fullsize.format}
            options={[
              { value: ImageFormat.Jpeg, text: 'JPEG' },
              { value: ImageFormat.Jxl, text: 'JPEG XL' },
              { value: ImageFormat.Webp, text: 'WebP' },
            ]}
            name="format"
            isEdited={configToEdit.image.fullsize.format !== config.image.fullsize.format}
            disabled={!configToEdit.image.fullsize.enabled}
            onSelect={(value) => {
              if (value !== ImageFormat.Jpeg) {
                configToEdit.image.fullsize.progressive = false;
              }
            }}
          />

          <SettingInputField
            inputType={SettingInputFieldType.NUMBER}
            label={$t('admin.image_quality')}
            description={$t('admin.image_fullsize_quality_description')}
            key="image.fullsize.quality"
            bind:value={configToEdit.image.fullsize.quality}
            isEdited={configToEdit.image.fullsize.quality !== config.image.fullsize.quality}
            disabled={!configToEdit.image.fullsize.enabled}
          />

          <SettingSelect
            label={$t('admin.image_effort')}
            desc={$t('admin.image_effort_description')}
            key="image.fullsize.effort"
            bind:value={configToEdit.image.fullsize.effort}
            options={effortOptions}
            name="effort"
            isEdited={configToEdit.image.fullsize.effort !== config.image.fullsize.effort}
            disabled={!configToEdit.image.fullsize.enabled || configToEdit.image.fullsize.format === ImageFormat.Jpeg}
          />

          <SettingSwitch
            title={$t('admin.image_progressive')}
            subtitle={$t('admin.image_progressive_description')}
            key="image.fullsize.progressive"
            checked={configToEdit.image.fullsize.progressive}
            onToggle={(isChecked) => (configToEdit.image.fullsize.progressive = isChecked)}
            isEdited={configToEdit.image.fullsize.progressive !== config.image.fullsize.progressive}
            disabled={!configToEdit.image.fullsize.enabled || configToEdit.image.fullsize.format !== ImageFormat.Jpeg}
          />
        </SettingAccordion>

        <div class="mt-4">
          <SettingSwitch
            title={$t('admin.image_prefer_wide_gamut')}
            subtitle={$t('admin.image_prefer_wide_gamut_setting_description')}
            key="image.colorspace"
            checked={configToEdit.image.colorspace === Colorspace.P3}
            onToggle={(isChecked) => (configToEdit.image.colorspace = isChecked ? Colorspace.P3 : Colorspace.Srgb)}
            isEdited={configToEdit.image.colorspace !== config.image.colorspace}
          />
        </div>

        <div class="mt-4">
          <SettingSwitch
            title={$t('admin.image_prefer_embedded_preview')}
            subtitle={$t('admin.image_prefer_embedded_preview_setting_description')}
            key="image.extractEmbedded"
            checked={configToEdit.image.extractEmbedded}
            onToggle={() => (configToEdit.image.extractEmbedded = !configToEdit.image.extractEmbedded)}
            isEdited={configToEdit.image.extractEmbedded !== config.image.extractEmbedded}
          />
        </div>
      </div>

      <div class="ms-4 mt-4">
        <SystemConfigButtonRow bind:configToEdit keys={['image']} />
      </div>
    </form>
  </div>
</div>
