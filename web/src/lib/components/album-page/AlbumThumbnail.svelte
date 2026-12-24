<script lang="ts">
  import AlbumCover from '#lib/components/album-page/AlbumCover.svelte';
  import { getAlbumQuery } from '#lib/queries/album.query.ts';
  import { createQuery } from '#lib/queries/client.ts';
  import { IconButton, LoadingSpinner, Text } from '@immich/ui';
  import { mdiTrashCanOutline } from '@mdi/js';
  import { t } from 'svelte-i18n';

  interface Props {
    albumId: string;
    onDelete: () => unknown;
  }

  let { albumId, onDelete }: Props = $props();

  const query = createQuery(() => getAlbumQuery(albumId));
  const album = $derived(query.data);

  const nameLineHeight = 24;
  let nameHeight = $state(0);
  const isNameWrapped = $derived(nameHeight >= nameLineHeight * 2);
</script>

<div>
  {#if query.isPending}
    <LoadingSpinner />
  {:else if album}
    <div class="flex gap-2">
      <div class="size-24 shrink-0">
        <AlbumCover {album} />
      </div>
      <div class="flex min-w-0 grow flex-col gap-1">
        <p
          class="line-clamp-2 text-lg/6 font-semibold wrap-break-word text-black group-hover:text-primary dark:text-white"
          data-testid="album-name"
          title={album.albumName}
          bind:clientHeight={nameHeight}
        >
          {album.albumName}
        </p>
        {#if album.description}
          <Text color="muted" size="small" class="wrap-break-word {isNameWrapped ? 'line-clamp-1' : 'line-clamp-2'}">
            {album.description}
          </Text>
        {/if}
      </div>
      <div class="">
        <IconButton
          icon={mdiTrashCanOutline}
          shape="round"
          color="danger"
          variant="ghost"
          onclick={onDelete}
          aria-label={$t('remove')}
        />
      </div>
    </div>
  {:else}
    <div class="flex justify-between gap-2">
      <div class="flex flex-col gap-1">
        <Text>{$t('unknown')}</Text>
        <Text color="muted" size="small" variant="italic">{albumId}</Text>
      </div>
      <div class="">
        <IconButton
          icon={mdiTrashCanOutline}
          shape="round"
          color="danger"
          variant="ghost"
          onclick={onDelete}
          aria-label={$t('remove')}
        />
      </div>
    </div>
  {/if}
</div>
