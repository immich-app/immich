import { UnauthorizedException } from '@nestjs/common';
import { Kysely } from 'kysely';
import { DateTime } from 'luxon';
import { randomBytes, randomUUID } from 'node:crypto';
import { SharedLinkType } from 'src/enum.js';
import { AlbumRepository } from 'src/repositories/album.repository.js';
import { CryptoRepository } from 'src/repositories/crypto.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { SharedLinkRepository } from 'src/repositories/shared-link.repository.js';
import { UserRepository } from 'src/repositories/user.repository.js';
import { DB } from 'src/schema/index.js';
import { AuthService } from 'src/services/auth.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

const setup = () => {
  const { sut, ctx } = newMediumService(AuthService, {
    database: defaultDatabase,
    real: [AlbumRepository, CryptoRepository, SharedLinkRepository, UserRepository],
    mock: [LoggingRepository],
  });
  return { sut, ctx };
};

type Context = ReturnType<typeof setup>['ctx'];

const newIndividualLink = async (ctx: Context, dto: { expiresAt?: Date | null; slug?: string } = {}) => {
  const { user } = await ctx.newUser();
  const key = randomBytes(50);
  const sharedLink = await ctx.get(SharedLinkRepository).create({
    key,
    type: SharedLinkType.Individual,
    userId: user.id,
    allowUpload: false,
    ...dto,
  });
  return { user, key, sharedLink };
};

