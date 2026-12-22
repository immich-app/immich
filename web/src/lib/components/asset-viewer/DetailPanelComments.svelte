<script lang="ts">
  import UserAvatar from '#lib/components/shared-components/UserAvatar.svelte';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import {
    createAssetCommentMutation,
    deleteAssetCommentMutation,
    getAssetCommentsQuery,
  } from '#lib/queries/asset-comment.query.ts';
  import { createQuery, executeMutation } from '#lib/queries/client.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import type { AssetCommentResponseDto, AssetResponseDto } from '@immich/sdk';
  import { ContextMenuButton, IconButton, Text, Textarea, shortcut } from '@immich/ui';
  import { mdiSend, mdiTrashCanOutline } from '@mdi/js';
  import { DateTime } from 'luxon';
  import { t } from 'svelte-i18n';

  interface Props {
    asset: AssetResponseDto;
    isOwner: boolean;
  }

  let { asset, isOwner }: Props = $props();

  const query = createQuery(() => getAssetCommentsQuery(asset.id));
  const comments = $derived(query.data ?? []);

  let message = $state('');
  let isSending = $state(false);
  const canSend = $derived(message.trim() !== '' && !isSending);

  const canDelete = (comment: AssetCommentResponseDto) => isOwner || comment.user.id === authManager.user.id;

  const formatRelative = (createdAt: string) =>
    DateTime.fromISO(createdAt, { locale: $locale }).toRelative() ?? createdAt;

  const formatAbsolute = (createdAt: string) =>
    DateTime.fromISO(createdAt, { locale: $locale }).toLocaleString(DateTime.DATETIME_MED);

  const handleSend = async () => {
    if (!canSend) {
      return;
    }

    isSending = true;
    try {
      await executeMutation(
        createAssetCommentMutation,
        [{ id: asset.id, assetCommentCreateDto: { comment: message.trim() } }],
        { onSuccess: () => (message = '') },
      );
    } finally {
      isSending = false;
    }
  };

  const handleDelete = (comment: AssetCommentResponseDto) =>
    executeMutation(deleteAssetCommentMutation, [{ id: asset.id, commentId: comment.id }]);

  const onsubmit = async (event: Event) => {
    event.preventDefault();
    await handleSend();
  };
</script>

<section class="mt-6 px-4" data-testid="asset-comments">
  <Text size="small" color="muted" class="uppercase">{$t('comments')}</Text>

  {#if comments.length === 0 && !query.isLoading}
    <Text size="small" color="muted" class="mt-2">{$t('no_comments_yet')}</Text>
  {/if}

  <ul class="mt-2 flex flex-col gap-3">
    {#each comments as comment (comment.id)}
      <li class="flex gap-3 rounded-lg bg-gray-100 p-2 dark:bg-gray-800">
        <div class="shrink-0">
          <UserAvatar user={comment.user} size="sm" />
        </div>
        <div class="min-w-0 grow">
          <div class="flex items-baseline gap-2">
            <span class="truncate text-sm font-medium text-black dark:text-white">
              {comment.user.name || comment.user.email}
            </span>
            <span class="shrink-0 text-xs text-gray-500 dark:text-gray-400" title={formatAbsolute(comment.createdAt)}>
              {formatRelative(comment.createdAt)}
            </span>
          </div>
          <p class="text-sm wrap-break-word whitespace-pre-line text-black dark:text-white">{comment.comment}</p>
        </div>
        {#if canDelete(comment)}
          <ContextMenuButton
            translations={{ open_menu: $t('comment_options') }}
            position="top-right"
            class="shrink-0"
            size="small"
            items={[
              {
                icon: mdiTrashCanOutline,
                title: $t('remove'),
                color: 'danger',
                onAction: () => handleDelete(comment),
              },
            ]}
          />
        {/if}
      </li>
    {/each}
  </ul>

  <form class="mt-3 flex items-end gap-1" {onsubmit}>
    <Textarea
      bind:value={message}
      rows={1}
      grow
      shape="rectangle"
      disabled={isSending}
      placeholder={$t('add_a_comment')}
      class="max-h-40 resize-none border-b border-gray-500 bg-transparent ps-0 ring-0 outline-none focus:border-b-2 focus:border-immich-primary focus:ring-0 dark:bg-transparent dark:focus:border-immich-dark-primary"
      data-testid="asset-comment-input"
      {@attach shortcut({
        shortcut: { key: 'Enter' },
        onShortcut: () => handleSend(),
      })}
    />
    <IconButton
      shape="round"
      variant="ghost"
      color="secondary"
      type="submit"
      disabled={!canSend}
      icon={mdiSend}
      aria-label={$t('send_message')}
    />
  </form>
</section>
