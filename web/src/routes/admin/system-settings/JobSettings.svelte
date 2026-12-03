<script lang="ts">
  import SettingInputField from '#lib/components/shared-components/settings/SettingInputField.svelte';
  import SystemConfigButtonRow from '#lib/components/shared-components/settings/SystemConfigButtonRow.svelte';
  import { SettingInputFieldType } from '#lib/constants.ts';
  import { createPreloadedQuery } from '#lib/queries/client.ts';
  import { getAdminConfigQuery } from '#lib/queries/config-admin.query.ts';
  import { QueueName, type AdminConfigJobDto } from '@immich/sdk';
  import { cloneDeep } from 'lodash-es';
  import { t } from 'svelte-i18n';
  import { fade } from 'svelte/transition';

  const query = createPreloadedQuery(getAdminConfigQuery);
  const config = $derived(query.data);

  let configToEdit = $state(cloneDeep(config));

  const queueNames = [
    QueueName.ThumbnailGeneration,
    QueueName.MetadataExtraction,
    QueueName.Geocoding,
    QueueName.Library,
    QueueName.Sidecar,
    QueueName.SmartSearch,
    QueueName.FaceDetection,
    QueueName.FacialRecognition,
    QueueName.VideoConversion,
    QueueName.StorageTemplateMigration,
    QueueName.Migration,
    QueueName.Ocr,
  ];

  function isSystemConfigJobDto(jobName: string): jobName is keyof AdminConfigJobDto {
    return Object.hasOwn(configToEdit.job, jobName);
  }

  const queueTitles: Record<QueueName, string> = $derived({
    [QueueName.ThumbnailGeneration]: $t('admin.thumbnail_generation_job'),
    [QueueName.Geocoding]: $t('admin.geocoding_job'),
    [QueueName.MetadataExtraction]: $t('admin.metadata_extraction_job'),
    [QueueName.Sidecar]: $t('admin.sidecar_job'),
    [QueueName.SmartSearch]: $t('admin.machine_learning_smart_search'),
    [QueueName.DuplicateDetection]: $t('admin.machine_learning_duplicate_detection'),
    [QueueName.FaceDetection]: $t('admin.face_detection'),
    [QueueName.FacialRecognition]: $t('admin.machine_learning_facial_recognition'),
    [QueueName.VideoConversion]: $t('admin.video_conversion_job'),
    [QueueName.StorageTemplateMigration]: $t('admin.storage_template_migration'),
    [QueueName.Migration]: $t('admin.migration_job'),
    [QueueName.BackgroundTask]: $t('admin.background_task_job'),
    [QueueName.Search]: $t('search'),
    [QueueName.Library]: $t('external_libraries'),
    [QueueName.Notifications]: $t('notifications'),
    [QueueName.GeocoderDataset]: $t('admin.map_reverse_geocoding'),
    [QueueName.BackupDatabase]: $t('admin.backup_database'),
    [QueueName.Ocr]: $t('admin.machine_learning_ocr'),
    [QueueName.Workflow]: $t('workflows'),
    [QueueName.Editor]: $t('editor'),
    [QueueName.IntegrityCheck]: $t('integrity_checks'),
  });
</script>

<div>
  <div in:fade={{ duration: 500 }}>
    <form autocomplete="off" onsubmit={(event) => event.preventDefault()}>
      {#each queueNames as queueName (queueName)}
        <div class="ms-4 mt-4 flex flex-col gap-4">
          {#if isSystemConfigJobDto(queueName)}
            <SettingInputField
              inputType={SettingInputFieldType.NUMBER}
              label={$t('admin.job_concurrency', { values: { job: queueTitles[queueName] } })}
              description=""
              key="job.{queueName}.concurrency"
              bind:value={configToEdit.job[queueName].concurrency}
              required={true}
              isEdited={configToEdit.job[queueName].concurrency !== config.job[queueName].concurrency}
            />
          {:else}
            <SettingInputField
              inputType={SettingInputFieldType.NUMBER}
              label={$t('admin.job_concurrency', { values: { job: queueTitles[queueName] } })}
              description=""
              value={1}
              disabled={true}
              title={$t('admin.job_not_concurrency_safe')}
            />
          {/if}
        </div>
      {/each}

      <div class="ms-4">
        <SystemConfigButtonRow bind:configToEdit keys={['job']} />
      </div>
    </form>
  </div>
</div>
