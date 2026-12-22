import { asMutation, queryClient } from '#lib/queries/client.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import { removeById } from '#lib/utils/array-utils.ts';
import { createAssetComment, deleteAssetComment, getAssetComments, type AssetCommentResponseDto } from '@immich/sdk';
import { queryOptions } from '@tanstack/svelte-query';

export const getAssetCommentsQuery = (id: string) =>
  queryOptions({
    queryKey: QueryKeys.assetComments({ id }),
    queryFn: ({ signal }) => getAssetComments({ id }, { signal }),
    staleTime: 0,
  });

export const createAssetCommentMutation = () =>
  asMutation(createAssetComment, {
    onSuccess: (comment, [{ id }]) => {
      queryClient.setQueryData<AssetCommentResponseDto[]>(
        getAssetCommentsQuery(id).queryKey,
        (comments) => comments && [...comments, comment],
      );
    },
    meta: { error: { toast: 'errors.unable_to_add_comment' } },
  });

export const deleteAssetCommentMutation = () =>
  asMutation(deleteAssetComment, {
    onSuccess: (_, [{ id, commentId }]) => {
      queryClient.setQueryData<AssetCommentResponseDto[]>(getAssetCommentsQuery(id).queryKey, removeById(commentId));
    },
    meta: { success: { toast: 'comment_deleted' }, error: { toast: 'errors.unable_to_delete_comment' } },
  });
