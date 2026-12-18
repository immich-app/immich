<script lang="ts">
  import StarRating, { type Rating } from '#lib/elements/StarRating.svelte';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { updateAssetMutation } from '#lib/queries/asset.query.ts';
  import { executeMutation } from '#lib/queries/client.ts';
  import type { AssetResponseDto } from '@immich/sdk';

  interface Props {
    asset: AssetResponseDto;
    isOwner: boolean;
  }

  let { asset, isOwner }: Props = $props();

  let rating = $derived(asset.exifInfo?.rating ?? null) as Rating;

  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  const saveRating = (assetId: string, ratingOnClick: Rating, savedRating: Rating) => {
    if (ratingOnClick === savedRating) {
      return;
    }

    return executeMutation(
      () => updateAssetMutation({ error: { toast: 'errors.cant_apply_changes' } }),
      [{ id: assetId, updateAssetDto: { rating: ratingOnClick } }],
    );
  };

  const handleChangeRating = (assetId: string, ratingOnClick: Rating, savedRating: Rating) => {
    rating = ratingOnClick;
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => void saveRating(assetId, ratingOnClick, savedRating), 300);
  };
</script>

{#if !authManager.isSharedLink && authManager.authenticated && authManager.preferences.ratings.enabled}
  <section class="px-4 pt-4">
    <StarRating
      {rating}
      readOnly={!isOwner}
      onRating={(ratingOnClick) =>
        handleChangeRating(asset.id, ratingOnClick, (asset.exifInfo?.rating ?? null) as Rating)}
    />
  </section>
{/if}
