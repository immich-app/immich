<script lang="ts">
  import MenuOption from '#lib/components/shared-components/context-menu/MenuOption.svelte';
  import { isEnabled } from '#lib/utils.ts';
  import { type ActionItem } from '@immich/ui';

  type Props = {
    action: ActionItem;
  };

  const { action }: Props = $props();
  const { title, icon } = $derived(action);
</script>

{#if icon && isEnabled(action)}
  <MenuOption
    {icon}
    text={title}
    {...'href' in action ? { href: action.href } : {}}
    onClick={(event: Event) => action.onAction?.({ event, action })}
  />
{/if}
