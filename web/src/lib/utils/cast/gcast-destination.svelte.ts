import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import {
  CastDestinationType,
  CastState,
  type CastMediaSource,
  type CastSessionKeys,
  type ICastDestination,
} from '#lib/managers/cast-manager.svelte.ts';
import { userPreferencesManager } from '#lib/managers/user-preferences-manager.svelte.ts';
import { readPreloadedQuery } from '#lib/queries/client.ts';
import { getServerConfigQuery } from '#lib/queries/server-info.query.ts';
import { getCastHlsUrl, withCastSession } from '#lib/utils/cast/cast-url.ts';
import {
  PHOTO_NAMESPACE,
  createNearbyMessage,
  createPhotoMessage,
  createPreloadMessage,
  isPhotoReceiver,
} from '#lib/utils/cast/photo-message.ts';
import 'chromecast-caf-sender';
import { Duration } from 'luxon';

const FRAMEWORK_LINK = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';

export class GCastDestination implements ICastDestination {
  private get customReceiverAppId(): string | undefined {
    return (
      userPreferencesManager.castReceiverAppId.trim() ||
      readPreloadedQuery(getServerConfigQuery()).castReceiverAppId.trim() ||
      undefined
    );
  }
  type = CastDestinationType.GCAST;
  isAvailable = $state<boolean>(false);
  isConnected = $state<boolean>(false);
  currentTime = $state<number | null>(null);
  duration = $state<number | null>(null);
  castState = $state<CastState>(CastState.IDLE);
  receiverName = $state<string | null>(null);
  volumeLevel = $state<number | null>(null);
  isMuted = $state<boolean | null>(null);

  private remotePlayer: cast.framework.RemotePlayer | null = null;
  private remotePlayerController: cast.framework.RemotePlayerController | null = null;
  private session: chrome.cast.Session | null = null;
  private currentMedia: chrome.cast.media.Media | null = null;
  private loadedUrl: string | null = null;
  private loadedPhotoSignature: string | null = null;
  private photoRequestId = 0;
  private videoSelection: {
    source: CastMediaSource;
    token: string;
    contentType: string;
    hls: boolean;
    loading: boolean;
    position: number;
  } | null = null;
  // MIME lookups do not participate in Svelte reactivity.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  private contentTypes = new Map<string, Promise<string>>();

  private onPhotoMessage = (_namespace: string, message: string) => {
    try {
      const response = JSON.parse(message) as {
        type?: string;
        requestId?: number;
      };
      if (response.requestId !== this.photoRequestId) {
        return;
      }
      if (response.type === 'PHOTO_ERROR') {
        this.loadedUrl = null;
        this.loadedPhotoSignature = null;
        console.error('Google Cast: receiver failed to load photo');
      }
    } catch {
      // Ignore messages not using the photo protocol.
    }
  };

  async initialize(): Promise<boolean> {
    if (!authManager.authenticated || !authManager.preferences.cast.gCastEnabled) {
      this.isAvailable = false;
      return false;
    }

    const receiverAppId = this.customReceiverAppId;
    if (!receiverAppId) {
      this.isAvailable = false;
      return false;
    }

    // this is a really messy way since google does a pseudo-callbak
    // in the form of a global window event. We will give Chrome 3 seconds to respond
    // or we will mark the destination as unavailable

    const callbackPromise: Promise<boolean> = new Promise((resolve) => {
      // check if the cast framework is already loaded
      if (this.isAvailable) {
        resolve(true);
        return;
      }

      // eslint-disable-next-line unicorn/no-global-object-property-assignment
      window['__onGCastApiAvailable'] = (isAvailable: boolean) => {
        resolve(isAvailable);
      };

      if (!document.querySelector(`script[src="${CSS.escape(FRAMEWORK_LINK)}"]`)) {
        const script = document.createElement('script');
        script.src = FRAMEWORK_LINK;
        document.body.append(script);
      }
    });

    const timeoutPromise: Promise<boolean> = new Promise((resolve) => {
      setTimeout(
        () => {
          resolve(false);
        },
        Duration.fromObject({ seconds: 3 }).toMillis(),
      );
    });

    this.isAvailable = await Promise.race([callbackPromise, timeoutPromise]);

    if (!this.isAvailable) {
      return false;
    }

    const castContext = cast.framework.CastContext.getInstance();
    this.remotePlayer = new cast.framework.RemotePlayer();

    castContext.setOptions({
      receiverApplicationId: receiverAppId,
      autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED,
    });

    castContext.addEventListener(cast.framework.CastContextEventType.SESSION_STATE_CHANGED, (event) =>
      this.onSessionStateChanged(event),
    );

    castContext.addEventListener(cast.framework.CastContextEventType.CAST_STATE_CHANGED, (event) =>
      this.onCastStateChanged(event),
    );

    this.remotePlayerController = new cast.framework.RemotePlayerController(this.remotePlayer);
    this.remotePlayerController.addEventListener(cast.framework.RemotePlayerEventType.ANY_CHANGE, (event) =>
      this.onRemotePlayerChange(event),
    );

    return true;
  }

