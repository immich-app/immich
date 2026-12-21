import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { CastDestinationType, CastState, type ICastDestination } from '#lib/managers/cast-manager.svelte.ts';

// A "TV app" destination: instead of streaming media to a Cast receiver,
// launch an Immich app installed on a TV with the asset id, and let the app
// open the photo in its own timeline. The launch goes to a user-configured
// proxy (POST /launch) that does the TV-specific pairing and launch, so
// neither the browser nor the server talks to the TV directly.

export interface TvDevice {
  host: string;
  name: string;
  proxyUrl: string;
}

const STORAGE_KEY = 'immich-tv-destinations';

function loadTvs(): TvDevice[] {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as TvDevice[];
  } catch {
    return [];
  }
}

export class TvAppDestination implements ICastDestination {
  type = CastDestinationType.TV_APP;
  isAvailable = $state<boolean>(false);
  isConnected = $state<boolean>(false);
  currentTime = $state<number | null>(null);
  duration = $state<number | null>(null);
  castState = $state<CastState>(CastState.IDLE);
  receiverName = $state<string | null>(null);

  tvs = $state<TvDevice[]>(loadTvs());
  private current: TvDevice | null = null;

  async initialize(): Promise<boolean> {
    this.isAvailable = authManager.authenticated && authManager.preferences.cast.gCastEnabled;
    return this.isAvailable;
  }

  saveTvs() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.tvs));
  }

  async addTv(host: string, proxyUrl: string): Promise<TvDevice> {
    const tv: TvDevice = { host, name: host, proxyUrl };
    if (!this.tvs.some((t) => t.host === host && t.proxyUrl === proxyUrl)) {
      this.tvs = [...this.tvs, tv];
      this.saveTvs();
    }
    return tv;
  }

  async selectTv(tv: TvDevice): Promise<void> {
    this.current = tv;
    this.receiverName = tv.name;
    this.isConnected = true;
  }

  async loadMedia(mediaUrl: string): Promise<void> {
    const assetId = /\/api\/assets\/([^/]+)\//.exec(new URL(mediaUrl).pathname)?.[1];
    if (!assetId || !this.current) {
      throw new Error('No TV selected');
    }
    const response = await fetch(`${this.current.proxyUrl.replace(/\/$/, '')}/launch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host: this.current.host, assetId }),
    });
    if (!response.ok) {
      throw new Error('TV did not launch the app');
    }
    this.castState = CastState.PLAYING;
  }

  play(): void {}
  pause(): void {}
  seekTo(): void {}

  async disconnect(): Promise<void> {
    this.current = null;
    this.isConnected = false;
    this.receiverName = null;
    this.castState = CastState.IDLE;
  }

  async removeTv(host: string): Promise<void> {
    if (this.current?.host === host) {
      await this.disconnect();
    }
    this.tvs = this.tvs.filter((t) => t.host !== host);
    this.saveTvs();
  }
}