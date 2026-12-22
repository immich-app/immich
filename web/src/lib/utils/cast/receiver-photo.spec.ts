import { afterEach, describe, expect, it, vi } from 'vitest';

type PhotoMessage =
  | {
      type: 'SHOW_PHOTO';
      requestId: number;
      current: { url: string };
      previous?: { url: string };
      next?: { url: string };
    }
  | { type: 'SHOW_PHOTO'; requestId: number; current: { localId: string } }
  | { type: 'PHOTO_CHUNK'; id: string; index: number; total: number; data: string }
  | { type: 'CLEAR_PHOTO' };

const importReceiver = () => import(/* @vite-ignore */ `../../../../static/cast/receiver.js?${crypto.randomUUID()}`);

describe('Cast receiver photo switching', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('switches immediately to a prepared adjacent photo without downloading or drawing it again', async () => {
    document.body.innerHTML = `
      <div id="photos" hidden></div>
      <div id="player" hidden></div>
      <video id="video-player" hidden></video>
      <div id="brand"></div>
      <div id="spinner" hidden></div>
    `;
    const decode = vi.spyOn(Image.prototype, 'decode').mockResolvedValue(undefined);
    vi.spyOn(Image.prototype, 'naturalWidth', 'get').mockReturnValue(1600);
    vi.spyOn(Image.prototype, 'naturalHeight', 'get').mockReturnValue(900);
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
      fillRect: vi.fn(),
      drawImage,
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext);

    let onMessage: (event: { senderId: string; data: PhotoMessage }) => void = () => {};
    const playerManager = {
      setMessageInterceptor: vi.fn(),
      setMediaPlaybackInfoHandler: vi.fn(),
      addEventListener: vi.fn(),
      stop: vi.fn(),
    };
    const context = {
      getPlayerManager: () => playerManager,
      addEventListener: vi.fn(),
      addCustomMessageListener: (_namespace: string, listener: typeof onMessage) => (onMessage = listener),
      sendCustomMessage: vi.fn(),
      start: vi.fn(),
    };
    vi.stubGlobal('cast', {
      framework: {
        CastReceiverContext: { getInstance: () => context },
        events: { EventType: { ERROR: 'ERROR' } },
        system: { EventType: { SHUTDOWN: 'SHUTDOWN' } },
        messages: {
          MessageType: { LOAD: 'LOAD', STOP: 'STOP', PRELOAD: 'PRELOAD' },
          RepeatMode: { REPEAT_SINGLE: 'REPEAT_SINGLE', REPEAT_OFF: 'REPEAT_OFF' },
        },
      },
    });
    await importReceiver();

    const photos = document.querySelector<HTMLElement>('#photos')!;
    const url = (id: string) => `https://immich.example/api/assets/${id}/thumbnail`;
    const show = (id: string, previous?: string, next?: string) =>
      onMessage({
        senderId: 'sender',
        data: {
          type: 'SHOW_PHOTO',
          requestId: 1,
          current: { url: url(id) },
          previous: previous ? { url: url(previous) } : undefined,
          next: next ? { url: url(next) } : undefined,
        },
      });

    for (const invalidUrl of [
      'https://[',
      '/api/assets/photo/thumbnail',
      'https://immich.example/api/server/config',
      'javascript:alert(1)',
    ]) {
      expect(() =>
        onMessage({
          senderId: 'sender',
          data: { type: 'SHOW_PHOTO', requestId: 0, current: { url: invalidUrl } },
        }),
      ).not.toThrow();
      expect(context.sendCustomMessage).toHaveBeenLastCalledWith('urn:x-cast:app.immich.photos', 'sender', {
        type: 'PHOTO_ERROR',
        requestId: 0,
      });
    }
    expect(decode).not.toHaveBeenCalled();

    show('middle', 'first', 'last');
    await vi.waitFor(() => expect(photos.querySelector('canvas')).toBeTruthy());
    expect(context.sendCustomMessage).toHaveBeenCalledWith('urn:x-cast:app.immich.photos', 'sender', {
      type: 'PHOTO_READY',
      requestId: 1,
    });
    await vi.waitFor(() => expect(drawImage).toHaveBeenCalledTimes(3));
    expect(drawImage.mock.calls.map(([image]) => (image as HTMLImageElement).src)).toEqual(
      expect.arrayContaining([
        expect.stringContaining(url('first')),
        expect.stringContaining(url('middle')),
        expect.stringContaining(url('last')),
      ]),
    );
    const middleFrame = photos.firstElementChild!;

    onMessage({
      senderId: 'sender',
      data: {
        type: 'SHOW_PHOTO',
        requestId: 2,
        current: { url: url('middle') },
        next: { url: 'https://other.example/api/assets/elsewhere/thumbnail' },
      },
    });
    await vi.waitFor(() =>
      expect(context.sendCustomMessage).toHaveBeenLastCalledWith('urn:x-cast:app.immich.photos', 'sender', {
        type: 'PHOTO_READY',
        requestId: 2,
      }),
    );
    expect(decode).toHaveBeenCalledTimes(3);
    const preparedCount = drawImage.mock.calls.length;

    show('last', 'middle');
    await vi.waitFor(() => expect(photos.firstElementChild).not.toBe(middleFrame));
    expect(photos.children).toHaveLength(1);
    expect(drawImage).toHaveBeenCalledTimes(preparedCount);
    expect(decode).toHaveBeenCalledTimes(3);

    onMessage({ senderId: 'sender', data: { type: 'CLEAR_PHOTO' } });
    expect(photos.hidden).toBe(true);
    expect(document.querySelector<HTMLElement>('#brand')!.hidden).toBe(false);

    show('middle', 'first', 'last');
    await vi.waitFor(() => expect(photos.firstElementChild).toBe(middleFrame));
    expect(photos.children).toHaveLength(1);

    show('first', undefined, 'middle');
    await vi.waitFor(() => expect(photos.firstElementChild).not.toBe(middleFrame));
    expect(photos.children).toHaveLength(1);
    expect(drawImage).toHaveBeenCalledTimes(preparedCount);
    expect(decode).toHaveBeenCalledTimes(3);

    const showLocal = (requestId: number) =>
      onMessage({ senderId: 'sender', data: { type: 'SHOW_PHOTO', requestId, current: { localId: 'phone' } } });
    showLocal(3);
    expect(context.sendCustomMessage).toHaveBeenLastCalledWith('urn:x-cast:app.immich.photos', 'sender', {
      type: 'PHOTO_ERROR',
      requestId: 3,
    });
    onMessage({
      senderId: 'sender',
      data: { type: 'PHOTO_CHUNK', id: 'phone', index: 0, total: 1, data: btoa('jpeg') },
    });
    showLocal(4);
    await vi.waitFor(() =>
      expect(context.sendCustomMessage).toHaveBeenLastCalledWith('urn:x-cast:app.immich.photos', 'sender', {
        type: 'PHOTO_READY',
        requestId: 4,
      }),
    );
    expect((drawImage.mock.lastCall![0] as HTMLImageElement).src).toMatch(/^blob:/);

    const video = document.querySelector<HTMLVideoElement>('#video-player')!;
    video.hidden = false;
    video.loop = true;
    onMessage({ senderId: 'sender', data: { type: 'CLEAR_PHOTO' } });
    expect(video.hidden).toBe(true);
    expect(video.loop).toBe(false);
    expect(playerManager.stop).toHaveBeenCalled();
  });

  it('loops video natively on the player media element when the sender repeats a single item', async () => {
    document.body.innerHTML = `
      <div id="photos" hidden></div>
      <div id="player" hidden></div>
      <video id="video-player" hidden></video>
      <div id="brand"></div>
      <div id="spinner" hidden></div>
    `;
    let onLoad: (request: unknown) => unknown = () => {};
    const playerManager = {
      setMessageInterceptor: vi.fn((type: string, interceptor: typeof onLoad) => {
        if (type === 'LOAD') {
          onLoad = interceptor;
        }
      }),
      setMediaPlaybackInfoHandler: vi.fn(),
      addEventListener: vi.fn(),
      stop: vi.fn(),
    };
    const context = {
      getPlayerManager: () => playerManager,
      addEventListener: vi.fn(),
      addCustomMessageListener: vi.fn(),
      sendCustomMessage: vi.fn(),
      start: vi.fn(),
    };
    vi.stubGlobal('cast', {
      framework: {
        CastReceiverContext: { getInstance: () => context },
        events: { EventType: { ERROR: 'ERROR' } },
        system: { EventType: { SHUTDOWN: 'SHUTDOWN' } },
        messages: {
          MessageType: { LOAD: 'LOAD', STOP: 'STOP', PRELOAD: 'PRELOAD' },
          RepeatMode: { REPEAT_SINGLE: 'REPEAT_SINGLE', REPEAT_OFF: 'REPEAT_OFF' },
        },
      },
    });
    await importReceiver();

    const mediaElement = document.querySelector<HTMLVideoElement>('#video-player')!;
    const player = document.querySelector<HTMLElement>('#player')!;
    expect(context.start).toHaveBeenCalledWith({ disableIdleTimeout: true, mediaElement, useShakaForHls: true });

    onLoad({
      media: { contentType: 'video/mp4', contentId: '/api/assets/1/video/playback', customData: { immichLoop: true } },
    });
    expect(mediaElement.loop).toBe(true);
    expect(mediaElement.hidden).toBe(false);
    expect(player.hidden).toBe(true);

    onLoad({
      media: { contentType: 'video/mp4', contentId: '/api/assets/2/video/playback' },
    });
    expect(mediaElement.loop).toBe(false);
    expect(mediaElement.hidden).toBe(false);
  });
});