  prepareMedia(source: CastMediaSource): Promise<string> {
    if (source.contentType) {
      return Promise.resolve(source.contentType);
    }

    if (source.kind === 'photo') {
      // The custom receiver decodes the image itself and falls back to the thumbnail if preview loading fails.
      return Promise.resolve('image/*');
    }

    const cached = this.contentTypes.get(source.key);
    if (cached) {
      return cached;
    }

    const lookup = fetch(source.url, { method: 'HEAD' }).then((response) => {
      const contentType = response.headers.get('content-type')?.split(';', 1)[0];
      if (!response.ok || !contentType) {
        throw new Error(`Unable to resolve Cast media type (${response.status})`);
      }
      return contentType;
    });
    this.contentTypes.set(source.key, lookup);
    if (this.contentTypes.size > 256) {
      this.contentTypes.delete(this.contentTypes.keys().next().value!);
    }
    void lookup.catch(() => this.contentTypes.delete(source.key));
    return lookup;
  }

  async loadMedia(source: CastMediaSource, sessionKeys: CastSessionKeys, reload: boolean = false): Promise<boolean> {
    if (!this.isAvailable || !this.isConnected || !this.session) {
      throw new Error('Google Cast session is unavailable');
    }

    const activeSession = this.session;
    if (!isPhotoReceiver(activeSession.appId, this.customReceiverAppId)) {
      throw new Error('Google Cast session is not using the configured Immich receiver');
    }
    const photoSignature = [source.url, source.neighbors?.previous?.url, source.neighbors?.next?.url].join('|');
    if (this.loadedUrl === source.url && !reload) {
      if (!source.neighbors || this.loadedPhotoSignature === photoSignature) {
        return false;
      }
      if (source.kind !== 'photo') {
        this.loadedPhotoSignature = photoSignature;
        this.preloadNeighbors(activeSession, source, sessionKeys);
        return false;
      }
    }

    this.videoSelection = null;
    const contentType = await this.prepareMedia(source);
    if (this.session !== activeSession || !this.isConnected) {
      return false;
    }

    if (contentType.startsWith('image/')) {
      const requestId = ++this.photoRequestId;
      // PHOTO_ERROR can arrive before the transport acknowledges sendMessage.
      // Record the selection first so an error cannot be overwritten by that acknowledgement.
      this.currentMedia = null;
      this.loadedUrl = source.url;
      this.loadedPhotoSignature = photoSignature;
      try {
        await this.sendPhotoMessage(activeSession, createPhotoMessage(source, sessionKeys, requestId));
      } catch (error) {
        if (this.session === activeSession && this.photoRequestId === requestId) {
          this.loadedUrl = null;
          this.loadedPhotoSignature = null;
        }
        throw error;
      }
      return true;
    }

    const selection = { source, token: sessionKeys.current, contentType, hls: false, loading: true, position: 0 };
    this.videoSelection = selection;
    this.loadedUrl = null;
    this.loadedPhotoSignature = photoSignature;
    const loading = this.loadVideo(selection, activeSession);
    this.preloadNeighbors(activeSession, source, sessionKeys);
    await loading;
    return true;
  }

  private sendPhotoMessage(session: chrome.cast.Session, message: object): Promise<void> {
    return new Promise((resolve, reject) => {
      session.sendMessage(PHOTO_NAMESPACE, message, resolve, (error) =>
        reject(new Error(`Google Cast photo request failed: ${error.code}`)),
      );
    });
  }

  private preloadNeighbors(session: chrome.cast.Session, source: CastMediaSource, sessionKeys: CastSessionKeys): void {
    const message = createPreloadMessage(source, sessionKeys);
    if (message.previous || message.next) {
      this.sendPreload(session, message);
    }
  }

