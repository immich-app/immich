<script lang="ts">
  import type { DatasetChoice } from '#lib/utils/geocoder-display.ts';
  import type { Snippet } from 'svelte';

  type Props = {
    rows: readonly DatasetChoice[];
    choice: DatasetChoice;
    compact?: boolean;
    pane: Snippet<[row: DatasetChoice]>;
  };

  const { rows, choice, compact = false, pane }: Props = $props();
</script>

<div
  class="grid min-w-0 rounded-2xl border border-primary/10 bg-white px-4 py-3.5 dark:bg-neutral-900"
  aria-live="polite"
>
  {#each rows as row (row)}
    <div
      data-pane={row}
      class="@container col-start-1 row-start-1 flex min-w-0 flex-col text-[13px]/[18px]"
      class:gap-1.5={row === 'custom' && compact}
      class:gap-2.5={row !== 'custom' || !compact}
      class:invisible={row !== choice}
    >
      {@render pane(row)}
    </div>
  {/each}
</div>
