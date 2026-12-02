<script lang="ts">
  import SettingInputField from '#lib/components/shared-components/settings/SettingInputField.svelte';
  import SettingSourceHint from '#lib/components/shared-components/settings/SettingSourceHint.svelte';
  import SettingSwitch from '#lib/components/shared-components/settings/SettingSwitch.svelte';
  import SystemConfigButtonRow from '#lib/components/shared-components/settings/SystemConfigButtonRow.svelte';
  import { SettingInputFieldType } from '#lib/constants.ts';
  import FormatMessage from '#lib/elements/FormatMessage.svelte';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import StorageTemplateVariablesModal from '#lib/modals/StorageTemplateVariablesModal.svelte';
  import { createPreloadedQuery, createQuery, executeMutation } from '#lib/queries/client.ts';
  import {
    createAdminConfigField,
    getAdminConfigQuery,
    getStorageTemplateOptionsQuery,
    getStorageTemplatePreviewQuery,
    updateAdminConfigMutation,
  } from '#lib/queries/config-admin.query.ts';
  import { Route } from '#lib/route.ts';
  import type { AdminConfigStorageTemplateDto } from '@immich/sdk';
  import { Code, Heading, IconButton, Link, Text, modalManager } from '@immich/ui';
  import { mdiInformationOutline } from '@mdi/js';
  import { keepPreviousData } from '@tanstack/svelte-query';
  import { cloneDeep, debounce } from 'lodash-es';
  import { onDestroy, untrack } from 'svelte';
  import { t } from 'svelte-i18n';
  import { fade, slide } from 'svelte/transition';

  type Props = {
    minified?: boolean;
    duration?: number;
    saveOnClose?: boolean;
    preselectDate?: boolean;
  };

  const { minified = false, duration = 500, saveOnClose = false, preselectDate = false }: Props = $props();

  const DATE_TEMPLATE = '{{y}}/{{MM}}/{{dd}}/{{filename}}';
  const PREVIEW_DEBOUNCE_MS = 300;

  const StorageTemplateOption = {
    None: 'none',
    Date: 'date',
    Custom: 'custom',
  } as const;

  type StorageTemplateOption = (typeof StorageTemplateOption)[keyof typeof StorageTemplateOption];

  const query = createPreloadedQuery(getAdminConfigQuery);
  const config = $derived(query.data);
  let configToEdit = $state(cloneDeep(config));

  const enabledField = createAdminConfigField(() => 'storageTemplate.enabled');
  const templateField = createAdminConfigField(() => 'storageTemplate.template');
  const optionsDisabled = $derived(enabledField.isLocked || templateField.isLocked);

  // TODO remove once we changed the default value on the server and got a migration for existing installations
  if (preselectDate && !untrack(() => optionsDisabled) && !configToEdit.storageTemplate.enabled) {
    configToEdit.storageTemplate.enabled = true;
    configToEdit.storageTemplate.template = DATE_TEMPLATE;
  }

  const optionsQuery = createQuery(() => getStorageTemplateOptionsQuery());
  const templateOptions = $derived(optionsQuery.data);
  const datePreviewQuery = createQuery(() => getStorageTemplatePreviewQuery(DATE_TEMPLATE));
  const selectedPreset = $derived(
    templateOptions?.presets.some(({ template }) => template === configToEdit.storageTemplate.template)
      ? configToEdit.storageTemplate.template
      : '',
  );
  let customTemplate = $state(config.storageTemplate.template);

  const handlePresetSelection = (event: Event & { currentTarget: HTMLSelectElement }) => {
    configToEdit.storageTemplate.template = event.currentTarget.value;
  };

  const getStorageTemplateOption = ({ enabled, template }: AdminConfigStorageTemplateDto) => {
    if (!enabled) {
      return StorageTemplateOption.None;
    }

    return template === DATE_TEMPLATE ? StorageTemplateOption.Date : StorageTemplateOption.Custom;
  };

  let selectedOption = $derived.by(() => {
    const { storageTemplate } = configToEdit;
    return untrack(() => getStorageTemplateOption(storageTemplate));
  });

  const handleOptionSelection = (option: StorageTemplateOption) => {
    if (selectedOption === StorageTemplateOption.Custom) {
      customTemplate = configToEdit.storageTemplate.template;
    }

    const templates: Record<StorageTemplateOption, string> = {
      [StorageTemplateOption.None]: configToEdit.storageTemplate.template,
      [StorageTemplateOption.Date]: DATE_TEMPLATE,
      [StorageTemplateOption.Custom]: customTemplate,
    };

    selectedOption = option;
    configToEdit.storageTemplate.enabled = option !== StorageTemplateOption.None;
    configToEdit.storageTemplate.template = templates[option];
  };

  const handleShowVariables = async () => {
    if (templateOptions) {
      await modalManager.show(StorageTemplateVariablesModal, { options: templateOptions });
    }
  };

  const templateToPreview = $derived(
    selectedOption === StorageTemplateOption.Custom ? configToEdit.storageTemplate.template : customTemplate,
  );
  let debouncedTemplate = $state(config.storageTemplate.template);
  const updateDebouncedTemplate = debounce((template: string) => {
    debouncedTemplate = template;
  }, PREVIEW_DEBOUNCE_MS);
  $effect(() => {
    updateDebouncedTemplate(templateToPreview);
  });

  const customPreviewQuery = createQuery(() => ({
    ...getStorageTemplatePreviewQuery(debouncedTemplate),
    placeholderData: keepPreviousData,
  }));
  const customPreview = $derived(customPreviewQuery.isError ? 'error' : (customPreviewQuery.data?.preview ?? ''));

  onDestroy(() => {
    updateDebouncedTemplate.cancel();
    if (saveOnClose) {
      void executeMutation(updateAdminConfigMutation, { storageTemplate: configToEdit.storageTemplate });
    }
  });
