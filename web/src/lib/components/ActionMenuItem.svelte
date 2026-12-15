<script lang="ts">
  import MenuOption from '#lib/components/shared-components/context-menu/MenuOption.svelte';
  import { getLinkProps, isEnabled } from '#lib/utils.ts';
  import { type ActionItem } from '@immich/ui';

  type Props = {
    action: ActionItem;
    disabled?: boolean;
  };

  const { action, disabled = false }: Props = $props();
  const { title, icon } = $derived(action);
</script>

{#if icon && isEnabled(action)}
  <MenuOption
    {icon}
    text={title}
    {disabled}
    {...getLinkProps(action)}
    onClick={(event: Event) => action.onAction?.({ event, action })}
  />
{/if}
