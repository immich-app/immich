import { Kysely } from 'kysely';
import { DateTime } from 'luxon';
import { CryptoRepository } from 'src/repositories/crypto.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { SessionRepository } from 'src/repositories/session.repository.js';
import { DB } from 'src/schema/index.js';
import { BaseService } from 'src/services/base.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { newUuid } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

const setup = () => {
  const { ctx } = newMediumService(BaseService, {
    database: defaultDatabase,
    real: [CryptoRepository],
    mock: [LoggingRepository],
  });
  return { ctx, sut: ctx.get(SessionRepository) };
};

const sessionIdsOf = async (sut: SessionRepository, userId: string) => {
  const sessions = await sut.getByUserId(userId);
  return sessions.map(({ id }) => id).toSorted();
};

const newOAuthIds = () => ({ sub: newUuid(), otherSub: newUuid(), sid1: newUuid(), sid2: newUuid() });

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe(SessionRepository.name, () => {
  describe('getByToken', () => {
    it('should resolve a session token to its user', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const token = ctx.get(CryptoRepository).hashSha256(newUuid());
      const { session } = await ctx.newSession({ userId: user.id, token });

      await expect(sut.getByToken(token)).resolves.toEqual(
        expect.objectContaining({ id: session.id, user: expect.objectContaining({ id: user.id }) }),
      );
    });

    it('should resolve a session that expires in the future', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const token = ctx.get(CryptoRepository).hashSha256(newUuid());
      const expiresAt = DateTime.now().plus({ days: 1 }).toJSDate();
      const { session } = await ctx.newSession({ userId: user.id, token, expiresAt });

      await expect(sut.getByToken(token)).resolves.toEqual(expect.objectContaining({ id: session.id }));
    });

    it('should not resolve an expired session', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const token = ctx.get(CryptoRepository).hashSha256(newUuid());
      const expiresAt = DateTime.now().minus({ minutes: 1 }).toJSDate();
      await ctx.newSession({ userId: user.id, token, expiresAt });

      await expect(sut.getByToken(token)).resolves.toBeUndefined();
    });

    it('should not resolve the user of a session of a deleted user', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser({ deletedAt: new Date() });
      const token = ctx.get(CryptoRepository).hashSha256(newUuid());
      await ctx.newSession({ userId: user.id, token });

      await expect(sut.getByToken(token)).resolves.toEqual(expect.objectContaining({ user: null }));
    });

    it('should not resolve an unknown token', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const crypto = ctx.get(CryptoRepository);
      await ctx.newSession({ userId: user.id, token: crypto.hashSha256(newUuid()) });

      await expect(sut.getByToken(crypto.hashSha256(newUuid()))).resolves.toBeUndefined();
    });
  });

  describe('invalidateAll', () => {
    it('should log out every other session of the user and keep the current one', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { user: otherUser } = await ctx.newUser();
      const { session: current } = await ctx.newSession({ userId: user.id });
      await ctx.newSession({ userId: user.id });
      await ctx.newSession({ userId: user.id });
      const { session: otherUserSession } = await ctx.newSession({ userId: otherUser.id });

      await sut.invalidateAll({ userId: user.id, excludeId: current.id });

      await expect(sessionIdsOf(sut, user.id)).resolves.toEqual([current.id]);
      await expect(sessionIdsOf(sut, otherUser.id)).resolves.toEqual([otherUserSession.id]);
    });

    it('should log out every session of the user without a current one', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { user: otherUser } = await ctx.newUser();
      await ctx.newSession({ userId: user.id });
      await ctx.newSession({ userId: user.id });
      const { session: otherUserSession } = await ctx.newSession({ userId: otherUser.id });

      await sut.invalidateAll({ userId: user.id });

      await expect(sessionIdsOf(sut, user.id)).resolves.toEqual([]);
      await expect(sessionIdsOf(sut, otherUser.id)).resolves.toEqual([otherUserSession.id]);
    });
  });

  describe('invalidateOAuth', () => {
    it('should log out only the sessions with the sid', async () => {
      const { ctx, sut } = setup();
      const { sub, sid1, sid2 } = newOAuthIds();
      const { user } = await ctx.newUser({ oauthId: sub });
      const { session: loggedOut } = await ctx.newSession({ userId: user.id, oauthSid: sid1 });
      const { session: kept } = await ctx.newSession({ userId: user.id, oauthSid: sid2 });

      await expect(sut.invalidateOAuth({ oauthSid: sid1 })).resolves.toEqual([loggedOut.id]);
      await expect(sessionIdsOf(sut, user.id)).resolves.toEqual([kept.id]);
    });

    it('should log out every session of the user with the sub', async () => {
      const { ctx, sut } = setup();
      const { sub, otherSub, sid1 } = newOAuthIds();
      const { user } = await ctx.newUser({ oauthId: sub });
      const { user: otherUser } = await ctx.newUser({ oauthId: otherSub });
      const { session: session1 } = await ctx.newSession({ userId: user.id, oauthSid: sid1 });
      const { session: session2 } = await ctx.newSession({ userId: user.id });
      const { session: otherUserSession } = await ctx.newSession({ userId: otherUser.id, oauthSid: sid1 });

      const deletedIds = await sut.invalidateOAuth({ oauthId: sub });

      expect(deletedIds.toSorted()).toEqual([session1.id, session2.id].toSorted());
      await expect(sessionIdsOf(sut, user.id)).resolves.toEqual([]);
      await expect(sessionIdsOf(sut, otherUser.id)).resolves.toEqual([otherUserSession.id]);
    });

    it('should log out only the sessions with both the sid and the sub', async () => {
      const { ctx, sut } = setup();
      const { sub, otherSub, sid1, sid2 } = newOAuthIds();
      const { user } = await ctx.newUser({ oauthId: sub });
      const { user: otherUser } = await ctx.newUser({ oauthId: otherSub });
      const { session: loggedOut } = await ctx.newSession({ userId: user.id, oauthSid: sid1 });
      const { session: otherSid } = await ctx.newSession({ userId: user.id, oauthSid: sid2 });
      const { session: otherUserSession } = await ctx.newSession({ userId: otherUser.id, oauthSid: sid1 });

      await expect(sut.invalidateOAuth({ oauthSid: sid1, oauthId: sub })).resolves.toEqual([loggedOut.id]);
      await expect(sessionIdsOf(sut, user.id)).resolves.toEqual([otherSid.id]);
      await expect(sessionIdsOf(sut, otherUser.id)).resolves.toEqual([otherUserSession.id]);
    });
  });

  describe('lockAll', () => {
    it('should require the pin code again on every session of the user', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { user: otherUser } = await ctx.newUser();
      const pinExpiresAt = DateTime.now().plus({ minutes: 15 }).toJSDate();
      const { session: session1 } = await ctx.newSession({ userId: user.id, pinExpiresAt });
      const { session: session2 } = await ctx.newSession({ userId: user.id, pinExpiresAt });
      const { session: otherUserSession } = await ctx.newSession({ userId: otherUser.id, pinExpiresAt });

      await sut.lockAll(user.id);

      await expect(sut.get(session1.id)).resolves.toEqual(expect.objectContaining({ pinExpiresAt: null }));
      await expect(sut.get(session2.id)).resolves.toEqual(expect.objectContaining({ pinExpiresAt: null }));
      await expect(sut.get(otherUserSession.id)).resolves.toEqual(expect.objectContaining({ pinExpiresAt }));
    });
  });

  describe('cleanup', () => {
    it('should delete idle and expired sessions and keep recently used ones', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { session: idle } = await ctx.newSession({
        userId: user.id,
        updatedAt: DateTime.now().minus({ days: 91 }).toJSDate(),
      });
      const { session: expired } = await ctx.newSession({
        userId: user.id,
        expiresAt: DateTime.now().minus({ minutes: 1 }).toJSDate(),
      });
      const { session: usedYesterday } = await ctx.newSession({
        userId: user.id,
        updatedAt: DateTime.now().minus({ days: 1 }).toJSDate(),
      });
      const { session: notYetExpired } = await ctx.newSession({
        userId: user.id,
        expiresAt: DateTime.now().plus({ days: 1 }).toJSDate(),
      });

      const deleted = await sut.cleanup();

      expect(deleted.map(({ id }) => id)).toEqual(expect.arrayContaining([idle.id, expired.id]));
      await expect(sessionIdsOf(sut, user.id)).resolves.toEqual([usedYesterday.id, notYetExpired.id].toSorted());
    });
  });
});
