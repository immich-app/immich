import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { asMutation, queryClient } from '#lib/queries/client.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import { findOrFail } from '#lib/utils/array-utils.ts';
import {
  bulkTagAssets,
  bulkUntagAssets,
  deleteTag,
  getAllTags,
  queryTagsForAssets,
  untagAssets,
  updateTag,
  upsertTags,
} from '@immich/sdk';
import { queryOptions } from '@tanstack/svelte-query';

const invalidateTags = () => queryClient.invalidateQueries({ queryKey: QueryKeys.tags() });

export const getAllTagsQuery = () =>
  queryOptions({
    queryKey: QueryKeys.tags(),
    queryFn: ({ signal }) => getAllTags({ signal }),
    // TODO: invalidate from a server websocket event when tags change, then drop staleTime: 0
    staleTime: 0,
  });

export const getTagByIdQuery = (id: string) =>
  queryOptions({
    ...getAllTagsQuery(),
    select: findOrFail(id),
  });

export const upsertTagsMutation = () => asMutation(upsertTags, { onSuccess: invalidateTags });

export const updateTagMutation = () => asMutation(updateTag, { onSuccess: invalidateTags });

export const deleteTagMutation = () =>
  asMutation(deleteTag, { onSuccess: invalidateTags, meta: { success: { toast: true } } });

export const untagAssetsMutation = () => asMutation(untagAssets);

export const getTagsForAssetsQuery = (assetIds: string[]) =>
  queryOptions({
    queryKey: QueryKeys.tagsForAssets({ assetIds: [...assetIds].sort() }),
    queryFn: ({ signal }) => queryTagsForAssets({ tagsForAssetsDto: { assetIds } }, { signal }),
    gcTime: 0,
  });

const updateAssetTags = async ({
  assetIds,
  tagIds,
  untagIds,
}: {
  assetIds: string[];
  tagIds: string[];
  untagIds: string[];
}) => {
  const { count: taggedCount } =
    tagIds.length > 0 ? await bulkTagAssets({ tagBulkAssetsDto: { assetIds, tagIds } }) : { count: 0 };
  const { count: untaggedCount } =
    untagIds.length > 0 ? await bulkUntagAssets({ tagBulkAssetsDto: { assetIds, tagIds: untagIds } }) : { count: 0 };
  return { taggedCount, untaggedCount };
};

export const updateAssetTagsMutation = () =>
  asMutation(updateAssetTags, {
    onSettled: (_data, _error, [{ assetIds }]) => {
      eventManager.emit('AssetsTag', assetIds);
      void invalidateTags();
    },
    meta: { error: { toast: 'errors.failed_to_tag_assets' } },
  });
