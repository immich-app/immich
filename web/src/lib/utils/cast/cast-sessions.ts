import { executeMutation } from '#lib/queries/client.ts';
import { createSessionMutation, deleteCastSessionMutation } from '#lib/queries/session.query.ts';
import { Permission, type SessionCreateResponseDto } from '@immich/sdk';
import { DateTime, Duration } from 'luxon';

const SESSION_MARGIN = Duration.fromObject({ minutes: 15 });
const REQUEST_MARGIN = Duration.fromObject({ seconds: 10 });
const RECEIVER_CLEANUP_PERIOD = Duration.fromObject({ seconds: 10 });

const createCastSession = async (assetId: string, mediaDuration: number): Promise<SessionCreateResponseDto> => {
  const session = await executeMutation(createSessionMutation, [
    {
      sessionCreateDto: {
        duration: Math.ceil(mediaDuration) + SESSION_MARGIN.as('seconds'),
        deviceOS: 'Google Cast',
        deviceType: 'Cast',
        permissions: [Permission.AssetView],
        assetId,
      },
    },
  ]);
  if (!session) {
    throw new Error('Unable to create Cast session');
  }
  return session;
};

const outlasts = (session: SessionCreateResponseDto, mediaDuration: number) =>
  !!session.expiresAt &&
  DateTime.fromISO(session.expiresAt) > DateTime.now().plus(REQUEST_MARGIN).plus({ seconds: mediaDuration });

export class CastSessions {
  #sessions = new Map<string, Promise<SessionCreateResponseDto>>();
  #revocations = new Set<ReturnType<typeof setTimeout>>();

  async getToken(assetId: string, mediaDuration = 0): Promise<string> {
    const existing = this.#sessions.get(assetId);
    if (existing) {
      const session = await existing;
      if (outlasts(session, mediaDuration)) {
        return session.token;
      }
      this.#forget(assetId, existing);
      return this.getToken(assetId, mediaDuration);
    }

    const created = createCastSession(assetId, mediaDuration);
    this.#sessions.set(assetId, created);
    try {
      const session = await created;
      return session.token;
    } catch (error) {
      this.#forget(assetId, created);
      throw error;
    }
  }

  revokeExcept(assetIds: string[]): void {
    for (const [assetId, session] of this.#sessions) {
      if (assetIds.includes(assetId)) {
        continue;
      }
      this.#sessions.delete(assetId);
      this.#revokeAfterCleanup(session);
    }
  }

  clear(): void {
    this.#sessions.clear();
    for (const revocation of this.#revocations) {
      clearTimeout(revocation);
    }
    this.#revocations.clear();
  }

  #forget(assetId: string, session: Promise<SessionCreateResponseDto>) {
    if (this.#sessions.get(assetId) === session) {
      this.#sessions.delete(assetId);
    }
  }

  #revokeAfterCleanup(session: Promise<SessionCreateResponseDto>) {
    const revocation = setTimeout(() => {
      this.#revocations.delete(revocation);
      void session.then(({ id }) => executeMutation(deleteCastSessionMutation, [{ id }])).catch(() => {});
    }, RECEIVER_CLEANUP_PERIOD.toMillis());
    this.#revocations.add(revocation);
  }
}
