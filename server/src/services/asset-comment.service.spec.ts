import { BadRequestException } from '@nestjs/common';
import { DatabaseLock, JobName } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { AssetCommentRepository } from 'src/repositories/asset-comment.repository.js';
import { DatabaseRepository } from 'src/repositories/database.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { ResourceRepository } from 'src/repositories/resource.repository.js';
import { AssetCommentService } from 'src/services/asset-comment.service.js';
import { factory, newUuid } from 'test/small.factory.js';
import { automock, getMocks } from 'test/utils.js';

const makeUser = (id: string) => ({
  id,
  name: 'Anna',
  email: 'anna@example.com',
  avatarColor: null,
  profileImagePath: '',
  profileChangedAt: new Date('2026-01-01T00:00:00.000Z'),
});

describe(AssetCommentService.name, () => {
  let sut: AssetCommentService;
  let mocks: ReturnType<typeof getMocks>;
  let comments: ReturnType<typeof automock<AssetCommentRepository>>;
  let access: ReturnType<typeof getMocks>['access'];
  let database: ReturnType<typeof getMocks>['database'];
  let jobs: ReturnType<typeof getMocks>['job'];
  let resources: ReturnType<typeof getMocks>['resource'];

  beforeEach(() => {
    mocks = getMocks();
    ({ access, database, job: jobs, resource: resources } = mocks);
    comments = automock(AssetCommentRepository);
    sut = new AssetCommentService(
      access as unknown as AccessRepository,
      comments as unknown as AssetCommentRepository,
      database as unknown as DatabaseRepository,
      jobs as unknown as JobRepository,
      resources as unknown as ResourceRepository,
    );
  });

  const setupDelete = (userId: string, assetOwnerId: string) => {
    const auth = factory.auth();
    const assetId = newUuid();
    const commentId = newUuid();
    access.asset.checkAlbumAccess.mockResolvedValue(new Set([assetId]));
    comments.get.mockResolvedValue({
      id: commentId,
      assetId,
      userId: userId || auth.user.id,
      assetOwnerId: assetOwnerId || auth.user.id,
    });
    comments.delete.mockResolvedValue();
    comments.getAssetOwnerId.mockResolvedValue(assetOwnerId || auth.user.id);
    return { auth, assetId, commentId };
  };

  describe('onBootstrap', () => {
    it('should create the table under the migrations lock', async () => {
      database.withLock.mockImplementation((_lock, callback) => callback());
      comments.createTable.mockResolvedValue();

      await sut.onBootstrap();

      expect(database.withLock).toHaveBeenCalledWith(DatabaseLock.Migrations, expect.any(Function));
      expect(comments.createTable).toHaveBeenCalled();
    });
  });

  describe('getAll', () => {
    it('should require asset access', async () => {
      const auth = factory.auth();
      const assetId = newUuid();

      await expect(sut.getAll(auth, assetId)).rejects.toBeInstanceOf(BadRequestException);
      expect(comments.getByAssetId).not.toHaveBeenCalled();
    });

    it('should reject shared links', async () => {
      const auth = factory.auth({ sharedLink: {} });
      const assetId = newUuid();
      access.asset.checkSharedLinkAccess.mockResolvedValue(new Set([assetId]));

      await expect(sut.getAll(auth, assetId)).rejects.toBeInstanceOf(BadRequestException);
      expect(comments.getByAssetId).not.toHaveBeenCalled();
    });

    it('should return comments for an owned asset', async () => {
      const auth = factory.auth();
      const assetId = newUuid();
      const commentId = newUuid();
      access.asset.checkOwnerAccess.mockResolvedValue(new Set([assetId]));
      comments.getByAssetId.mockResolvedValue([
        {
          id: commentId,
          assetId,
          comment: 'hello',
          createdAt: new Date('2026-12-20T14:02:00.000Z'),
          user: makeUser(auth.user.id),
        } as any,
      ]);

      await expect(sut.getAll(auth, assetId)).resolves.toEqual([
        expect.objectContaining({ id: commentId, assetId, comment: 'hello' }),
      ]);
    });

    it('should allow partners to read comments', async () => {
      const auth = factory.auth();
      const assetId = newUuid();
      access.asset.checkPartnerAccess.mockResolvedValue(new Set([assetId]));
      comments.getByAssetId.mockResolvedValue([]);

      await expect(sut.getAll(auth, assetId)).resolves.toEqual([]);
    });
  });

  describe('create', () => {
    it('should create a comment, queue a sidecar write and notify', async () => {
      const auth = factory.auth();
      const ownerId = newUuid();
      const assetId = newUuid();
      access.asset.checkAlbumAccess.mockResolvedValue(new Set([assetId]));
      comments.create.mockResolvedValue({
        id: newUuid(),
        assetId,
        comment: 'nice',
        createdAt: new Date(),
        user: makeUser(auth.user.id),
      } as any);
      comments.getAssetOwnerId.mockResolvedValue(ownerId);

      await sut.create(auth, assetId, { comment: 'nice' });

      expect(comments.create).toHaveBeenCalledWith({ assetId, userId: auth.user.id, comment: 'nice' });
      expect(jobs.queue).toHaveBeenCalledWith({ name: JobName.SidecarWrite, data: { id: assetId } });
      expect(resources.send).toHaveBeenCalledWith({
        userIds: [auth.user.id, ownerId],
        changed: [`/assets/${assetId}/comments`],
      });
    });

    it('should require asset access', async () => {
      const auth = factory.auth();

      await expect(sut.create(auth, newUuid(), { comment: 'nice' })).rejects.toBeInstanceOf(BadRequestException);
      expect(comments.create).not.toHaveBeenCalled();
      expect(jobs.queue).not.toHaveBeenCalled();
    });
  });

  describe('delete', () => {
    it('should let the author delete their comment', async () => {
      const { auth, assetId, commentId } = setupDelete('', newUuid());

      await sut.delete(auth, assetId, commentId);

      expect(comments.delete).toHaveBeenCalledWith(commentId);
      expect(jobs.queue).toHaveBeenCalledWith({ name: JobName.SidecarWrite, data: { id: assetId } });
    });

    it('should let the asset owner delete any comment', async () => {
      const { auth, assetId, commentId } = setupDelete(newUuid(), '');

      await sut.delete(auth, assetId, commentId);

      expect(comments.delete).toHaveBeenCalledWith(commentId);
    });

    it('should not let other users delete a comment', async () => {
      const { auth, assetId, commentId } = setupDelete(newUuid(), newUuid());

      await expect(sut.delete(auth, assetId, commentId)).rejects.toBeInstanceOf(BadRequestException);
      expect(comments.delete).not.toHaveBeenCalled();
      expect(jobs.queue).not.toHaveBeenCalled();
    });

    it('should reject a comment that belongs to another asset', async () => {
      const { auth, commentId } = setupDelete('', '');
      const otherAssetId = newUuid();
      access.asset.checkAlbumAccess.mockResolvedValue(new Set([otherAssetId]));

      await expect(sut.delete(auth, otherAssetId, commentId)).rejects.toBeInstanceOf(BadRequestException);
      expect(comments.delete).not.toHaveBeenCalled();
    });
  });
});
