<script lang="ts">
  import { openStreetMapCopyrightUrl } from '#lib/constants.ts';
  import { Link } from '@immich/ui';
  import { t } from 'svelte-i18n';

  type Props = {
    class?: string;
  };

  const { class: className = '' }: Props = $props();
</script>

<Link href={openStreetMapCopyrightUrl} underline={false} class="text-xs opacity-75 hover:underline {className}">
  {$t('openstreetmap_contributors')}
</Link>
