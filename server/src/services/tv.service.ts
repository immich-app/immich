import { Injectable, Logger } from '@nestjs/common';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';

// Server-side webOS TV control: the browser cannot talk to a TV directly
// (the TV rejects non-null WebSocket Origins), so the server pairs with the
// TV over SSAP (ws://host:3000) and launches an installed Immich app with
// the asset id. Client-keys are stored in the server config directory.

const KNOWN_APPS = ['com.cgbeaulieu.immichlite', 'com.immich.webos', 'com.seeky91.immichtv'];

interface TvKeyStore {
  [host: string]: string;
}

@Injectable()
export class TvService {
  private readonly logger = new Logger(TvService.name);
  private keys: TvKeyStore = {};

  private async loadKeys() {
    try {
      this.keys = JSON.parse(await fs.readFile(join(process.env.IMMICH_CONFIG_DIR ?? '/usr/src/app/config', 'tv-keys.json'), 'utf8'));
    } catch {
      this.keys = {};
    }
  }

  private async saveKeys() {
    try {
      await fs.writeFile(join(process.env.IMMICH_CONFIG_DIR ?? '/usr/src/app/config', 'tv-keys.json'), JSON.stringify(this.keys));
    } catch (error) {
      this.logger.warn(`Failed to persist TV client-keys: ${error}`);
    }
  }

  private async request(ws: WebSocket, id: number, uri: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return new Promise((resolve) => {
      const handler = (event: MessageEvent) => {
        const message = JSON.parse(event.data as string) as Record<string, unknown>;
        if (Number(message.id) === id) {
          ws.removeEventListener('message', handler);
          resolve(message);
        }
      };
      ws.addEventListener('message', handler);
      ws.send(JSON.stringify({ id, type: 'request', uri, payload }));
      setTimeout(() => {
        ws.removeEventListener('message', handler);
        resolve({});
      }, 5000);
    });
  }

  async launch(host: string, assetId: string): Promise<boolean> {
    await this.loadKeys();
    const ws = new WebSocket(`ws://${host}:3000/SSAP`);
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error('Could not connect to TV'));
    });
    await new Promise<void>((resolve, reject) => {
      const handler = (event: MessageEvent) => {
        const message = JSON.parse(event.data as string) as Record<string, unknown>;
        if (message.type === 'registered') {
          ws.removeEventListener('message', handler);
          const key = (message.payload as { 'client-key'?: string })?.['client-key'];
          if (key) {
            this.keys[host] = key;
            void this.saveKeys();
          }
          resolve();
        }
      };
      ws.addEventListener('message', handler);
      ws.send(
        JSON.stringify({
          id: 'register_0',
          type: 'register',
          payload: {
            forcePairing: false,
            pairingType: 'PROMPT',
            'client-key': this.keys[host] || 'xxx',
            manifest: {
              manifestVersion: 1,
              localizedAppNames: { '': 'Immich' },
              icons: {},
              permissions: ['LAUNCH', 'READ_INSTALLED_APPS'],
            },
          },
        }),
      );
      setTimeout(() => {
        ws.removeEventListener('message', handler);
        reject(new Error('Pairing timed out: accept the prompt on the TV and try again'));
      }, 30000);
    });
    const apps = await this.request(ws, 1, 'ssap://com.webos.applicationManager/listApps', {});
    const installed = ((apps.payload as { apps?: { id: string }[] })?.apps ?? []).map((a) => a.id);
    const appId = KNOWN_APPS.find((id) => installed.includes(id));
    if (!appId) {
      ws.close();
      throw new Error('No Immich app found on this TV');
    }
    const response = await this.request(ws, 2, 'ssap://system.launcher/launch', {
      id: appId,
      params: { assetId },
    });
    ws.close();
    return (response.payload as { returnValue?: boolean })?.returnValue === true;
  }
}