<script lang="ts">
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { createPreloadedQuery, executeMutation } from '#lib/queries/client.ts';
  import { getStorageQuery } from '#lib/queries/server-info.query.ts';
  import { getUserAdminQuery, updateUserAdminMutation } from '#lib/queries/user-admin.query.ts';
  import { Route } from '#lib/route.ts';
  import { ByteUnit, convertFromBytes, convertToBytes } from '#lib/utils/byte-units.ts';
  import { getServerErrorMessage } from '#lib/utils/handle-error.ts';
  import { Field, FormModal, HelperText, Input, Link, NumberInput, Switch, Text } from '@immich/ui';
  import { mdiAccountEditOutline } from '@mdi/js';
  import { createQuery } from '@tanstack/svelte-query';
  import { t } from 'svelte-i18n';
  import { goto } from '$app/navigation';
  import type { PageProps } from './$types';

  const { params }: PageProps = $props();

  const queries = {
    user: createPreloadedQuery(() => getUserAdminQuery(params.id)),
    storage: createQuery(getStorageQuery),
  };

  const user = $derived(queries.user.data);
  const serverInfo = $derived(queries.storage.data);
  let { isAdmin, name, email } = $derived(user);
  let storageLabel = $derived(user.storageLabel || '');
  let uploadRoot = $derived(user.uploadRoot || '');
  let excludeFromMl = $derived(user.excludeFromMl ?? false);
  const previousQuota = $derived(user.quotaSizeInBytes);

  let quotaSize = $derived(
    typeof user.quotaSizeInBytes === 'number' ? convertFromBytes(user.quotaSizeInBytes, ByteUnit.GiB) : undefined,
  );

  const quotaSizeBytes = $derived(typeof quotaSize === 'number' ? convertToBytes(quotaSize, ByteUnit.GiB) : null);

  let uploadRootError = $state('');

  let quotaSizeWarning = $derived(
    previousQuota !== quotaSizeBytes && !!quotaSizeBytes && serverInfo && quotaSizeBytes > serverInfo.diskSizeRaw,
  );

  const onClose = () => void goto(Route.viewUser(user));

  const onSubmit = async (event: Event) => {
    event.preventDefault();

    uploadRootError = '';
    const uploadRootChanged = uploadRoot !== (user.uploadRoot ?? '');

    await executeMutation(
      updateUserAdminMutation,
      [
        {
          id: user.id,
          userAdminUpdateDto: {
            email,
            name,
            storageLabel,
            ...(uploadRootChanged ? { uploadRoot: uploadRoot || null } : {}),
            excludeFromMl,
            quotaSizeInBytes: quotaSizeBytes,
            isAdmin,
          },
        },
      ],
      {
        onSuccess: onClose,
        onError: (error) => {
          uploadRootError = getServerErrorMessage(error) || $t('errors.something_went_wrong');
        },
      },
    );
  };
</script>

<FormModal title={$t('edit_user')} size="small" icon={mdiAccountEditOutline} {onClose} {onSubmit}>
  <Field label={$t('email')} required>
    <Input type="email" bind:value={email} />
  </Field>

  <Field label={$t('name')} required class="mt-4">
    <Input bind:value={name} />
  </Field>

  <Field label={$t('admin.quota_size_gib')} class="mt-4">
    <NumberInput bind:value={quotaSize} min="0" step="1" placeholder={$t('unlimited')} />
    {#if quotaSizeWarning}
      <Text size="small" color="danger">{$t('errors.quota_higher_than_disk_size')}</Text>
    {/if}
  </Field>

  <Field label={$t('storage_label')} class="mt-4">
    <Input bind:value={storageLabel} />
  </Field>

  <Text size="small" class="mt-2" color="muted">
    {$t('admin.note_apply_storage_label_previous_assets')}
    <Link href={Route.queues()}>
      {$t('admin.storage_template_migration_job')}
    </Link>
  </Text>

  <Field
    label={$t('admin.user_upload_root')}
    description={$t('admin.user_upload_root_description')}
    invalid={!!uploadRootError}
    class="mt-4"
  >
    <Input bind:value={uploadRoot} />
    {#if uploadRootError}
      <HelperText color="danger">{uploadRootError}</HelperText>
    {/if}
  </Field>

  {#if user.id !== authManager.user.id}
    <Field label={$t('admin.admin_user')}>
      <Switch bind:checked={isAdmin} class="mt-4" />
    </Field>
  {/if}

  <Field
    label={$t('admin.user_exclude_from_ml')}
    description={$t('admin.user_exclude_from_ml_description')}
    class="mt-4"
  >
    <Switch bind:checked={excludeFromMl} />
  </Field>
</FormModal>
