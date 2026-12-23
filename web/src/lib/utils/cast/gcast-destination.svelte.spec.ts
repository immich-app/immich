import { GCastDestination } from '#lib/utils/cast/gcast-destination.svelte.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: { authenticated: true, preferences: { cast: { gCastEnabled: true } } },
  local: { castReceiverAppId: '' },
  server: { castReceiverAppId: '' },
  setOptions: vi.fn(),
  addEventListener: vi.fn(),
}));

vi.mock('#lib/managers/auth-manager.svelte.ts', () => ({ authManager: mocks.auth }));
vi.mock('#lib/managers/user-preferences-manager.svelte.ts', () => ({ userPreferencesManager: mocks.local }));
vi.mock('#lib/queries/client.ts', () => ({ readPreloadedQuery: () => mocks.server }));
vi.mock('#lib/managers/cast-manager.svelte.ts', () => ({
  CastDestinationType: { GCAST: 'gcast' },
  CastState: { IDLE: 'IDLE', BUFFERING: 'BUFFERING' },
}));

const initialize = async () => {
  const destination = new GCastDestination();
  const initialized = destination.initialize();
  const onAvailable = Reflect.get(globalThis, '__onGCastApiAvailable') as (available: boolean) => void;
  onAvailable(true);
  return initialized;
};

