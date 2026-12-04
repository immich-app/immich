<script lang="ts">
  import type { GeocoderCreditDto } from '@immich/sdk';
  import { Link, Text } from '@immich/ui';

  type Props = {
    id?: string;
    credits: GeocoderCreditDto[];
    label: string;
    showNotices?: boolean;
  };

  const { id, credits, label, showNotices = false }: Props = $props();
</script>

<ul {id} class="flex flex-col gap-1" aria-label={label}>
  {#each credits as credit (credit.id)}
    <li>
      <Text size="small" color="muted">
        <Link href={credit.url}>{credit.text}</Link>
        <span class="mx-1" aria-hidden="true">·</span>
        {#if credit.licenceUrl}
          <Link href={credit.licenceUrl}>{credit.licence}</Link>
        {:else}
          {credit.licence}
        {/if}
      </Text>
      {#if showNotices}
        {#each credit.notices as notice, index (index)}
          <Text size="tiny" color="muted">{notice}</Text>
        {/each}
      {/if}
    </li>
  {/each}
</ul>
