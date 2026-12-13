<script lang="ts">
  import type { HeaderButtonActionItem } from '#lib/types.ts';
  import { getLinkProps } from '#lib/utils.ts';
  import { Button, type Variants } from '@immich/ui';

  type Props = {
    action: HeaderButtonActionItem;
    variant?: Variants;
  };

  const { action, variant = 'ghost' }: Props = $props();
  const { title, icon, color = 'secondary' } = $derived(action);
</script>

{#if action.$if?.() ?? true}
  <Button
    {variant}
    size="small"
    {color}
    leadingIcon={icon}
    {...getLinkProps(action)}
    onclick={(event: MouseEvent) => action.onAction?.({ event, action })}
    title={action.data?.title}
  >
    {title}
  </Button>
{/if}
