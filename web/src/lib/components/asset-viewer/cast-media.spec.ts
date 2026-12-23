import TestWrapper from '#lib/components/TestWrapper.svelte';
import PhotoViewer from '#lib/components/asset-viewer/PhotoViewer.svelte';
import VideoNativeViewer from '#lib/components/asset-viewer/VideoNativeViewer.svelte';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { AssetTypeEnum } from '@immich/sdk';
import { beforeEach, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const { castManager } = vi.hoisted(() => ({
  castManager: { isCasting: true, castState: 'PLAYING', loadMedia: vi.fn(), prepareMedia: vi.fn() },
}));

vi.mock('#lib/managers/cast-manager.svelte.ts', () => ({
  CastState: { IDLE: 'IDLE', PLAYING: 'PLAYING', PAUSED: 'PAUSED', BUFFERING: 'BUFFERING' },
  castManager,
}));

const getCastPaths = () =>
  castManager.loadMedia.mock.calls.map(([{ url }]) => {
    const { pathname, searchParams } = new URL(url);
    return { pathname, size: searchParams.get('size') };
  });

beforeEach(() => {
  castManager.loadMedia.mockReset();
  castManager.loadMedia.mockResolvedValue(undefined);
});

test.for([
  { name: 'a photo', duration: null },
  { name: 'an animated image', duration: 5000 },
])('casts the preview of $name', async ({ duration }, { data, settle }) => {
  const asset = factory.asset({ type: AssetTypeEnum.Image, duration, originalMimeType: 'image/gif' });
  data.addAssets(asset);

  await render(PhotoViewer, { cursor: { current: asset } });
  await settle();

  expect(getCastPaths()).toEqual([{ pathname: `/api/assets/${asset.id}/thumbnail`, size: 'preview' }]);
});

test('casts a video together with its adjacent photos', async ({ data, settle }) => {
  const asset = factory.asset({ type: AssetTypeEnum.Video, duration: 5000 });
  const previousAsset = factory.asset({ type: AssetTypeEnum.Video, duration: 5000 });
  const nextAsset = factory.asset({ type: AssetTypeEnum.Image });
  data.addAssets([asset, previousAsset, nextAsset]);

  await render(TestWrapper, {
    component: VideoNativeViewer,
    componentProps: {
      asset,
      assetId: asset.id,
      cacheKey: asset.thumbhash,
      loopVideo: false,
      playOriginalVideo: false,
      previousAsset,
      nextAsset,
    },
  });
  await settle();

  const { neighbors } = castManager.loadMedia.mock.lastCall![0];
  expect(neighbors.previous).toBeUndefined();
  expect(new URL(neighbors.next.url).pathname).toBe(`/api/assets/${nextAsset.id}/thumbnail`);
});

test('casts the playback file of a video when the viewer plays the original', async ({ data, settle }) => {
  const asset = factory.asset({ type: AssetTypeEnum.Video, duration: 5000 });
  data.addAssets(asset);

  await render(TestWrapper, {
    component: VideoNativeViewer,
    componentProps: {
      asset,
      assetId: asset.id,
      cacheKey: asset.thumbhash,
      loopVideo: false,
      playOriginalVideo: true,
    },
  });
  await settle();

  expect(getCastPaths()).toEqual([{ pathname: `/api/assets/${asset.id}/video/playback`, size: null }]);
});
