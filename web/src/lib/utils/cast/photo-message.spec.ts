import { PHOTO_NAMESPACE, createPhotoMessage, isPhotoReceiver } from '#lib/utils/cast/photo-message.ts';
import { describe, expect, it } from 'vitest';

describe('photo cast message', () => {
  it('uses the custom photo protocol only for its actual receiver app', () => {
    expect(isPhotoReceiver('A2AE3577', 'A2AE3577')).toBe(true);
    expect(isPhotoReceiver('CC1AD845', 'A2AE3577')).toBe(false);
    expect(isPhotoReceiver('CC1AD845')).toBe(false);
  });

  it('signs the selected photo and both adjacent photos with their own session', () => {
    const media = (id: string) => ({
      key: id,
      url: `https://immich.example/api/assets/${id}/thumbnail?size=preview`,
      fallback: { key: `${id}-thumb`, url: `https://immich.example/api/assets/${id}/thumbnail?size=thumbnail` },
    });
    const message = createPhotoMessage(
      { ...media('current'), neighbors: { previous: media('previous'), next: media('next') } },
      { current: 'current key', previous: 'previous key', next: 'next key' },
      42,
    );

    expect(PHOTO_NAMESPACE).toBe('urn:x-cast:app.immich.photos');
    expect(message.type).toBe('SHOW_PHOTO');
    expect(message.requestId).toBe(42);
    for (const id of ['current', 'previous', 'next'] as const) {
      expect(message[id]).toEqual({
        url: `https://immich.example/api/assets/${id}/thumbnail?size=preview&sessionKey=${id}+key`,
        fallbackUrl: `https://immich.example/api/assets/${id}/thumbnail?size=thumbnail&sessionKey=${id}+key`,
      });
    }
  });

  it('leaves out an adjacent photo without a session', () => {
    const media = (id: string) => ({ key: id, url: `https://immich.example/api/assets/${id}/thumbnail` });
    const message = createPhotoMessage(
      { ...media('current'), neighbors: { next: media('next') } },
      { current: 'key' },
      1,
    );

    expect(message.current).toBeDefined();
    expect(message.next).toBeUndefined();
  });
});
