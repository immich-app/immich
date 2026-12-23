import type { CastMediaSource, CastSessionKeys } from '#lib/managers/cast-manager.svelte.ts';
import { withCastSession } from '#lib/utils/cast/cast-url.ts';

export const PHOTO_NAMESPACE = 'urn:x-cast:app.immich.photos';

export const isPhotoReceiver = (sessionAppId: string, configuredAppId?: string): boolean =>
  Boolean(configuredAppId) && sessionAppId === configuredAppId;

const signedPhoto = (item: CastMediaSource | undefined, sessionKey: string | undefined) =>
  item &&
  sessionKey && {
    url: withCastSession(item.url, sessionKey),
    fallbackUrl: item.fallback ? withCastSession(item.fallback.url, sessionKey) : undefined,
  };

const signedNeighbors = ({ neighbors }: CastMediaSource, sessionKeys: CastSessionKeys) => ({
  previous: signedPhoto(neighbors?.previous, sessionKeys.previous),
  next: signedPhoto(neighbors?.next, sessionKeys.next),
});

export const createPhotoMessage = (source: CastMediaSource, sessionKeys: CastSessionKeys, requestId: number) => ({
  type: 'SHOW_PHOTO',
  requestId,
  current: signedPhoto(source, sessionKeys.current),
  ...signedNeighbors(source, sessionKeys),
});

export const createPreloadMessage = (source: CastMediaSource, sessionKeys: CastSessionKeys) => ({
  type: 'PRELOAD_PHOTOS',
  ...signedNeighbors(source, sessionKeys),
});

export const createNearbyMessage = (photos: CastMediaSource[], sessionKeys: (string | undefined)[]) => ({
  type: 'PRELOAD_PHOTOS',
  nearby: photos.map((photo, index) => signedPhoto(photo, sessionKeys[index])).filter(Boolean),
});