  preloadPhotos(photos: CastMediaSource[], sessionKeys: (string | undefined)[]): void {
    const message = createNearbyMessage(photos, sessionKeys);
    if (this.session && this.isConnected && message.nearby.length > 0) {
      this.sendPreload(this.session, message);
    }
  }

  private sendPreload(session: chrome.cast.Session, message: object): void {
    void this.sendPhotoMessage(session, message).catch((error: unknown) =>
      console.warn('Google Cast: unable to preload adjacent photos', error),
    );
  }

  private async loadVideo(
    selection: NonNullable<GCastDestination['videoSelection']>,
    session: chrome.cast.Session,
  ): Promise<void> {
    selection.loading = true;
    this.castState = CastState.BUFFERING;
    const originalUrl = withCastSession(selection.source.url, selection.token);
    const hlsUrl = getCastHlsUrl(originalUrl);
    const mediaInfo = new chrome.cast.media.MediaInfo(
      originalUrl,
      selection.hls ? 'application/vnd.apple.mpegurl' : selection.contentType,
    );
    // contentUrl is supported by Cast but missing from the community typings.
    Object.assign(mediaInfo, { contentUrl: selection.hls ? hlsUrl : originalUrl });
    mediaInfo.customData = { immichLoop: true };
    const queueItem = new chrome.cast.media.QueueItem(mediaInfo);
    const request = new chrome.cast.media.QueueLoadRequest([queueItem]);
    request.repeatMode = chrome.cast.media.RepeatMode.SINGLE;
    queueItem.startTime = selection.position;

    try {
      const media = await new Promise<chrome.cast.media.Media>((resolve, reject) => {
        session.queueLoad(request, resolve, (error) => reject(new Error(`Google Cast load failed: ${error.code}`)));
      });
      if (this.videoSelection !== selection || this.session !== session || !this.isConnected) {
        return;
      }
      selection.loading = false;
      this.currentMedia = media;
      this.loadedUrl = selection.source.url;
      media.addUpdateListener(() => {
        if (
          this.videoSelection !== selection ||
          this.session !== session ||
          !this.isConnected ||
          selection.loading ||
          this.currentMedia !== media
        ) {
          return;
        }
        if (media.playerState !== chrome.cast.media.PlayerState.IDLE) {
          selection.position = media.currentTime;
        }
        if (
          media.playerState === chrome.cast.media.PlayerState.IDLE &&
          media.idleReason === chrome.cast.media.IdleReason.ERROR &&
          !selection.hls &&
          hlsUrl
        ) {
          selection.hls = true;
          void this.loadVideo(selection, session).catch((error: unknown) =>
            console.error('Google Cast HLS failed', error),
          );
        } else if (media.playerState === chrome.cast.media.PlayerState.IDLE) {
          this.castState = CastState.IDLE;
        }
      });
    } catch (error) {
      if (this.videoSelection !== selection || this.session !== session || !this.isConnected) {
        return;
      }
      if (selection.hls || !hlsUrl) {
        selection.loading = false;
        this.castState = CastState.IDLE;
        this.loadedUrl = null;
        throw error;
      }
      selection.hls = true;
      await this.loadVideo(selection, session);
    }
  }

  ///
  /// Remote Player Controls
  ///

  play(): void {
    if (!this.currentMedia) {
      return;
    }

    const playRequest = new chrome.cast.media.PlayRequest();

    this.currentMedia.play(playRequest, () => {}, this.onError.bind(this));
  }

  pause(): void {
    if (!this.currentMedia) {
      return;
    }

    const pauseRequest = new chrome.cast.media.PauseRequest();

    this.currentMedia.pause(pauseRequest, () => {}, this.onError.bind(this));
  }

  seekTo(time: number): void {
    if (!this.remotePlayer || !this.remotePlayerController) {
      return;
    }

    this.remotePlayer.currentTime = time;
    this.remotePlayerController.seek();
  }

  setVolume(level: number): void {
    if (!this.remotePlayer || !this.remotePlayerController) {
      return;
    }

    this.remotePlayer.volumeLevel = Math.min(1, Math.max(0, level));
    this.remotePlayerController.setVolumeLevel();
  }

  toggleMute(): void {
    if (!this.remotePlayer || !this.remotePlayerController) {
      return;
    }

    this.remotePlayer.isMuted = !this.remotePlayer.isMuted;
    this.remotePlayerController.muteOrUnmute();
  }

  disconnect(): void {
    this.videoSelection = null;
    if (this.session) {
      cast.framework.CastContext.getInstance().endCurrentSession(true);
    }
  }

