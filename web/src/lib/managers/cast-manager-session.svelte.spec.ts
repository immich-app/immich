import { castManager } from '#lib/managers/cast-manager.svelte.ts';
import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { Permission } from '@immich/sdk';
import { DateTime } from 'luxon';
import { afterEach, beforeEach, expect, vi } from 'vitest';

const connectedDestination = vi.hoisted(() => ({ loadMedia: vi.fn(), preloadPhotos: vi.fn() }));

vi.mock('#lib/utils/cast/gcast-destination.svelte.ts', () => ({
  GCastDestination: class {
    isConnected = true;
    initialize = () => Promise.resolve(true);
    prepareMedia = () => Promise.resolve();
    disconnect = () => {};
    loadMedia = connectedDestination.loadMedia;
    preloadPhotos = connectedDestination.preloadPhotos;
  },
}));

const now = DateTime.fromISO('2026-01-01T00:00:00Z');

const media = (assetId: string) => {
  const url = `https://immich.example/api/assets/${assetId}/thumbnail`;
  return { key: url, url };
};

const createdSession = (assetId: string, attempt: number, duration: number) => ({
  ...factory.session(),
  id: `session-${assetId}-${attempt}`,
  token: `token-${assetId}-${attempt}`,
  expiresAt: DateTime.now().plus({ seconds: duration }).toISO()!,
});

const castSessions = () => {
  const attempts = new Map<string, number>();
  return {
    createSession: ({ body }: { body: { assetId?: string; duration?: number } }) => {
      const assetId = body.assetId!;
      const attempt = (attempts.get(assetId) ?? 0) + 1;
      attempts.set(assetId, attempt);
      return { json: createdSession(assetId, attempt, body.duration!) };
    },
    deleteSession: () => ({ status: 204 }),
  };
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
  vi.setSystemTime(now.toJSDate());
  connectedDestination.loadMedia.mockReset();
  eventManager.emit('AuthLogout');
});

afterEach(() => {
  vi.useRealTimers();
});

test('casts media with a session that can only view that asset', async ({ api }) => {
  api.on(castSessions());

  await castManager.loadMedia(media('a'));

  expect(api.createSession).toHaveBeenCalledWith({
    body: {
      duration: 900,
      deviceOS: 'Google Cast',
      deviceType: 'Cast',
      permissions: [Permission.AssetView],
      assetId: 'a',
    },
  });
  expect(connectedDestination.loadMedia).toHaveBeenCalledWith(
    media('a'),
    { current: 'token-a-1', previous: undefined, next: undefined },
    false,
  );
});

test('uses a separate session for each adjacent photo and reuses it when navigating', async ({ api }) => {
  api.on(castSessions());
  await castManager.loadMedia({ ...media('b'), neighbors: { previous: media('a'), next: media('c') } });

  await castManager.loadMedia({ ...media('c'), neighbors: { previous: media('b'), next: media('d') } });

  expect(connectedDestination.loadMedia.mock.calls.map(([, sessionKeys]) => sessionKeys)).toEqual([
    { current: 'token-b-1', previous: 'token-a-1', next: 'token-c-1' },
    { current: 'token-c-1', previous: 'token-b-1', next: 'token-d-1' },
  ]);
  expect(api.createSession).toHaveBeenCalled();
  expect(api.createSession.calls).toHaveLength(4);
});

test('revokes a session once its asset is no longer cast or adjacent', async ({ api }) => {
  api.on(castSessions());
  await castManager.loadMedia({ ...media('b'), neighbors: { previous: media('a'), next: media('c') } });
  await castManager.loadMedia({ ...media('c'), neighbors: { previous: media('b') } });
  expect(api.createSession).toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(10_000);

  await vi.waitFor(() => expect(api.deleteSession).toHaveBeenCalledWith({ params: { id: 'session-a-1' } }));
  expect(api.deleteSession.calls).toHaveLength(1);
});

test('keeps sessions of nearby photos while navigating', async ({ api }) => {
  api.on(castSessions());
  await castManager.loadMedia(media('a'));
  await castManager.preloadPhotos([media('b'), media('c')]);
  expect(connectedDestination.preloadPhotos).toHaveBeenCalledWith([media('b'), media('c')], ['token-b-1', 'token-c-1']);

  await castManager.loadMedia(media('b'));
  await castManager.preloadPhotos([media('c')]);
  await vi.advanceTimersByTimeAsync(10_000);

  await vi.waitFor(() => expect(api.deleteSession).toHaveBeenCalledWith({ params: { id: 'session-a-1' } }));
  expect(api.deleteSession.calls).toHaveLength(1);
  expect(api.createSession).toHaveBeenCalled();
  expect(api.createSession.calls).toHaveLength(3);
});

test('revokes all sessions after disconnecting', async ({ api }) => {
  api.on(castSessions());
  await castManager.loadMedia({ ...media('a'), neighbors: { next: media('b') } });
  expect(api.createSession).toHaveBeenCalled();

  castManager.disconnect();
  await vi.advanceTimersByTimeAsync(10_000);

  await vi.waitFor(() => expect(api.deleteSession.calls).toHaveLength(2));
  expect(api.deleteSession).toHaveBeenCalledWith({ params: { id: 'session-a-1' } });
  expect(api.deleteSession).toHaveBeenCalledWith({ params: { id: 'session-b-1' } });
});

test('replaces a session that would expire before the media ends', async ({ api }) => {
  api.on(castSessions());
  await castManager.loadMedia({ ...media('a'), duration: 60 });
  vi.setSystemTime(now.plus({ minutes: 15 }).toJSDate());

  await castManager.loadMedia({ ...media('a'), duration: 60 });

  expect(api.createSession).toHaveBeenCalled();
  expect(api.createSession.calls).toHaveLength(2);
  expect(connectedDestination.loadMedia.mock.lastCall?.[1].current).toBe('token-a-2');
});

test('casts a photo without an adjacent photo it cannot get a session for', async ({ api }) => {
  const sessions = castSessions();
  api.on({
    ...sessions,
    createSession: (request: { body: { assetId?: string; duration?: number } }) =>
      request.body.assetId === 'b' ? { status: 400, json: { message: 'no access' } } : sessions.createSession(request),
  });

  await castManager.loadMedia({ ...media('a'), neighbors: { next: media('b') } });

  expect(api.createSession).toHaveBeenCalled();
  expect(connectedDestination.loadMedia.mock.lastCall?.[1]).toEqual({
    current: 'token-a-1',
    previous: undefined,
    next: undefined,
  });
});
