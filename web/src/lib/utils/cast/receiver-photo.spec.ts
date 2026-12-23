import { afterEach, describe, expect, it, vi } from 'vitest';

type PhotoMessage =
  | {
      type: 'SHOW_PHOTO';
      requestId: number;
      current: { url: string };
      previous?: { url: string };
      next?: { url: string };
    }
  | { type: 'PRELOAD_PHOTOS'; previous?: { url: string }; next?: { url: string }; nearby?: { url: string }[] }
  | { type: 'CLEAR_PHOTO' };

const importReceiver = () => import(/* @vite-ignore */ `../../../../static/cast/receiver.js?${crypto.randomUUID()}`);

const setupReceiver = async () => {
  document.body.innerHTML = `
    <div id="photos" hidden></div>
    <div id="player" hidden></div>
    <video id="video-player" hidden></video>
    <div id="brand"></div>
    <div id="spinner" hidden></div>
  `;
  let onMessage: (event: { senderId: string; data: PhotoMessage }) => void = () => {};
  let onLoad: (request: unknown) => unknown = () => {};
  const playerManager = {
    setMessageInterceptor: vi.fn((type: string, interceptor: typeof onLoad) => {
      if (type === 'LOAD') {
        onLoad = interceptor;
      }
    }),
    setMediaPlaybackInfoHandler: vi.fn(),
    addEventListener: vi.fn(),
    pause: vi.fn(),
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
      messages: { MessageType: { LOAD: 'LOAD', STOP: 'STOP', PRELOAD: 'PRELOAD' } },
    },
  });
  await importReceiver();

  const element = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
  return {
    playerManager,
    photos: element('#photos'),
    brand: element('#brand'),
    video: element<HTMLVideoElement>('#video-player'),
    send: (data: PhotoMessage) => onMessage({ senderId: 'sender', data }),
    playVideo: () => onLoad({ media: { contentType: 'video/mp4', contentId: '/api/assets/video/video/playback' } }),
  };
};

const signedUrl = (id: string, sessionKey = 'token') =>
  `https://immich.example/api/assets/${id}/thumbnail?sessionKey=${sessionKey}`;

