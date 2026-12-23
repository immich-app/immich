import type { CastMediaSource } from '#lib/managers/cast-manager.svelte.ts';
import type { TimelineAsset } from '#lib/managers/timeline-manager/types.ts';
import { getAssetMediaUrl } from '#lib/utils.ts';
import { AssetMediaSize, AssetTypeEnum, type AssetResponseDto } from '@immich/sdk';

export const NEARBY_PHOTO_COUNT = 3;

export const getPhotoCastSource = (asset: Pick<AssetResponseDto, 'id' | 'thumbhash'>): CastMediaSource => {
  const source = (size: AssetMediaSize) => {
    const url = new URL(getAssetMediaUrl({ id: asset.id, size, cacheKey: asset.thumbhash }), location.href).href;
    return { key: `${asset.id}:${size}:${asset.thumbhash}:${url}`, url };
  };
  return { ...source(AssetMediaSize.Preview), kind: 'photo', fallback: source(AssetMediaSize.Thumbnail) };
};

export const getCastNeighbors = (
  previousAsset?: AssetResponseDto,
  nextAsset?: AssetResponseDto,
): CastMediaSource['neighbors'] => ({
  previous: previousAsset?.type === AssetTypeEnum.Image ? getPhotoCastSource(previousAsset) : undefined,
  next: nextAsset?.type === AssetTypeEnum.Image ? getPhotoCastSource(nextAsset) : undefined,
});

export const getNearbyCastSources = (previousAssets: TimelineAsset[], nextAssets: TimelineAsset[]): CastMediaSource[] =>
  Array.from({ length: NEARBY_PHOTO_COUNT }, (_, distance) => [nextAssets[distance], previousAssets[distance]])
    .flat()
    .filter((asset) => asset?.isImage)
    .map((asset) => getPhotoCastSource(asset));
