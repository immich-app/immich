<script lang="ts">
  import { createMutation, createPreloadedQuery, createQuery } from '#lib/queries/client.ts';
  import {
    getAdminConfigDefaultsQuery,
    getAdminConfigFieldsQuery,
    getAdminConfigQuery,
    updateAdminConfigMutation,
  } from '#lib/queries/config-admin.query.ts';
  import type { AdminConfigDto } from '@immich/sdk';
  import { Button, toastManager } from '@immich/ui';
  import { cloneDeep, get, has, isEqual, pick, set } from 'lodash-es';
  import type { Snippet } from 'svelte';
  import { t } from 'svelte-i18n';
  import { fade } from 'svelte/transition';

  type Props = {
    keys: Array<keyof AdminConfigDto>;
    configToEdit: AdminConfigDto;
    onBeforeSave?: () => Promise<boolean>;
    children: Snippet;
  };

  let { keys, configToEdit = $bindable(), onBeforeSave, children }: Props = $props();

  const queries = {
    config: createPreloadedQuery(getAdminConfigQuery),
    defaults: createPreloadedQuery(getAdminConfigDefaultsQuery),
  };

  const fields = createQuery(getAdminConfigFieldsQuery);

  const config = $derived(queries.config.data);
  const editableDefaults = $derived.by(() => {
    const result = cloneDeep(pick(queries.defaults.data, keys));
    for (const { key, isEditable } of fields.data ?? []) {
      if (!isEditable && has(result, key)) {
        set(result, key, cloneDeep(get(config, key)));
      }
    }

    return result;
  });
  const save = createMutation(updateAdminConfigMutation);

  const hasChanged = $derived(!isEqual(pick(configToEdit, keys), pick(config, keys)));
  const showResetToDefault = $derived(!isEqual(pick(config, keys), editableDefaults));

  const handleReset = () => {
    configToEdit = cloneDeep(config);
    toastManager.info($t('admin.reset_settings_to_recent_saved'));
  };

  const handleResetToDefault = () => {
    configToEdit = { ...configToEdit, ...cloneDeep(editableDefaults) };
    toastManager.info($t('admin.reset_settings_to_default'));
  };

  const onsubmit = async (event: SubmitEvent) => {
    event.preventDefault();

    const shouldSave = await onBeforeSave?.();
    if (shouldSave ?? true) {
      save.mutate(pick(configToEdit, keys));
    }
  };
</script>

<div in:fade={{ duration: 500 }}>
  <form autocomplete="off" {onsubmit}>
    {@render children()}

    <div class="ms-4 mt-8 flex justify-between gap-2">
      <div class="left">
        {#if showResetToDefault}
          <Button variant="ghost" shape="round" size="small" onclick={handleResetToDefault}>
            {$t('reset_to_default')}
          </Button>
        {/if}
      </div>

      <div class="flex gap-1">
        <Button shape="round" size="small" color="secondary" onclick={handleReset}>{$t('reset')}</Button>
        <Button shape="round" type="submit" loading={save.isPending} disabled={!hasChanged} size="small">
          {$t('save')}
        </Button>
      </div>
    </div>
  </form>
</div>