  ///
  /// Google Cast Callbacks
  ///
  private onSessionStateChanged(event: cast.framework.SessionStateEventData) {
    switch (event.sessionState) {
      case cast.framework.SessionState.NO_SESSION:
      case cast.framework.SessionState.SESSION_ENDED: {
        if (this.session && isPhotoReceiver(this.session.appId, this.customReceiverAppId)) {
          this.session?.removeMessageListener(PHOTO_NAMESPACE, this.onPhotoMessage);
        }
        this.videoSelection = null;
        this.session = null;
        this.isConnected = false;
        this.currentMedia = null;
        this.loadedUrl = null;
        this.loadedPhotoSignature = null;
        break;
      }
      case cast.framework.SessionState.SESSION_RESUMED:
      case cast.framework.SessionState.SESSION_STARTED: {
        if (this.session && isPhotoReceiver(this.session.appId, this.customReceiverAppId)) {
          this.session?.removeMessageListener(PHOTO_NAMESPACE, this.onPhotoMessage);
        }
        const session = event.session.getSessionObj();
        if (!isPhotoReceiver(session.appId, this.customReceiverAppId)) {
          this.videoSelection = null;
          this.session = null;
          this.isConnected = false;
          return;
        }
        this.session = session;
        if (isPhotoReceiver(this.session.appId, this.customReceiverAppId)) {
          this.session.addMessageListener(PHOTO_NAMESPACE, this.onPhotoMessage);
        }
        this.isConnected = true;
        this.receiverName = this.session.receiver.friendlyName;
        this.volumeLevel = this.remotePlayer?.volumeLevel ?? null;
        this.isMuted = this.remotePlayer?.isMuted ?? null;
        this.currentMedia = this.session.media?.[0] ?? null;
        const contentId = this.currentMedia?.media?.contentId;
        if (contentId) {
          try {
            // eslint-disable-next-line svelte/prefer-svelte-reactivity
            const url = new URL(contentId);
            url.searchParams.delete('sessionKey');
            this.loadedUrl = url.href;
            this.castState = this.currentMedia!.playerState as unknown as CastState;
          } catch {
            this.loadedUrl = null;
          }
        }
        break;
      }
      case cast.framework.SessionState.SESSION_START_FAILED: {
        console.error('Google Cast failed to start session:', event.errorCode);
        break;
      }
      // no default
    }
  }

  private onCastStateChanged(event: cast.framework.CastStateEventData) {
    this.isConnected = event.castState === cast.framework.CastState.CONNECTED && !!this.session;
    this.receiverName = this.session?.receiver.friendlyName ?? null;

    if (event.castState === cast.framework.CastState.NOT_CONNECTED) {
      this.currentMedia = null;
      this.loadedUrl = null;
      this.loadedPhotoSignature = null;
    }
  }

  private onRemotePlayerChange(event: cast.framework.RemotePlayerChangedEvent) {
    switch (event.field) {
      case 'isConnected': {
        this.isConnected = event.value && !!this.session;
        break;
      }
      case 'remotePlayer': {
        this.remotePlayer = event.value;
        break;
      }
      case 'duration': {
        this.duration = event.value;
        break;
      }
      case 'currentTime': {
        this.currentTime = event.value;
        break;
      }
      case 'playerState': {
        if (
          event.value === CastState.IDLE &&
          this.videoSelection &&
          !this.videoSelection.hls &&
          !this.videoSelection.loading
        ) {
          // The media update listener decides whether this is an end or an error.
          return;
        }
        // An initial failure reports IDLE before queueLoad rejects. Keep the
        // viewer open while the load/fallback is still being prepared.
        this.castState =
          event.value === CastState.IDLE && this.videoSelection?.loading ? CastState.BUFFERING : event.value;
        break;
      }
      case 'volumeLevel': {
        this.volumeLevel = event.value;
        break;
      }
      case 'isMuted': {
        this.isMuted = event.value;
        break;
      }
    }
  }

  onError(error: chrome.cast.Error) {
    console.error('Google Cast Error:', error);
  }

  static async showCastDialog() {
    const context = cast.framework.CastContext.getInstance();
    try {
      await context.requestSession();
    } catch (error) {
      const code = typeof error === 'string' ? error : (error as { code?: string } | null)?.code;
      if (code === chrome.cast.ErrorCode.CANCEL) {
        return;
      }
      console.error('Google Cast: device picker failed', { error, castState: context.getCastState() });
      throw error;
    }
  }
}