const newAlbumLink = async (ctx: Context) => {
  const { user } = await ctx.newUser();
  const { album } = await ctx.newAlbum({ ownerId: user.id });
  const key = randomBytes(50);
  const sharedLink = await ctx.get(SharedLinkRepository).create({
    key,
    type: SharedLinkType.Album,
    userId: user.id,
    albumId: album.id,
    allowUpload: false,
  });
  return { user, album, key, sharedLink };
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe(SharedLinkRepository.name, () => {
  describe('getByKey', () => {
    it('should sign in with the owner and flags of the link', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const key = randomBytes(50);
      const { id } = await ctx.get(SharedLinkRepository).create({
        key,
        type: SharedLinkType.Individual,
        userId: user.id,
        allowUpload: true,
        allowDownload: false,
        showExif: false,
        password: 'link-password',
      });

      const auth = await sut.validateSharedLinkKey(key.toString('base64url'));

      expect(auth).toEqual({
        user: expect.objectContaining({ id: user.id, email: user.email }),
        sharedLink: expect.objectContaining({
          id,
          userId: user.id,
          albumId: null,
          expiresAt: null,
          allowUpload: true,
          allowDownload: false,
          showExif: false,
          password: 'link-password',
        }),
      });
    });

    it.each(['hex', 'base64url'] as const)('should accept the key in %s', async (encoding) => {
      const { sut, ctx } = setup();
      const { key, sharedLink } = await newIndividualLink(ctx);

      const auth = await sut.validateSharedLinkKey(key.toString(encoding));

      expect(auth.sharedLink?.id).toBe(sharedLink.id);
    });

    it('should resolve each of two links to its own owner', async () => {
      const { sut, ctx } = setup();
      const first = await newIndividualLink(ctx);
      const second = await newIndividualLink(ctx);

      const auth = await sut.validateSharedLinkKey(first.key.toString('base64url'));

      expect(auth).toEqual({
        user: expect.objectContaining({ id: first.user.id }),
        sharedLink: expect.objectContaining({ id: first.sharedLink.id }),
      });
      expect(auth.sharedLink?.id).not.toBe(second.sharedLink.id);
    });

    it('should refuse an unknown key', async () => {
      const { sut, ctx } = setup();
      await newIndividualLink(ctx);

      await expect(sut.validateSharedLinkKey(randomBytes(50).toString('base64url'))).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should sign in to an album link with the album', async () => {
      const { sut, ctx } = setup();
      const { user, album, key } = await newAlbumLink(ctx);

      const auth = await sut.validateSharedLinkKey(key.toString('base64url'));

      expect(auth).toEqual({
        user: expect.objectContaining({ id: user.id }),
        sharedLink: expect.objectContaining({ albumId: album.id }),
      });
    });

    it('should refuse an album link once its album is deleted', async () => {
      const { sut, ctx } = setup();
      const { user, key } = await newAlbumLink(ctx);
      await ctx.get(AlbumRepository).softDeleteAll(user.id);

      await expect(sut.validateSharedLinkKey(key.toString('base64url'))).rejects.toThrow(UnauthorizedException);
    });

    it('should sign in to an album link again after its album is restored', async () => {
      const { sut, ctx } = setup();
      const { user, album, key } = await newAlbumLink(ctx);
      await ctx.get(AlbumRepository).softDeleteAll(user.id);
      await ctx.get(AlbumRepository).restoreAll(user.id);

      const auth = await sut.validateSharedLinkKey(key.toString('base64url'));

      expect(auth.sharedLink?.albumId).toBe(album.id);
    });

    it.each([
      { name: 'no expiry', expiresAt: null },
      { name: 'a future expiry', expiresAt: DateTime.now().plus({ days: 1 }).toJSDate() },
    ])('should sign in to a link with $name', async ({ expiresAt }) => {
      const { sut, ctx } = setup();
      const { key, sharedLink } = await newIndividualLink(ctx, { expiresAt });

      const auth = await sut.validateSharedLinkKey(key.toString('base64url'));

      expect(auth.sharedLink?.id).toBe(sharedLink.id);
    });

    it('should refuse an expired link', async () => {
      const { sut, ctx } = setup();
      const { key } = await newIndividualLink(ctx, { expiresAt: DateTime.now().minus({ minutes: 1 }).toJSDate() });

      await expect(sut.validateSharedLinkKey(key.toString('base64url'))).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('getBySlug', () => {
    it('should sign in with the owner and flags of the link', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const slug = `holiday-${randomUUID()}`;
      const { id } = await ctx.get(SharedLinkRepository).create({
        key: randomBytes(50),
        type: SharedLinkType.Individual,
        userId: user.id,
        slug,
        allowUpload: true,
        allowDownload: false,
        showExif: false,
        password: 'link-password',
      });

      const auth = await sut.validateSharedLinkSlug(slug);

      expect(auth).toEqual({
        user: expect.objectContaining({ id: user.id }),
        sharedLink: expect.objectContaining({
          id,
          allowUpload: true,
          allowDownload: false,
          showExif: false,
          password: 'link-password',
        }),
      });
    });

    it('should refuse an unknown slug', async () => {
      const { sut, ctx } = setup();
      const slug = `holiday-${randomUUID()}`;
      await newIndividualLink(ctx, { slug });

      await expect(sut.validateSharedLinkSlug(`${slug}-2`)).rejects.toThrow(UnauthorizedException);
    });

    it('should refuse an expired link', async () => {
      const { sut, ctx } = setup();
      const slug = `holiday-${randomUUID()}`;
      await newIndividualLink(ctx, { slug, expiresAt: DateTime.now().minus({ minutes: 1 }).toJSDate() });

      await expect(sut.validateSharedLinkSlug(slug)).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('remove', () => {
    it('should stop the key and the slug from signing in', async () => {
      const { sut, ctx } = setup();
      const slug = `holiday-${randomUUID()}`;
      const { key, sharedLink } = await newIndividualLink(ctx, { slug });

      await ctx.get(SharedLinkRepository).remove(sharedLink.id);

      await expect(sut.validateSharedLinkKey(key.toString('base64url'))).rejects.toThrow(UnauthorizedException);
      await expect(sut.validateSharedLinkSlug(slug)).rejects.toThrow(UnauthorizedException);
    });

    it('should keep other links signing in', async () => {
      const { sut, ctx } = setup();
      const removed = await newIndividualLink(ctx);
      const kept = await newIndividualLink(ctx);

      await ctx.get(SharedLinkRepository).remove(removed.sharedLink.id);

      const auth = await sut.validateSharedLinkKey(kept.key.toString('base64url'));
      expect(auth.sharedLink?.id).toBe(kept.sharedLink.id);
    });
  });
});
