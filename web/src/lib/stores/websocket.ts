import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { resourceManager } from '#lib/managers/resource-manager.svelte.ts';
import { queryClient } from '#lib/queries/client.ts';
import { getMaintenanceStatusQuery } from '#lib/queries/maintenance.query.ts';
import { updateCachedPerson } from '#lib/queries/person.query.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import { Route } from '#lib/route.ts';
import { createEventEmitter } from '#lib/utils/eventemitter.ts';
import {
  MaintenanceAction,
  type AssetResponseDto,
  type MaintenanceStatusResponseDto,
  type NotificationDto,
  type ReleaseEventV1,
  type ServerVersionResponseDto,
  type SyncAssetEditV1,
  type SyncAssetV2,
} from '@immich/sdk';
import { isEqual } from 'lodash-es';
import { io, type Socket } from 'socket.io-client';
import { get, writable } from 'svelte/store';
import { page } from '$app/state';

interface AppRestartEvent {
  isMaintenanceMode: boolean;
}

export interface Events {
  on_upload_success: (asset: AssetResponseDto) => void;
  on_user_delete: (id: string) => void;
  on_asset_delete: (assetId: string) => void;
  on_asset_trash: (assetIds: string[]) => void;
  on_asset_update: (asset: AssetResponseDto) => void;
  on_asset_hidden: (assetId: string) => void;
  on_asset_restore: (assetIds: string[]) => void;
  on_asset_stack_update: (assetIds: string[]) => void;
  on_person_thumbnail: (personId: string) => void;
  on_server_version: (serverVersion: ServerVersionResponseDto) => void;
  on_config_update: () => void;
  on_new_release: (event: ReleaseEventV1) => void;
  on_session_delete: (sessionId: string) => void;
  on_notification: (notification: NotificationDto) => void;

  AppRestartV1: (event: AppRestartEvent) => void;

  MaintenanceStatusV1: (event: MaintenanceStatusResponseDto) => void;
  AssetEditReadyV2: (data: { asset: SyncAssetV2; edit: SyncAssetEditV1[] }) => void;
  ResourceEventV1: (event: { changed: string[]; deleted: string[]; correlationId?: string }) => void;
}

const websocket: Socket<Events> = io({
  path: '/api/socket.io',
  transports: ['websocket'],
  reconnection: true,
  forceNew: true,
  autoConnect: false,
});

export const websocketStore = {
  connected: writable<boolean>(false),
  serverVersion: writable<ServerVersionResponseDto>(),
  serverRestarting: writable<undefined | AppRestartEvent>(),
};

export const websocketEvents = createEventEmitter(websocket);

websocket
  .on('connect', () => {
    resourceManager.handleConnect();
    eventManager.emit('WebsocketConnect');
    websocketStore.connected.set(true);
  })
  .on('disconnect', (reason) => {
    resourceManager.handleDisconnect(reason);
    websocketStore.connected.set(false);
  })
  .on('ResourceEventV1', (event) => resourceManager.handleEvent(event))
  .on('on_server_version', (serverVersion) => {
    const previous = get(websocketStore.serverVersion);
    websocketStore.serverVersion.set(serverVersion);
    if (previous && !isEqual(previous, serverVersion)) {
      void queryClient.invalidateQueries({ queryKey: QueryKeys.server() });
    }
  })
  .on('on_config_update', () => {
    for (const queryKey of [
      QueryKeys.adminConfig(),
      QueryKeys.publicConfig(),
      QueryKeys.userConfig(),
      QueryKeys.serverConfig(),
    ]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  })
  .on('AppRestartV1', (mode) => websocketStore.serverRestarting.set(mode))
  .on('MaintenanceStatusV1', (status) => {
    queryClient.setQueryData(getMaintenanceStatusQuery().queryKey, status);

    if (status.action === MaintenanceAction.End) {
      websocketStore.serverRestarting.set({
        isMaintenanceMode: false,
      });
    }
  })
  .on('on_new_release', (event) => eventManager.emit('ReleaseEvent', event))
  .on('on_session_delete', () => eventManager.emit('SessionDelete'))
  .on('on_user_delete', (id) => {
    queryClient.removeQueries({ queryKey: QueryKeys.adminUser({ id }) });
    void queryClient.invalidateQueries({ queryKey: QueryKeys.adminUsers({ withDeleted: true }), exact: true });
    eventManager.emit('UserAdminDeleted', { id });
  })
  .on('on_asset_delete', (asset) => eventManager.emit('AssetsDelete', [asset]))
  .on('on_asset_trash', (assets) => eventManager.emit('AssetsDelete', assets))
  .on('on_asset_update', (asset) => eventManager.emit('AssetUpdate', asset))
  .on('on_person_thumbnail', (id) => {
    updateCachedPerson(id, (person) => ({ ...person, updatedAt: new Date().toISOString() }));
    eventManager.emit('PersonThumbnailReady', { id });
  })
  .on(
    'on_notification',
    () => void queryClient.invalidateQueries({ queryKey: QueryKeys.notifications({ unread: true }) }),
  )
  .on('connect_error', (e) => console.log('Websocket Connect Error', e));

export const openWebsocketConnection = () => {
  try {
    if (
      authManager.authenticated ||
      get(websocketStore.serverRestarting) ||
      page.url.pathname.startsWith(Route.maintenanceMode())
    ) {
      websocket.connect();
    }
  } catch (error) {
    console.log('Cannot connect to websocket', error);
  }
};

export const closeWebsocketConnection = () => {
  websocket.disconnect();
};

export const waitForWebsocketEvent = <T extends keyof Events>(
  event: T,
  predicate?: (...args: Parameters<Events[T]>) => boolean,
  timeout: number = 10_000,
): Promise<Parameters<Events[T]>> => {
  return new Promise((resolve, reject) => {
    // @ts-expect-error: The typings are weird on this?
    const cleanup = websocketEvents.on(event, (...args: Parameters<Events[T]>) => {
      if (predicate && !predicate(...args)) {
        return;
      }

      cleanup();
      clearTimeout(timer);
      resolve(args);
    });

    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timeout waiting for event: ${event}`));
    }, timeout);
  });
};
