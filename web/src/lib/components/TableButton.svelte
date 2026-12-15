<script lang="ts">
  import { getLinkProps } from '#lib/utils.ts';
  import { IconButton, type ActionItem, type Size } from '@immich/ui';

  type Props = {
    action: ActionItem;
    size?: Size;
  };

  const { action, size }: Props = $props();
  const { title, icon } = $derived(action);
</script>

{#if icon && (action.$if?.() ?? true)}
  <IconButton
    {size}
    shape="round"
    color="primary"
    {icon}
    aria-label={title}
    {...getLinkProps(action)}
    onclick={(event: MouseEvent) => action.onAction?.({ event, action })}
  />
{/if}
