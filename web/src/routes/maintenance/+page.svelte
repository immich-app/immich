<script lang="ts">
  import AuthPageLayout from '#lib/components/layouts/AuthPageLayout.svelte';
  import FormatMessage from '#lib/elements/FormatMessage.svelte';
  import { createMutation, createQuery } from '#lib/queries/client.ts';
  import { getMaintenanceStatusQuery, setMaintenanceModeMutation } from '#lib/queries/maintenance.query.ts';
  import { ViewStatusModal, YuccaContext } from '@futo-org/backups-orchestrator-ui';
  import { MaintenanceAction } from '@immich/sdk';
  import { Button, Heading, Link, ProgressBar, Scrollable, Text } from '@immich/ui';
  import { t } from 'svelte-i18n';
  import type { PageData } from './$types';
  import MaintenanceRestoreFlow from './MaintenanceRestoreFlow.svelte';

  type Props = {
    data: PageData;
  };

  const { data }: Props = $props();

  const statusQuery = createQuery(getMaintenanceStatusQuery);
  const status = $derived(statusQuery.data);
  const setMaintenanceMode = createMutation(setMaintenanceModeMutation);
  let dismissedJobId = $state<string>();

  // strip token from URL after load
  const url = new URL(location.href);
  if (url.searchParams.get('token')) {
    url.searchParams.delete('token');
    history.replaceState({}, document.title, url);
  }

  const end = () => setMaintenanceMode.mutate([{ setMaintenanceModeDto: { action: MaintenanceAction.End } }]);

  const startRestore = () =>
    setMaintenanceMode.mutate([{ setMaintenanceModeDto: { action: MaintenanceAction.SelectDatabaseRestore } }]);

  const error = $derived(
    status?.error
      ?.split('\n')
      .filter((line) => !line.includes('drop cascades'))
      .join('\n'),
  );
</script>

{#snippet errorLog()}
  <Scrollable class="max-h-80">
    <pre class="text-left text-sm"><code>{error}</code></pre>
  </Scrollable>
  <Button onclick={end}>{$t('maintenance_end')}</Button>
{/snippet}

<YuccaContext>
  <AuthPageLayout
    withHeader={status?.action === MaintenanceAction.Start || status?.action === MaintenanceAction.End}
    withBackdrop={status?.action === MaintenanceAction.Start}
  >
    <div class="flex flex-col place-items-center gap-8 text-center">
      {#if status?.action === MaintenanceAction.RestoreDatabase}
        <Heading size="large" color="primary" tag="h1">{$t('maintenance_action_restore')}</Heading>
        {#if status.error}
          {@render errorLog()}
        {:else}
          <ProgressBar progress={status.progress || 0} stop={false} />
          {#if status.task === 'backup'}
            <Text>{$t('maintenance_task_backup')}</Text>
          {/if}
          {#if status.task === 'restore'}
            <Text>{$t('maintenance_task_restore')}</Text>
          {/if}
          {#if status.task === 'migrations'}
            <Text>{$t('maintenance_task_migrations')}</Text>
          {/if}
          {#if status.task === 'rollback'}
            <Text>{$t('maintenance_task_rollback')}</Text>
          {/if}
        {/if}
      {:else if status?.action === MaintenanceAction.Rollback && status.futoBackupsJobId && status.futoBackupsJobId !== dismissedJobId}
        <ViewStatusModal
          jobId={status.futoBackupsJobId}
          onClose={() => {
            if (status?.error) {
              dismissedJobId = status.futoBackupsJobId;
            }
          }}
        />
      {:else if status?.action === MaintenanceAction.Rollback && status.error}
        <Heading size="large" color="primary" tag="h1">{$t('maintenance_action_rollback')}</Heading>
        {@render errorLog()}
      {:else if status?.action === MaintenanceAction.SelectDatabaseRestore && data.auth}
        <MaintenanceRestoreFlow {end} expectedVersion={data.expectedVersion} />
      {:else}
        <Heading size="large" color="primary" tag="h1">{$t('maintenance_title')}</Heading>
        <p>
          <FormatMessage key="maintenance_description">
            {#snippet children({ tag, message })}
              {#if tag === 'link'}
                <Link href="https://docs.immich.app/administration/maintenance-mode">
                  {message}
                </Link>
              {/if}
            {/snippet}
          </FormatMessage>
        </p>
        {#if data.auth}
          <p>
            {$t('maintenance_logged_in_as', {
              values: {
                user: data.auth.username,
              },
            })}
          </p>
          <div class="flex gap-2">
            <Button color="secondary" onclick={startRestore}>{$t('maintenance_restore_from_backup')}</Button>
            <Button onclick={end}>{$t('maintenance_end')}</Button>
          </div>
        {/if}
      {/if}
    </div>
  </AuthPageLayout>
</YuccaContext>