describe('custom receiver selection', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(document.body, 'append').mockImplementation(() => {});
    mocks.auth.authenticated = true;
    mocks.auth.preferences.cast.gCastEnabled = true;
    mocks.local.castReceiverAppId = '';
    mocks.server.castReceiverAppId = '';
    mocks.setOptions.mockClear();
    mocks.addEventListener.mockClear();
    document.body.replaceChildren();
    vi.stubGlobal('chrome', { cast: { AutoJoinPolicy: { ORIGIN_SCOPED: 'origin' } } });
    Object.assign(chrome.cast, {
      media: {
        MediaInfo: class {
          constructor(
            public contentId: string,
            public contentType: string,
          ) {}
        },
        QueueItem: class {
          constructor(public media: unknown) {}
        },
        QueueLoadRequest: class {
          constructor(public items: unknown[]) {}
        },
        RepeatMode: { SINGLE: 'REPEAT_SINGLE' },
        PlayerState: { IDLE: 'IDLE', PLAYING: 'PLAYING' },
        IdleReason: { ERROR: 'ERROR' },
      },
    });
    vi.stubGlobal('cast', {
      framework: {
        CastContext: {
          getInstance: () => ({ setOptions: mocks.setOptions, addEventListener: mocks.addEventListener }),
        },
        RemotePlayer: class {},
        RemotePlayerController: class {
          addEventListener() {}
        },
        CastContextEventType: { SESSION_STATE_CHANGED: 'session' },
        SessionState: { SESSION_STARTED: 'started' },
        RemotePlayerEventType: {},
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('launches the server-configured receiver', async () => {
    mocks.server.castReceiverAppId = ' SERVER01 ';
    expect(await initialize()).toBe(true);
    expect(mocks.setOptions).toHaveBeenCalledWith({ receiverApplicationId: 'SERVER01', autoJoinPolicy: 'origin' });
  });

  it('uses the local override before the server setting', async () => {
    mocks.server.castReceiverAppId = 'SERVER01';
    mocks.local.castReceiverAppId = ' LOCAL001 ';
    expect(await initialize()).toBe(true);
    expect(mocks.setOptions).toHaveBeenCalledWith({ receiverApplicationId: 'LOCAL001', autoJoinPolicy: 'origin' });
  });

  it('does not load Google scripts or choose a receiver when no ID is configured', async () => {
    mocks.local.castReceiverAppId = ' '.repeat(3);
    mocks.server.castReceiverAppId = ' ';
    expect(await new GCastDestination().initialize()).toBe(false);
    expect(document.body.append).not.toHaveBeenCalled();
    expect(mocks.setOptions).not.toHaveBeenCalled();
  });

  it('does not initialize when casting is disabled', async () => {
    mocks.auth.preferences.cast.gCastEnabled = false;
    expect(await new GCastDestination().initialize()).toBe(false);
    expect(document.body.append).not.toHaveBeenCalled();
    expect(mocks.setOptions).not.toHaveBeenCalled();
  });

  it('allows retry when the receiver reports a photo error before the send acknowledgement', async () => {
    mocks.local.castReceiverAppId = 'SERVER01';
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const destination = new GCastDestination();
    const initialized = destination.initialize();
    Reflect.get(globalThis, '__onGCastApiAvailable')(true);
    await initialized;

    let onPhotoMessage: (namespace: string, message: string) => void = () => {};
    const session = {
      appId: 'SERVER01',
      receiver: { friendlyName: 'TV' },
      addMessageListener: (_namespace: string, listener: typeof onPhotoMessage) => (onPhotoMessage = listener),
      sendMessage: vi.fn((namespace: string, message: { requestId: number }, resolve: () => void) => {
        onPhotoMessage(namespace, JSON.stringify({ type: 'PHOTO_ERROR', requestId: message.requestId }));
        resolve();
      }),
    };
    const onSession = mocks.addEventListener.mock.calls.find(([type]) => type === 'session')![1];
    onSession({ sessionState: 'started', session: { getSessionObj: () => session } });

    const source = { key: 'photo', url: 'https://immich.example/api/assets/photo/thumbnail', kind: 'photo' as const };
    await destination.loadMedia(source, { current: 'token' });
    await destination.loadMedia(source, { current: 'token' });
    expect(session.sendMessage).toHaveBeenCalledTimes(2);
  });
  it('retries a failed direct video once as HLS and preserves its media identity', async () => {
    mocks.local.castReceiverAppId = 'SERVER01';
    const destination = new GCastDestination();
    const initialized = destination.initialize();
    Reflect.get(globalThis, '__onGCastApiAvailable')(true);
    await initialized;
    const session = {
      appId: 'SERVER01',
      receiver: { friendlyName: 'TV' },
      addMessageListener: vi.fn(),
      queueLoad: vi.fn((_request, _resolve, reject) => reject({ code: 'LOAD_FAILED' })),
    };
    const onSession = mocks.addEventListener.mock.calls.find(([type]) => type === 'session')![1];
    onSession({ sessionState: 'started', session: { getSessionObj: () => session } });
    await expect(
      destination.loadMedia(
        {
          key: 'video',
          url: 'https://immich.example/api/assets/video/video/playback',
          contentType: 'video/mp4',
        },
        { current: 'token' },
      ),
    ).rejects.toThrow('LOAD_FAILED');
    expect(session.queueLoad).toHaveBeenCalledTimes(2);
    const [direct, hls] = session.queueLoad.mock.calls.map(([request]) => request.items[0].media);
    expect(direct.contentType).toBe('video/mp4');
    expect(hls.contentId).toBe(direct.contentId);
    expect(hls.contentType).toBe('application/vnd.apple.mpegurl');
    expect(hls.contentUrl).toBe('https://immich.example/api/assets/video/video/stream/main.m3u8?sessionKey=token');
  });
  it('keeps compatible videos direct and resumes at the last position after a playback error', async () => {
    mocks.local.castReceiverAppId = 'SERVER01';
    const destination = new GCastDestination();
    const initialized = destination.initialize();
    Reflect.get(globalThis, '__onGCastApiAvailable')(true);
    await initialized;
    const media = { playerState: 'PLAYING', currentTime: 42, idleReason: '', addUpdateListener: vi.fn() };
    const hlsMedia = { ...media, addUpdateListener: vi.fn() };
    const session = {
      appId: 'SERVER01',
      receiver: { friendlyName: 'TV' },
      addMessageListener: vi.fn(),
      queueLoad: vi
        .fn()
        .mockImplementationOnce((_request, resolve) => resolve(media))
        .mockImplementationOnce((_request, resolve) => resolve(hlsMedia)),
    };
    const onSession = mocks.addEventListener.mock.calls.find(([type]) => type === 'session')![1];
    onSession({ sessionState: 'started', session: { getSessionObj: () => session } });
    await destination.loadMedia(
      { key: 'video', url: 'https://immich.example/api/assets/video/video/playback', contentType: 'video/mp4' },
      { current: 'token' },
    );
    const onUpdate = media.addUpdateListener.mock.calls[0][0];
    onUpdate(true);
    expect(session.queueLoad).toHaveBeenCalledTimes(1);
    media.playerState = 'IDLE';
    media.idleReason = 'ERROR';
    onUpdate(true);
    // A second error from the old player must not undo the fallback's loading state.
    onUpdate(true);
    expect(destination.castState).toBe('BUFFERING');
    await Promise.resolve();
    expect(session.queueLoad).toHaveBeenCalledTimes(2);
    expect(session.queueLoad.mock.calls[1][0].items[0].startTime).toBe(42);
    expect(session.queueLoad.mock.calls[1][0].items[0].media.contentType).toBe('application/vnd.apple.mpegurl');
  });

  describe('photos adjacent to a video', () => {
    const photo = (id: string) => ({
      key: id,
      url: `https://immich.example/api/assets/${id}/thumbnail`,
      kind: 'photo' as const,
    });
    const video = {
      key: 'video',
      url: 'https://immich.example/api/assets/video/video/playback',
      contentType: 'video/mp4',
    };

    const connect = async (queueLoad: (request: unknown, resolve: (media: unknown) => void) => void) => {
      mocks.local.castReceiverAppId = 'SERVER01';
      const destination = new GCastDestination();
      const initialized = destination.initialize();
      Reflect.get(globalThis, '__onGCastApiAvailable')(true);
      await initialized;
      const session = {
        appId: 'SERVER01',
        receiver: { friendlyName: 'TV' },
        addMessageListener: vi.fn(),
        queueLoad: vi.fn(queueLoad),
        sendMessage: vi.fn((_namespace: string, _message: unknown, resolve: () => void) => resolve()),
      };
      const onSession = mocks.addEventListener.mock.calls.find(([type]) => type === 'session')![1];
      onSession({ sessionState: 'started', session: { getSessionObj: () => session } });
      return { destination, session };
    };

    it('are preloaded, and updated without reloading the video', async () => {
      const { destination, session } = await connect((_request, resolve) => resolve({ addUpdateListener: vi.fn() }));

      await destination.loadMedia({ ...video, neighbors: { next: photo('b') } }, { current: 'video', next: 'b' });
      expect(session.sendMessage.mock.lastCall?.[1]).toEqual({
        type: 'PRELOAD_PHOTOS',
        previous: undefined,
        next: { url: 'https://immich.example/api/assets/b/thumbnail?sessionKey=b', fallbackUrl: undefined },
      });

      const updated = { ...video, neighbors: { previous: photo('a'), next: photo('b') } };
      await destination.loadMedia(updated, { current: 'video', previous: 'a', next: 'b' });
      await destination.loadMedia(updated, { current: 'video', previous: 'a', next: 'b' });
      expect(session.queueLoad).toHaveBeenCalledTimes(1);
      expect(session.sendMessage).toHaveBeenCalledTimes(2);
    });

    it('can be shown again while the video is still loading', async () => {
      const { destination, session } = await connect(() => {});

      await destination.loadMedia(photo('a'), { current: 'a' });
      void destination.loadMedia(video, { current: 'video' });
      await vi.waitFor(() => expect(session.queueLoad).toHaveBeenCalledTimes(1));
      await destination.loadMedia(photo('a'), { current: 'a' });

      expect(session.sendMessage).toHaveBeenCalledTimes(2);
    });
  });
});
