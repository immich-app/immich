<script lang="ts">
  import { openStreetMapCopyrightUrl } from '#lib/constants.ts';
  import FormatMessage from '#lib/elements/FormatMessage.svelte';
  import { createQuery } from '#lib/queries/client.ts';
  import { getAdminConfigDefaultsQuery } from '#lib/queries/config-admin.query.ts';
  import { getGeocoderMirror } from '#lib/utils/geocoder.ts';
  import { t } from 'svelte-i18n';

  type Props = {
    mirrorUrl: string;
    updates: boolean;
    settings?: boolean;
  };

  const { mirrorUrl, updates, settings = false }: Props = $props();
  const defaults = createQuery(getAdminConfigDefaultsQuery);
  const mirror = $derived(getGeocoderMirror(mirrorUrl));
  const mirrorAddress = $derived.by(() => {
    if (!mirror.isLocal) {
      return mirror.address;
    }
    const path = new URL(mirrorUrl).pathname;
    try {
      return decodeURIComponent(path);
    } catch {
      return path;
    }
  });
  const privacyKey = $derived(
    mirror.isLocal
      ? 'admin.geocoder_privacy_local'
      : settings
        ? 'admin.geocoder_settings_privacy'
        : mirrorUrl === defaults.data?.reverseGeocoding.geocoder.mirrorUrl
          ? 'admin.geocoder_privacy_futo'
          : 'admin.geocoder_privacy',
  );
</script>

<p class="text-xs/[17px] text-neutral-600 dark:text-neutral-400">
  {#if updates}
    <FormatMessage key={privacyKey} values={{ host: mirrorAddress }}>
      {#snippet children({ message })}<bdi class="wrap-anywhere">{message}</bdi>{/snippet}
    </FormatMessage>
  {:else}
    {$t('admin.geocoder_nightly_off')}
  {/if}
  <FormatMessage key={settings ? 'admin.geocoder_settings_attribution' : 'admin.geocoder_attribution'}>
    {#snippet children({ message })}<a
        class="text-primary underline"
        href={openStreetMapCopyrightUrl}
        target="_blank"
        rel="noreferrer"
      >
        {message}
      </a>{/snippet}
  </FormatMessage>
</p>
