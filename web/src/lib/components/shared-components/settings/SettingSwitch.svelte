<script lang="ts">
  import SettingSourceHint from '#lib/components/shared-components/settings/SettingSourceHint.svelte';
  import { createAdminConfigField, type AdminConfigKey } from '#lib/queries/config-admin.query.ts';
  import { Field, Switch } from '@immich/ui';
  import type { Snippet } from 'svelte';
  import { t } from 'svelte-i18n';
  import { quintOut } from 'svelte/easing';
  import { fly } from 'svelte/transition';

  type Props = {
    title: string;
    subtitle?: string;
    subtitlePlaceholder?: string;
    checked?: boolean;
    disabled?: boolean;
    isEdited?: boolean;
    key?: AdminConfigKey;
    onToggle?: (isChecked: boolean) => void;
    children?: Snippet;
  };

  let {
    title,
    subtitle = '',
    subtitlePlaceholder,
    checked = $bindable(false),
    disabled = false,
    isEdited = false,
    key,
    onToggle = () => {},
    children,
  }: Props = $props();

  const id = $props.id();
  const switchId = `input-${id}`;
  const subtitleId = $derived(subtitle ? `${id}-subtitle` : undefined);

  const configField = createAdminConfigField(() => key);
  const isDisabled = $derived(disabled || configField.isLocked);
</script>

<div class="flex place-items-center justify-between">
  <div class="me-2">
    <div class="flex h-6.5 place-items-center gap-1">
      <label class="text-sm font-medium text-primary" for={switchId}>
        {title}
      </label>
      {#if isEdited}
        <div
          transition:fly={{ x: 10, duration: 200, easing: quintOut }}
          class="rounded-full bg-orange-100 px-2 text-[10px] text-orange-900"
        >
          {$t('unsaved_change')}
        </div>
      {/if}
    </div>

    {#if subtitle}
      <p id={subtitleId} class="text-sm dark:text-immich-dark-fg" class:grid={!!subtitlePlaceholder}>
        {#if subtitlePlaceholder}<span
            class="invisible col-start-1 row-start-1 hidden max-[759px]:block"
            aria-hidden="true"
          >
            {subtitlePlaceholder}
          </span>{/if}
        <span class="col-start-1 row-start-1">{subtitle}</span>
      </p>
    {/if}
    {@render children?.()}
  </div>

  <!-- The switch takes its disabled look from a field, as Immich's other disabled switches do. -->
  <Field disabled={isDisabled} class="w-auto">
    <Switch {id} bind:checked onCheckedChange={onToggle} aria-describedby={subtitleId} />
  </Field>
</div>
<SettingSourceHint field={configField.field} />
