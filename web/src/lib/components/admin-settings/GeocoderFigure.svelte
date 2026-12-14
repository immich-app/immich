<script lang="ts">
  import ReservedText from '#lib/elements/ReservedText.svelte';

  type Props = {
    text?: string;
    widest: string;
    checkingLabel?: string;
  };

  const { text, widest, checkingLabel }: Props = $props();
</script>

<ReservedText text={widest} />
{#if text === undefined}<span class="col-start-1 row-start-1 grid" aria-hidden={!checkingLabel}>
    <ReservedText text={widest} />
    <span class="col-start-1 row-start-1 my-[0.3em] animate-pulse rounded-sm bg-gray-400/35"></span>
    {#if checkingLabel}<span class="sr-only">{checkingLabel}</span>{/if}
  </span>{:else}<span class="col-start-1 row-start-1 justify-self-stretch">{text}</span>{/if}
