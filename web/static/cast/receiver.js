/* global cast */
// `cast` is provided by the Cast Application Framework receiver script in receiver.html.
import { HlsPlayback } from './hls-playback.js';
import { LocalPhotoStore } from './local-photo-store.js';
import { PhotoCache } from './photo-cache.js';

const NAMESPACE = 'urn:x-cast:app.immich.photos';
const photos = document.querySelector('#photos');
const player = document.querySelector('#player');
const video = document.querySelector('#video-player');
const brand = document.querySelector('#brand');
const spinner = document.querySelector('#spinner');
const cache = new PhotoCache();
const localPhotos = new LocalPhotoStore();
const preparedFrames = new Map();
const context = cast.framework.CastReceiverContext.getInstance();
const playerManager = context.getPlayerManager();
const hls = new HlsPlayback();
let selection = 0;
let spinnerTimeout;

const isServerProtocol = (url) => url.protocol === 'https:' || url.protocol === 'http:';

const mediaUrl = (value, serverOrigin) => {
  if (typeof value !== 'string') {
    return null;
  }
  try {
    const url = new URL(value);
    const isSameServer = serverOrigin ? url.origin === serverOrigin : isServerProtocol(url);
    return isSameServer && url.pathname.startsWith('/api/assets/') ? url : null;
  } catch {
    return null;
  }
};

const photo = (value, serverOrigin) => {
  if (typeof value?.localId === 'string') {
    const localUrl = localPhotos.get(value.localId);
    return localUrl ? { url: localUrl } : null;
  }
  const url = mediaUrl(value?.url, serverOrigin);
  if (!url) {
    return null;
  }
  return { url: url.href, origin: url.origin, fallbackUrl: mediaUrl(value.fallbackUrl, url.origin)?.href };
};

const reply = (senderId, type, requestId) => {
  context.sendCustomMessage(NAMESPACE, senderId, { type, requestId });
};

