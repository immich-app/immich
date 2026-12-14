<script lang="ts">
  import FormatMessage from '#lib/elements/FormatMessage.svelte';
  import { exampleKeys } from '#lib/utils/geocoder-display.ts';
  import type { GeocoderPreset } from '@immich/sdk';
  import { Icon } from '@immich/ui';
  import { mdiMapMarkerOutline } from '@mdi/js';

  type Props = {
    preset: GeocoderPreset;
  };

  const { preset }: Props = $props();
</script>

<span class="flex items-center gap-1">
  <Icon icon={mdiMapMarkerOutline} size="14" class="shrink-0 text-neutral-600 dark:text-neutral-400" />
  <span>
    <FormatMessage key={exampleKeys[preset]}>
      {#snippet children({ message })}<strong class="font-semibold">{message}</strong>{/snippet}
    </FormatMessage>
  </span>
</span>
