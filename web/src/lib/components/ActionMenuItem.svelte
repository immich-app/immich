<script lang="ts">
  import MenuOption from '#lib/components/shared-components/context-menu/MenuOption.svelte';
  import { isEnabled } from '#lib/utils.ts';
  import { type ActionItem, type ActionLink } from '@immich/ui';

  type Props = {
    action: ActionItem | ActionLink;
  };

  const { action }: Props = $props();
  const { title, icon } = $derived(action);
</script>

{#if icon && isEnabled(action)}
  {#if 'href' in action}
    <MenuOption {icon} text={title} href={action.href} />
  {:else}
    <MenuOption {icon} text={title} onClick={(event: Event) => action.onAction({ event, action })} />
  {/if}
{/if}