const createPhotoFrame = (image) => {
  const frame = document.createElement('div');
  frame.className = 'photo-frame';

  // drawImage prepares both the decoded image and its screen-sized pixels.
  // Keeping the canvas backing store in memory avoids decoding/scaling again
  // when the user selects an already-prepared adjacent photo.
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (context && image.naturalWidth > 0 && image.naturalHeight > 0) {
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const requestedWidth = Math.max(1, Math.round(window.innerWidth * pixelRatio));
    const requestedHeight = Math.max(1, Math.round(window.innerHeight * pixelRatio));
    const scale = Math.min(1, Math.sqrt((2560 * 1440) / (requestedWidth * requestedHeight)));
    canvas.width = Math.max(1, Math.round(requestedWidth * scale));
    canvas.height = Math.max(1, Math.round(requestedHeight * scale));
    const fit = Math.min(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
    const width = Math.round(image.naturalWidth * fit);
    const height = Math.round(image.naturalHeight * fit);
    try {
      context.fillStyle = '#000';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(
        image,
        Math.round((canvas.width - width) / 2),
        Math.round((canvas.height - height) / 2),
        width,
        height,
      );
      frame.append(canvas);
      return frame;
    } catch {
      // Fall back to the decoded image if the receiver cannot allocate a canvas.
    }
  }
  frame.append(image);
  return frame;
};

const preparePhoto = (item) => {
  const cached = preparedFrames.get(item.url);
  if (cached) {
    preparedFrames.delete(item.url);
    preparedFrames.set(item.url, cached);
    return cached;
  }

  const prepared = cache.load(item.url, item.fallbackUrl).then(createPhotoFrame);
  preparedFrames.set(item.url, prepared);
  while (preparedFrames.size > 3) {
    preparedFrames.delete(preparedFrames.keys().next().value);
  }
  void prepared.catch(() => {
    if (preparedFrames.get(item.url) === prepared) {
      preparedFrames.delete(item.url);
    }
  });
  return prepared;
};

const preload = (adjacent) => {
  if (adjacent) {
    void preparePhoto(adjacent).catch(() => {});
  }
};

const hideSpinner = () => {
  clearTimeout(spinnerTimeout);
  spinner.hidden = true;
};

const showLoading = (thisSelection) => {
  hideSpinner();
  if (!player.hidden || !video.hidden) {
    playerManager.stop();
    player.hidden = true;
    video.hidden = true;
  }
  const keepPhotoVisible = !photos.hidden && photos.firstElementChild;
  brand.hidden = Boolean(keepPhotoVisible);
  if (keepPhotoVisible) {
    spinnerTimeout = setTimeout(() => {
      if (thisSelection === selection) {
        spinner.hidden = false;
      }
    }, 180);
  }
};

context.addCustomMessageListener(NAMESPACE, (event) => {
  const message = event.data;
  if (message?.type === 'CLEAR_PHOTO') {
    hls.release();
    selection++;
    hideSpinner();
    video.loop = false;
    playerManager.stop();
    player.hidden = true;
    video.hidden = true;
    photos.replaceChildren();
    photos.hidden = true;
    brand.hidden = false;
    return;
  }
  if (message?.type === 'PHOTO_CHUNK') {
    localPhotos.add(message);
    return;
  }
  if (message?.type !== 'SHOW_PHOTO') {
    return;
  }

  const current = photo(message.current);
  if (!current) {
    reply(event.senderId, 'PHOTO_ERROR', message.requestId);
    return;
  }
  const previous = photo(message.previous, current.origin);
  const next = photo(message.next, current.origin);

  hls.release();
  const thisSelection = ++selection;
  showLoading(thisSelection);
  void preparePhoto(current)
    .then((frame) => {
      if (thisSelection !== selection) {
        return;
      }
      hideSpinner();
      if (photos.firstElementChild !== frame) {
        photos.replaceChildren(frame);
      }
      player.hidden = true;
      video.hidden = true;
      photos.hidden = false;
      brand.hidden = true;
      preload(previous);
      preload(next);
      reply(event.senderId, 'PHOTO_READY', message.requestId);
    })
    .catch(() => {
      if (thisSelection !== selection) {
        return;
      }
      hideSpinner();
      brand.hidden = !photos.hidden && Boolean(photos.firstElementChild);
      reply(event.senderId, 'PHOTO_ERROR', message.requestId);
    });
});

playerManager.setMessageInterceptor(cast.framework.messages.MessageType.LOAD, (request) => {
  hls.prepare(request.media);
  if (hls.active) {
    request.media.hlsSegmentFormat = cast.framework.messages.HlsSegmentFormat.FMP4;
    request.media.hlsVideoSegmentFormat = cast.framework.messages.HlsVideoSegmentFormat.FMP4;
  }
  selection++;
  hideSpinner();
  photos.hidden = true;
  brand.hidden = true;
  // The queue repeat mode is on QUEUE_LOAD, not on this per-item LOAD. The
  // sender marks its looping videos in MediaInfo.customData instead.
  video.loop = request.media?.customData?.immichLoop === true;
  video.hidden = false;
  player.hidden = true;
  return request;
});

// This receiver plays a single looping item. CAF otherwise routes PRELOAD
// through LOAD, which would release the session of the video still playing.
playerManager.setMessageInterceptor(cast.framework.messages.MessageType.PRELOAD, () => null);
playerManager.setMediaPlaybackInfoHandler((request, config) => hls.configure(request, config));
playerManager.setMessageInterceptor(cast.framework.messages.MessageType.STOP, (request) => {
  hls.release();
  return request;
});
playerManager.addEventListener(cast.framework.events.EventType.ERROR, () => hls.release());
context.addEventListener(cast.framework.system.EventType.SHUTDOWN, () => hls.release());
window.addEventListener('pagehide', () => hls.release());

context.start({ disableIdleTimeout: true, mediaElement: video, useShakaForHls: true });
