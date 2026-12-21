<script lang="ts">
  import { castManager } from '#lib/managers/cast-manager.svelte.ts';
  import { GCastDestination } from '#lib/utils/cast/gcast-destination.svelte.ts';
  import { TvAppDestination } from '#lib/utils/cast/tv-app-destination.svelte.ts';
  import { FormModal, ListButton, Stack, Text, toastManager } from '@immich/ui';
  import { t } from 'svelte-i18n';

  interface Props {
    onClose: () => void;
  }

  let { onClose }: Props = $props();

  const tvDestination = castManager.castDestinations.find(
    (d): d is TvAppDestination => d instanceof TvAppDestination,
  )!;
  let host = $state('');
  let proxyUrl = $state('');
  let busy = $state(false);

  async function addTv() {
    if (!host.trim() || !proxyUrl.trim()) {
      return;
    }
    busy = true;
    try {
      await tvDestination.addTv(host.trim(), proxyUrl.trim());
      host = '';
      proxyUrl = '';
    } catch (error) {
      toastManager.danger(error instanceof Error ? error.message : 'Could not add TV');
    } finally {
      busy = false;
    }
  }

  async function selectTv(tv: (typeof tvDestination.tvs)[number]) {
    try {
      await tvDestination.selectTv(tv);
      onClose();
    } catch (error) {
      toastManager.danger(error instanceof Error ? error.message : 'Could not connect to TV');
    }
  }
</script>

<FormModal title={$t('cast')} submitText={$t('close')} {onClose} onSubmit={() => onClose()}>
  <Stack>
    {#each tvDestination.tvs as tv (tv.host)}
      <ListButton onclick={() => selectTv(tv)}>
        <div class="grow text-start">
          <Text fontWeight="medium">{tv.name}</Text>
          <Text size="tiny" color="muted">{tv.host}</Text>
        </div>
        <button
          onclick={(event) => {
            event.stopPropagation();
            void tvDestination.removeTv(tv.host);
          }}
        >
          {$t('delete')}
        </button>
      </ListButton>
    {/each}
    <div class="flex gap-2">
      <input
        class="grow border-b-4 border-immich-bg px-2 py-2 focus:border-immich-primary dark:border-immich-dark-gray dark:focus:border-immich-dark-primary"
        placeholder="192.168.1.100"
        bind:value={host}
      />
      <input
        class="grow border-b-4 border-immich-bg px-2 py-2 focus:border-immich-primary dark:border-immich-dark-gray dark:focus:border-immich-dark-primary"
        placeholder="http://192.168.1.10:18080"
        bind:value={proxyUrl}
      />
      <button onclick={addTv} disabled={busy || !host.trim() || !proxyUrl.trim()}>
        {$t('add')}
      </button>
    </div>
    <ListButton onclick={() => void GCastDestination.showCastDialog()}>
      <Text>Google Cast</Text>
    </ListButton>
  </Stack>
</FormModal>