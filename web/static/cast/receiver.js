/* global cast */
// `cast` is provided by the Cast Application Framework receiver script in receiver.html.
import { HlsPlayback } from './hls-playback.js';
import { PhotoCache } from './photo-cache.js';

const NAMESPACE = 'urn:x-cast:app.immich.photos';
const SLIDE_TIMING = { duration: 350, easing: 'cubic-bezier(0.2, 0.6, 0.2, 1)' };
const MAX_PREPARED_FRAMES = 7;
const FORWARD = 1;
const BACKWARD = -1;
const photos = document.querySelector('#photos');
const player = document.querySelector('#player');
const video = document.querySelector('#video-player');
const brand = document.querySelector('#brand');
const spinner = document.querySelector('#spinner');
const cache = new PhotoCache();
const preparedFrames = new Map();
const context = cast.framework.CastReceiverContext.getInstance();
const playerManager = context.getPlayerManager();
const hls = new HlsPlayback();
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let selection = 0;
let selectedPhoto = null;
let displayedFrame = null;
let finishSlide = null;
let slideFinished = Promise.resolve();
let selectedFrame = Promise.resolve();
let nearbyPreload = 0;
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
  const url = mediaUrl(value?.url, serverOrigin);
  if (!url) {
    return null;
  }
  const key = new URL(url);
  key.searchParams.delete('sessionKey');
  return {
    key: key.href,
    url: url.href,
    origin: url.origin,
    fallbackUrl: mediaUrl(value.fallbackUrl, url.origin)?.href,
  };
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
  const cached = preparedFrames.get(item.key);
  if (cached) {
    preparedFrames.delete(item.key);
    preparedFrames.set(item.key, cached);
    return cached;
  }

  const prepared = cache.load(item.url, item.fallbackUrl).then(async (image) => {
    await slideFinished;
    return createPhotoFrame(image);
  });
  preparedFrames.set(item.key, prepared);
  while (preparedFrames.size > MAX_PREPARED_FRAMES) {
    preparedFrames.delete(preparedFrames.keys().next().value);
  }
  void prepared.catch(() => {
    if (preparedFrames.get(item.key) === prepared) {
      preparedFrames.delete(item.key);
    }
  });
  return prepared;
};

const preload = (value, serverOrigin) => {
  const adjacent = photo(value, serverOrigin);
  if (adjacent) {
    void preparePhoto(adjacent).catch(() => {});
  }
};

const preloadNearby = async (values) => {
  const thisPreload = ++nearbyPreload;
  const items = values.map((value) => photo(value)).filter(Boolean);
  for (const item of items) {
    if (preparedFrames.has(item.key)) {
      void preparePhoto(item);
    }
  }
  for (const item of items) {
    await selectedFrame.catch(() => {});
    if (thisPreload !== nearbyPreload) {
      return;
    }
    await preparePhoto(item).catch(() => {});
  }
};

const getDirection = (last, current, previous, next) => {
  if (!last) {
    return 0;
  }
  if (current.key === last.key) {
    return last.direction;
  }
  if (current.key === last.nextKey || previous?.key === last.key) {
    return FORWARD;
  }
  if (current.key === last.previousKey || next?.key === last.key) {
    return BACKWARD;
  }
  if (current.key === last.originKey) {
    return -last.direction;
  }
  const hasNeighbors = last.previousKey || last.nextKey;
  return hasNeighbors ? 0 : last.direction;
};

const selectPhoto = (current, previous, next) => {
  const last = selectedPhoto;
  selectedPhoto = {
    key: current.key,
    previousKey: previous?.key,
    nextKey: next?.key,
    originKey: current.key === last?.key ? last.originKey : last?.key,
    direction: getDirection(last, current, previous, next),
  };
  return selectedPhoto.direction;
};

const slide = (outgoing, incoming, direction) => {
  const center = 'translate3d(0, 0, 0)';
  const offset = (amount) => `translate3d(${amount * 100}%, 0, 0)`;
  photos.append(incoming);
  slideFinished = new Promise((resolve) => {
    const animations = [
      outgoing.animate([{ transform: center }, { transform: offset(-direction) }], SLIDE_TIMING),
      incoming.animate([{ transform: offset(direction) }, { transform: center }], SLIDE_TIMING),
    ];
    const finish = () => {
      if (finishSlide !== finish) {
        return;
      }
      finishSlide = null;
      for (const animation of animations) {
        animation.cancel();
      }
      outgoing.remove();
      resolve();
    };
    finishSlide = finish;
    animations[1].addEventListener('finish', finish);
  });
};

const displayFrame = (frame, direction) => {
  if (frame === displayedFrame && !photos.hidden) {
    return;
  }
  finishSlide?.();
  const outgoing = photos.hidden ? null : displayedFrame;
  displayedFrame = frame;
  if (outgoing && direction && !reducedMotion.matches) {
    slide(outgoing, frame, direction);
  } else {
    photos.replaceChildren(frame);
  }
};

const hidePhotos = () => {
  finishSlide?.();
  selectedPhoto = null;
  photos.hidden = true;
};

const hideSpinner = () => {
  clearTimeout(spinnerTimeout);
  spinner.hidden = true;
};

const holdVideoFrame = () => {
  if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
    playerManager.stop();
  } else if (!video.paused) {
    playerManager.pause();
  }
};

const stopVideo = () => {
  if (!video.hidden) {
    video.hidden = true;
    playerManager.stop();
  }
  hls.release();
};

const showLoading = (thisSelection) => {
  hideSpinner();
  const isVideoVisible = !video.hidden;
  if (isVideoVisible) {
    holdVideoFrame();
  }
  const isPhotoVisible = !photos.hidden && Boolean(photos.firstElementChild);
  const keepPreviousVisible = isVideoVisible || isPhotoVisible;
  brand.hidden = keepPreviousVisible;
  if (keepPreviousVisible) {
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
    hidePhotos();
    photos.replaceChildren();
    displayedFrame = null;
    brand.hidden = false;
    return;
  }
  if (message?.type === 'PRELOAD_PHOTOS') {
    preload(message.previous);
    preload(message.next);
    if (Array.isArray(message.nearby)) {
      void preloadNearby(message.nearby);
    }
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
  const direction = selectPhoto(current, previous, next);
  const thisSelection = ++selection;
  showLoading(thisSelection);
  selectedFrame = preparePhoto(current);
  void selectedFrame
    .then((frame) => {
      if (thisSelection !== selection) {
        return;
      }
      hideSpinner();
      displayFrame(frame, direction);
      photos.hidden = false;
      brand.hidden = true;
      stopVideo();
      preload(message.previous, current.origin);
      preload(message.next, current.origin);
      reply(event.senderId, 'PHOTO_READY', message.requestId);
    })
    .catch(() => {
      if (thisSelection !== selection) {
        return;
      }
      hideSpinner();
      stopVideo();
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
  hidePhotos();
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
