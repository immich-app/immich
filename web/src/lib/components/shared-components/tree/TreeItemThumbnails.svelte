<script lang="ts">
  import type { TreeNode } from '#lib/utils/tree-utils.ts';
  import { Icon } from '@immich/ui';

  interface Props {
    items: TreeNode[];
    icon: string;
    href: (path: string) => string;
  }

  let { items, icon, href }: Props = $props();
</script>

{#if items.length > 0}
  <div
    class="grid w-full grid-cols-2 gap-2 rounded-2xl border border-gray-100 bg-gray-50 sm:grid-cols-4 lg:grid-cols-6 2xl:grid-cols-8 dark:border-gray-900 dark:bg-immich-dark-gray/50"
  >
    <!-- eslint-disable-next-line svelte/require-each-key -->
    {#each items as item}
      <a
        class="flex flex-col place-items-center gap-2 rounded-xl px-4 py-2 text-center hover:bg-immich-primary/10 dark:hover:bg-immich-primary/40"
        href={href(item.value)}
        title={item.value}
        type="button"
      >
        <Icon {icon} class="text-primary" size="64" />
        <p class="w-full overflow-clip text-sm text-nowrap text-ellipsis whitespace-pre-wrap dark:text-gray-200">
          {item.value}
        </p>
      </a>
    {/each}
  </div>
{/if}
