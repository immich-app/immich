import { getCastAssetId, withCastSession } from '#lib/utils/cast/cast-url.ts';

describe('withCastSession', () => {
  it.each([
    [
      'https://immich.example/assets/id/video/stream/main.m3u8',
      'https://immich.example/assets/id/video/stream/main.m3u8?sessionKey=a%2Bb',
    ],
    [
      'https://immich.example/assets/id/thumbnail?size=preview',
      'https://immich.example/assets/id/thumbnail?size=preview&sessionKey=a%2Bb',
    ],
    [
      'https://immich.example/assets/id/thumbnail?sessionKey=old',
      'https://immich.example/assets/id/thumbnail?sessionKey=a%2Bb',
    ],
  ])('adds a session to %s', (url, expected) => {
    expect(withCastSession(url, 'a+b')).toBe(expected);
  });
});

describe('getCastAssetId', () => {
  it.each(['thumbnail?size=preview', 'video/playback', 'video/stream/main.m3u8'])('finds the asset in %s', (path) => {
    expect(getCastAssetId(`https://immich.example/api/assets/asset-id/${path}`)).toBe('asset-id');
  });

  it('rejects a URL that does not belong to an asset', () => {
    expect(() => getCastAssetId('https://immich.example/api/server/config')).toThrow(
      'Cast media does not belong to an asset',
    );
  });
});