</script>

{#snippet templateOption(option: StorageTemplateOption, label: string, description: string, preview: string)}
  <div
    class="flex flex-col rounded-2xl border-2 p-4 transition-colors {selectedOption === option
      ? 'border-primary bg-primary/5'
      : 'border-primary/10 hover:border-primary/20'} {optionsDisabled ? 'opacity-50' : ''}"
  >
    <label class="flex items-center gap-3 {optionsDisabled ? 'cursor-not-allowed' : 'cursor-pointer'}">
      <input
        type="radio"
        name="storage-template-option"
        class="accent-primary focus-visible:ring"
        disabled={optionsDisabled}
        checked={selectedOption === option}
        onchange={() => handleOptionSelection(option)}
      />
      <div class="flex flex-col">
        <span class="font-medium">{label}</span>
        <Text size="small" color="muted">{description}</Text>
      </div>
    </label>

    {#if option === StorageTemplateOption.Custom && selectedOption === StorageTemplateOption.Custom}
      <div class="mt-4 flex flex-col gap-2" transition:slide={{ duration }}>
        <div class="flex flex-col">
          <label class="text-sm font-medium text-primary" for="preset-select">
            {$t('preset')}
          </label>
          <select
            class="mt-2 immich-form-input rounded-lg bg-slate-200 p-2 text-sm hover:cursor-pointer dark:bg-gray-600"
            disabled={templateField.isLocked}
            name="presets"
            id="preset-select"
            value={selectedPreset}
            onchange={handlePresetSelection}
          >
            {#each templateOptions?.presets ?? [] as preset (preset.template)}
              <option value={preset.template}>{preset.preview}</option>
            {/each}
          </select>
        </div>

        <SettingInputField
          label={$t('template')}
          required
          inputType={SettingInputFieldType.TEXT}
          key="storageTemplate.template"
          bind:value={configToEdit.storageTemplate.template}
          isEdited={configToEdit.storageTemplate.template !== config.storageTemplate.template}
        >
          {#snippet trailingSnippet()}
            <IconButton
              class="shrink-0"
              size="small"
              shape="round"
              variant="ghost"
              color="secondary"
              aria-label={$t('admin.storage_template_variables')}
              title={$t('admin.storage_template_variables')}
              icon={mdiInformationOutline}
              onclick={handleShowVariables}
            />
          {/snippet}
        </SettingInputField>

        <Text size="small">
          <FormatMessage
            key="admin.storage_template_path_length"
            values={{
              length: preview.length + authManager.user.id.length + 'UPLOAD_LOCATION'.length,
              limit: 260,
            }}
          >
            {#snippet children({ message })}
              <span class="font-semibold text-primary">{message}</span>
            {/snippet}
          </FormatMessage>
        </Text>

        <Text size="small">
          <FormatMessage
            key="admin.storage_template_user_label"
            values={{ label: authManager.user.storageLabel || authManager.user.id }}
          >
            {#snippet children({ message })}
              <code class="text-primary">{message}</code>
            {/snippet}
          </FormatMessage>
        </Text>
      </div>
    {/if}

    {#if preview}
      <Text size="small" class="mt-4">
        {$t('preview')}:
        <Code size="small">
          {`UPLOAD_LOCATION/library/${authManager.user.storageLabel || authManager.user.id}/${preview}.jpg`}
        </Code>
      </Text>
    {/if}
  </div>
{/snippet}

<section class="mt-2 dark:text-immich-dark-fg">
  {#if !minified}
    <div in:fade={{ duration }} class="mx-4 flex flex-col gap-4 py-4">
      <p class="text-sm dark:text-immich-dark-fg">
        <FormatMessage key="admin.storage_template_more_details">
          {#snippet children({ tag, message })}
            {#if tag === 'template-link'}
              <Link href="https://docs.immich.app/administration/storage-template">{message}</Link>
            {:else if tag === 'implications-link'}
              <Link href="https://docs.immich.app/administration/backup-and-restore#asset-types-and-storage-locations">
                {message}
              </Link>
            {/if}
          {/snippet}
        </FormatMessage>
      </p>
    </div>
  {/if}

  {#if templateOptions}
    <div id="directory-path-builder" class="flex flex-col gap-4 {minified ? '' : 'ms-4 mt-4'}">
      <div class="flex flex-col gap-2">
        {@render templateOption(
          StorageTemplateOption.None,
          $t('admin.storage_template_option_none'),
          $t('admin.storage_template_option_none_description'),
          '',
        )}
        {@render templateOption(
          StorageTemplateOption.Date,
          'YYYY/MM/DD',
          $t('admin.storage_template_option_date_description'),
          datePreviewQuery.data?.preview ?? '',
        )}
        {@render templateOption(
          StorageTemplateOption.Custom,
          $t('admin.storage_template_option_custom'),
          $t('admin.storage_template_option_custom_description'),
          customPreview,
        )}
        <SettingSourceHint field={enabledField.field} />
      </div>

      {#if !minified}
        <SettingSwitch
          title={$t('admin.storage_template_hash_verification_enabled')}
          subtitle={$t('admin.storage_template_hash_verification_enabled_description')}
          key="storageTemplate.hashVerificationEnabled"
          bind:checked={configToEdit.storageTemplate.hashVerificationEnabled}
          isEdited={configToEdit.storageTemplate.hashVerificationEnabled !==
            config.storageTemplate.hashVerificationEnabled}
        />

        {#if configToEdit.storageTemplate.enabled}
          <div id="migration-info" class="mt-2 text-sm">
            <Heading size="tiny" color="primary">
              {$t('notes')}
            </Heading>
            <section class="flex flex-col gap-2">
              <p>
                <FormatMessage
                  key="admin.storage_template_migration_info"
                  values={{ job: $t('admin.storage_template_migration_job') }}
                >
                  {#snippet children({ message })}
                    <a href={Route.queues()} class="text-primary">{message}</a>
                  {/snippet}
                </FormatMessage>
              </p>
            </section>
          </div>
        {/if}

        <SystemConfigButtonRow bind:configToEdit keys={['storageTemplate']} />
      {/if}
    </div>
  {/if}
</section>
