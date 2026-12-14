<script lang="ts">
  import ReservedText from '#lib/elements/ReservedText.svelte';
  import { Icon } from '@immich/ui';
  import { mdiAlertOutline } from '@mdi/js';

  type Props = {
    lines: (string | false)[];
    widestFirstLine?: string;
  };

  const { lines, widestFirstLine = '' }: Props = $props();
</script>

<span
  class="flex items-start gap-2 rounded-[10px] border border-warning-200 bg-warning-100 px-2.5 py-2 text-xs/[17px] text-warning-800"
>
  <Icon icon={mdiAlertOutline} size="16" class="shrink-0" />
  <span class="grid gap-2">
    {#each lines.filter(Boolean) as line, index (line)}<span class="grid">
        <span class="col-start-1 row-start-1">{line}</span>
        {#if index === 0 && widestFirstLine}<ReservedText text={widestFirstLine} />{/if}
      </span>{/each}
  </span>
</span>
