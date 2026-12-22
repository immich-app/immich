import type { CastMediaSource, CastSessionKeys } from '#lib/managers/cast-manager.svelte.ts';
import { withCastSession } from '#lib/utils/cast/cast-url.ts';

export const PHOTO_NAMESPACE = 'urn:x-cast:app.immich.photos';

export const isPhotoReceiver = (sessionAppId: string, configuredAppId?: string): boolean =>
  Boolean(configuredAppId) && sessionAppId === configuredAppId;

export const createPhotoMessage = (source: CastMediaSource, sessionKeys: CastSessionKeys, requestId: number) => {
  const signedPhoto = (item: CastMediaSource | undefined, sessionKey: string | undefined) =>
    item &&
    sessionKey && {
      url: withCastSession(item.url, sessionKey),
      fallbackUrl: item.fallback ? withCastSession(item.fallback.url, sessionKey) : undefined,
    };

  return {
    type: 'SHOW_PHOTO',
    requestId,
    current: signedPhoto(source, sessionKeys.current),
    previous: signedPhoto(source.neighbors?.previous, sessionKeys.previous),
    next: signedPhoto(source.neighbors?.next, sessionKeys.next),
  };
};
