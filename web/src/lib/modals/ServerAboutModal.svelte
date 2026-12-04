<script lang="ts">
  import ServerAboutItem from '#lib/components/ServerAboutItem.svelte';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { type ServerAboutResponseDto, type ServerVersionHistoryResponseDto } from '@immich/sdk';
  import { Alert, Label, Link, Modal, ModalBody } from '@immich/ui';
  import { DateTime } from 'luxon';
  import { t } from 'svelte-i18n';

  interface Props {
    onClose: () => void;
    info: ServerAboutResponseDto;
    versions: ServerVersionHistoryResponseDto[];
  }

  let { onClose, info, versions }: Props = $props();
</script>

<Modal title={$t('about')} {onClose}>
  <ModalBody>
    <div class="flex flex-col gap-4 sm:grid sm:grid-cols-2">
      {#if info.sourceRef === 'main' && info.repository === 'immich-app/immich'}
        <Alert color="warning" title={$t('main_branch_warning')} class="col-span-full" size="small" />
      {/if}

      <ServerAboutItem id="immich" title="Immich" version={info.version} versionHref={info.versionUrl} />
      <ServerAboutItem id="exif" title="ExifTool" version={info.exiftool} />
      <ServerAboutItem id="nodejs" title="Node.js" version={info.nodejs} />
      <ServerAboutItem id="libvips" title="Libvips" version={info.libvips} />
      <ServerAboutItem
        id="imagemagick"
        title="ImageMagick"
        version={info.imagemagick}
        class={(info.imagemagick?.length || 0) > 10 ? 'col-span-2' : ''}
      />
      <ServerAboutItem
        id="ffmpeg"
        title="FFmpeg"
        version={info.ffmpeg}
        class={(info.ffmpeg?.length || 0) > 10 ? 'col-span-2' : ''}
      />

      {#if info.repository && info.repositoryUrl}
        <ServerAboutItem
          id="repository"
          title={$t('repository')}
          version={info.repository}
          versionHref={info.repositoryUrl}
        />
      {/if}

      {#if info.sourceRef && info.sourceCommit && info.sourceUrl}
        <ServerAboutItem
          id="source"
          title={$t('source')}
          version="{info.sourceRef}@{info.sourceCommit.slice(0, 9)}"
          versionHref={info.sourceUrl}
        />
      {/if}

      {#if info.build && info.buildUrl}
        <ServerAboutItem id="build" title={$t('build')} version={info.build} versionHref={info.buildUrl} />
      {/if}

      {#if info.buildImage && info.buildImageUrl}
        <ServerAboutItem
          id="build-image"
          title={$t('build_image')}
          version={info.buildImage}
          versionHref={info.buildImageUrl}
        />
      {/if}

      {#if info.geocoderCredits?.length}
        <div class="col-span-full">
          <Label size="small" color="primary" for="place-name-sources">{$t('place_name_sources')}</Label>
          <ul id="place-name-sources" class="list-none text-xs">
            {#each info.geocoderCredits as credit (credit.id)}
              <li>
                <Link href={credit.url}>{credit.text}</Link>
                <span>·</span>
                {#if credit.licenceUrl}
                  <Link href={credit.licenceUrl}>{credit.licence}</Link>
                {:else}
                  <span>{credit.licence}</span>
                {/if}
                {#if credit.notices?.length}
                  <ul class="mb-1 list-none ps-3 text-gray-500 dark:text-gray-400">
                    {#each credit.notices as notice (notice)}
                      <li>{notice}</li>
                    {/each}
                  </ul>
                {/if}
              </li>
            {/each}
          </ul>
        </div>
      {/if}

      <div class="col-span-full">
        <Label size="small" color="primary" for="version-history">{$t('version_history')}</Label>
        <ul id="version-history" class="list-none">
          {#each versions.slice(0, 5) as item (item.id)}
            {const createdAt = DateTime.fromISO(item.createdAt)}
            <li>
              <span
                class="pb-2 text-xs immich-form-label"
                id="version-history"
                title={createdAt.toLocaleString(DateTime.DATETIME_SHORT_WITH_SECONDS, { locale: $locale })}
              >
                {$t('version_history_item', {
                  values: {
                    version: item.version,
                    date: createdAt.toLocaleString(
                      {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      },
                      { locale: $locale },
                    ),
                  },
                })}
              </span>
            </li>
          {/each}
        </ul>
      </div>
    </div>
  </ModalBody>
</Modal>