const holdPlayingFrame = (video: HTMLVideoElement) => {
  Object.defineProperties(video, {
    readyState: { value: HTMLMediaElement.HAVE_ENOUGH_DATA },
    paused: { value: false },
  });
};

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

  it('keeps the last video frame on screen until the photo is ready', async () => {
    let finishDecoding = () => {};
    vi.spyOn(Image.prototype, 'decode').mockReturnValue(new Promise<void>((resolve) => (finishDecoding = resolve)));
    const { playerManager, photos, brand, video, send, playVideo } = await setupReceiver();
    playVideo();
    holdPlayingFrame(video);

    send({ type: 'SHOW_PHOTO', requestId: 1, current: { url: signedUrl('photo') } });

    expect(playerManager.pause).toHaveBeenCalledTimes(1);
    expect(playerManager.stop).not.toHaveBeenCalled();
    expect(video.hidden).toBe(false);
    expect(brand.hidden).toBe(true);

    finishDecoding();
    await vi.waitFor(() => expect(photos.hidden).toBe(false));
    expect(video.hidden).toBe(true);
    expect(brand.hidden).toBe(true);
    expect(playerManager.stop).toHaveBeenCalledTimes(1);
  });

  it('stops a video that has no frame yet without showing the splash screen', async () => {
    vi.spyOn(Image.prototype, 'decode').mockReturnValue(new Promise<void>(() => {}));
    const { playerManager, brand, send, playVideo } = await setupReceiver();
    playVideo();

    send({ type: 'SHOW_PHOTO', requestId: 1, current: { url: signedUrl('photo') } });

    expect(playerManager.stop).toHaveBeenCalledTimes(1);
    expect(brand.hidden).toBe(true);
  });

  it('leaves the video when the selected photo cannot be loaded', async () => {
    vi.spyOn(Image.prototype, 'decode').mockRejectedValue(new Error('not found'));
    const { playerManager, brand, video, send, playVideo } = await setupReceiver();
    playVideo();
    holdPlayingFrame(video);

    send({ type: 'SHOW_PHOTO', requestId: 1, current: { url: signedUrl('photo') } });

    await vi.waitFor(() => expect(video.hidden).toBe(true));
    expect(playerManager.stop).toHaveBeenCalledTimes(1);
    expect(brand.hidden).toBe(false);
  });

  it('prepares nearby photos one at a time after the selected photo and keeps them while navigating', async () => {
    const decodes = Array.from({ length: 8 }, () => Promise.withResolvers<void>());
    const decode = vi.spyOn(Image.prototype, 'decode');
    for (const { promise } of decodes) {
      decode.mockReturnValueOnce(promise);
    }
    const { photos, send } = await setupReceiver();
    const nearby = (...ids: string[]) =>
      send({ type: 'PRELOAD_PHOTOS', nearby: ids.map((id) => ({ url: signedUrl(id) })) });
    const show = (id: string) => send({ type: 'SHOW_PHOTO', requestId: 1, current: { url: signedUrl(id) } });
    show('4');
    nearby('5', '3', '6', '2', '7', '1');
    await Promise.resolve();
    expect(decode).toHaveBeenCalledTimes(1);
    for (const [index, { resolve }] of decodes.slice(0, 6).entries()) {
      resolve();
      await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(index + 2));
    }
    decodes[6].resolve();

    show('3');
    nearby('4', '2', '5', '1', '6', '0');
    await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(8));
    decodes[7].resolve();
    for (const id of ['6', '5', '4', '3', '2', '1', '0']) {
      show(id);
      await vi.waitFor(() => expect(photos.lastElementChild?.querySelector('img')?.src).toBe(signedUrl(id)));
    }
    expect(decode).toHaveBeenCalledTimes(8);
  });

  describe('sliding between photos', () => {
    const setupSlides = async () => {
      vi.spyOn(Image.prototype, 'decode').mockResolvedValue(undefined);
      const animate = vi.spyOn(Element.prototype, 'animate');
      const receiver = await setupReceiver();
      const show = async (id: string, neighbors: { previous?: string; next?: string } = {}) => {
        const { previous, next } = neighbors;
        receiver.send({
          type: 'SHOW_PHOTO',
          requestId: 1,
          current: { url: signedUrl(id) },
          previous: previous ? { url: signedUrl(previous) } : undefined,
          next: next ? { url: signedUrl(next) } : undefined,
        });
        await vi.waitFor(() => expect(currentPhoto(receiver.photos)).toBe(signedUrl(id)));
      };
      const settle = () => vi.waitFor(() => expect(receiver.photos.children).toHaveLength(1));
      const incomingStart = () => (animate.mock.lastCall?.[0] as Keyframe[] | undefined)?.[0].transform;
      return { ...receiver, animate, show, settle, incomingStart };
    };

    const currentPhoto = (photos: HTMLElement) => photos.lastElementChild?.querySelector('img')?.src;
    const fromRight = 'translate3d(100%, 0, 0)';
    const fromLeft = 'translate3d(-100%, 0, 0)';

    it('follows the navigation direction', async () => {
      const { animate, photos, show, settle, incomingStart } = await setupSlides();
      await show('b', { previous: 'a', next: 'c' });
      expect(animate).not.toHaveBeenCalled();

      await show('c', { previous: 'b', next: 'd' });
      expect(photos.children).toHaveLength(2);
      expect(incomingStart()).toBe(fromRight);
      await settle();

      await show('b', { previous: 'a', next: 'c' });
      expect(incomingStart()).toBe(fromLeft);
      await settle();
      expect(currentPhoto(photos)).toBe(signedUrl('b'));
    });

    it('keeps the direction when the adjacent photos arrive after the selection', async () => {
      const { animate, show, settle, incomingStart } = await setupSlides();
      await show('a', { next: 'b' });
      await show('b');
      await show('b', { previous: 'a', next: 'c' });
      expect(animate).toHaveBeenCalledTimes(2);
      await settle();

      await show('c');
      await show('d');
      expect(incomingStart()).toBe(fromRight);
      await show('c');
      expect(incomingStart()).toBe(fromLeft);
      await settle();
    });

    it('ends a running slide when another photo is selected', async () => {
      const { photos, show, settle } = await setupSlides();
      await show('a', { next: 'b' });
      await show('b', { previous: 'a', next: 'c' });
      await show('c', { previous: 'b' });

      expect(photos.children).toHaveLength(2);
      expect(photos.firstElementChild?.querySelector('img')?.src).toBe(signedUrl('b'));
      await settle();
      expect(currentPhoto(photos)).toBe(signedUrl('c'));
    });

    it('does not slide to a photo that is not adjacent or after a video', async () => {
      const { animate, photos, show, playVideo } = await setupSlides();
      await show('a', { next: 'b' });
      await show('z', { previous: 'y' });
      playVideo();
      expect(photos.hidden).toBe(true);
      await show('y', { next: 'z' });

      expect(animate).not.toHaveBeenCalled();
      expect(photos.children).toHaveLength(1);
    });
  });

  it('preloads adjacent photos during a video and reuses them after the session is renewed', async () => {
    const decode = vi.spyOn(Image.prototype, 'decode').mockResolvedValue(undefined);
    const { playerManager, photos, video, send, playVideo } = await setupReceiver();
    playVideo();

    send({
      type: 'PRELOAD_PHOTOS',
      previous: { url: signedUrl('previous') },
      next: { url: signedUrl('next') },
    });

    expect(decode).toHaveBeenCalledTimes(2);
    expect(video.hidden).toBe(false);
    expect(photos.hidden).toBe(true);
    expect(playerManager.stop).not.toHaveBeenCalled();

    send({ type: 'SHOW_PHOTO', requestId: 1, current: { url: signedUrl('next', 'renewed') } });
    await vi.waitFor(() => expect(photos.hidden).toBe(false));
    expect(decode).toHaveBeenCalledTimes(2);
  });
});
