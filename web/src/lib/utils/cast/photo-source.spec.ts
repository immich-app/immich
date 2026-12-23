import { getCastAssetId } from '#lib/utils/cast/cast-url.ts';
import { getNearbyCastSources } from '#lib/utils/cast/photo-source.ts';
import { toTimelineAsset } from '#lib/utils/timeline-util.ts';
import { factory } from '#test/unit/factories.ts';
import { AssetTypeEnum } from '@immich/sdk';
import { expect, it } from 'vitest';

it('orders nearby photos by distance and leaves out videos', () => {
  const asset = (type: AssetTypeEnum) => toTimelineAsset(factory.asset({ type }));
  const next = [asset(AssetTypeEnum.Image), asset(AssetTypeEnum.Video), asset(AssetTypeEnum.Image)];
  const previous = [asset(AssetTypeEnum.Image), asset(AssetTypeEnum.Image)];

  const assetIds = getNearbyCastSources(previous, next).map(({ url }) => getCastAssetId(url));

  expect(assetIds).toEqual([next[0].id, previous[0].id, previous[1].id, next[2].id]);
});
