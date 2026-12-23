import { BadRequestException } from '@nestjs/common';
import { JobStatus, Permission } from 'src/enum.js';
import { Resource } from 'src/resource-paths.js';
import { SessionService } from 'src/services/session.service.js';
import { AuthFactory } from 'test/factories/auth.factory.js';
import { SessionFactory } from 'test/factories/session.factory.js';
import { authStub } from 'test/fixtures/auth.stub.js';
import { newUuid } from 'test/small.factory.js';
import { ServiceMocks, expectResourceEvents, newTestService } from 'test/utils.js';

describe('SessionService', () => {
  let sut: SessionService;
  let mocks: ServiceMocks;

  beforeEach(() => {
    ({ sut, mocks } = newTestService(SessionService));
  });

  it('should be defined', () => {
    expect(sut).toBeDefined();
  });

  describe('handleCleanup', () => {
    it('should clean sessions', async () => {
      mocks.session.cleanup.mockResolvedValue([]);
      await expect(sut.handleCleanup()).resolves.toEqual(JobStatus.Success);
    });
  });

  describe('create', () => {
    it('should tell the user about the new session', async () => {
      const auth = AuthFactory.from().session().build();
      mocks.session.create.mockResolvedValue(SessionFactory.create({ userId: auth.user.id }));

      await sut.create(auth, {});

      expectResourceEvents(mocks, { userIds: [auth.user.id], changed: [Resource.sessions()] });
    });

    it('should inherit the permissions of the current session', async () => {
      const auth = AuthFactory.from()
        .session({ permissions: [Permission.SessionCreate, Permission.AssetView] })
        .build();
      mocks.session.create.mockResolvedValue(SessionFactory.create({ userId: auth.user.id }));

      await sut.create(auth, {});

      expect(mocks.session.create).toHaveBeenCalledWith(
        expect.objectContaining({ permissions: [Permission.SessionCreate, Permission.AssetView] }),
      );
    });

    it('should create a session with fewer permissions than the current session', async () => {
      const auth = AuthFactory.from().session().build();
      const session = SessionFactory.create({ userId: auth.user.id, permissions: [Permission.AssetView] });
      mocks.session.create.mockResolvedValue(session);

      await expect(sut.create(auth, { permissions: [Permission.AssetView] })).resolves.toEqual(
        expect.objectContaining({ permissions: [Permission.AssetView] }),
      );

      expect(mocks.session.create).toHaveBeenCalledWith(
        expect.objectContaining({ parentId: auth.session!.id, permissions: [Permission.AssetView] }),
      );
    });

    it.each([Permission.All, Permission.AssetDownload])(
      'should not grant %s when the current session does not have it',
      async (permission) => {
        const auth = AuthFactory.from()
          .session({ permissions: [Permission.SessionCreate, Permission.AssetView] })
          .build();

        await expect(sut.create(auth, { permissions: [permission] })).rejects.toThrow(
          'Cannot grant permissions you do not have',
        );

        expect(mocks.session.create).not.toHaveBeenCalled();
        expect(mocks.resource.send).not.toHaveBeenCalled();
      },
    );

    it('should create a session that can only view one asset', async () => {
      const auth = AuthFactory.from().session().build();
      const assetId = newUuid();
      mocks.access.asset.checkOwnerAccess.mockResolvedValue(new Set([assetId]));
      mocks.session.create.mockResolvedValue(SessionFactory.create({ userId: auth.user.id }));

      await sut.create(auth, { permissions: [Permission.AssetView], assetId });

      expect(mocks.session.create).toHaveBeenCalledWith(
        expect.objectContaining({ permissions: [Permission.AssetView], assetId }),
      );
    });

    it.each([{ permissions: undefined }, { permissions: [Permission.AssetView, Permission.AssetDownload] }])(
      'should not create a session for an asset with permissions $permissions',
      async ({ permissions }) => {
        const auth = AuthFactory.from().session().build();

        await expect(sut.create(auth, { permissions, assetId: newUuid() })).rejects.toThrow(
          'A session for an asset can only have the asset.view permission',
        );

        expect(mocks.session.create).not.toHaveBeenCalled();
      },
    );

    it('should not create a session for an asset without access to it', async () => {
      const auth = AuthFactory.from().session().build();

      await expect(
        sut.create(auth, { permissions: [Permission.AssetView], assetId: newUuid() }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(mocks.session.create).not.toHaveBeenCalled();
    });

    it('should require a session', async () => {
      await expect(sut.create(AuthFactory.create(), {})).rejects.toBeInstanceOf(BadRequestException);

      expect(mocks.session.create).not.toHaveBeenCalled();
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('should tell the owner about the changed session', async () => {
      const auth = AuthFactory.create();
      const session = SessionFactory.create({ userId: auth.user.id });
      mocks.access.session.checkOwnerAccess.mockResolvedValue(new Set([session.id]));
      mocks.session.update.mockResolvedValue(session);

      await sut.update(auth, session.id, { isPendingSyncReset: true });

      expectResourceEvents(mocks, { userIds: [auth.user.id], changed: [Resource.sessions()] });
    });

    it('should not update a session of another user', async () => {
      await expect(sut.update(AuthFactory.create(), newUuid(), { isPendingSyncReset: true })).rejects.toBeInstanceOf(
        BadRequestException,
      );

      expect(mocks.session.update).not.toHaveBeenCalled();
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });
  });

  describe('lock', () => {
    it('should tell the owner so the locked device refreshes its status', async () => {
      const auth = AuthFactory.create();
      const session = SessionFactory.create({ userId: auth.user.id });
      mocks.access.session.checkOwnerAccess.mockResolvedValue(new Set([session.id]));
      mocks.session.update.mockResolvedValue(session);

      await sut.lock(auth, session.id);

      expectResourceEvents(mocks, { userIds: [auth.user.id], changed: [Resource.authStatus()] });
    });
  });

  describe('getAll', () => {
    it('should get the devices', async () => {
      const currentSession = SessionFactory.create();
      const otherSession = SessionFactory.create();
      const auth = AuthFactory.from().session(currentSession).build();

      mocks.session.getByUserId.mockResolvedValue([currentSession, otherSession]);

      await expect(sut.getAll(auth)).resolves.toEqual([
        expect.objectContaining({ current: true, id: currentSession.id }),
        expect.objectContaining({ current: false, id: otherSession.id }),
      ]);

      expect(mocks.session.getByUserId).toHaveBeenCalledWith(auth.user.id);
    });
  });

  describe('logoutDevices', () => {
    it('should logout all devices', async () => {
      const currentSession = SessionFactory.create();
      const auth = AuthFactory.from().session(currentSession).build();

      mocks.session.invalidateAll.mockResolvedValue();

      await sut.deleteAll(auth);

      expect(mocks.session.invalidateAll).toHaveBeenCalledWith({
        userId: auth.user.id,
        excludeId: currentSession.id,
      });
    });

    it('should tell the user about the removed sessions', async () => {
      const auth = AuthFactory.from().session().build();
      mocks.session.invalidateAll.mockResolvedValue();

      await sut.deleteAll(auth);

      expectResourceEvents(mocks, { userIds: [auth.user.id], changed: [Resource.sessions()] });
    });
  });

  describe('logoutDevice', () => {
    it('should logout the device', async () => {
      mocks.access.authDevice.checkOwnerAccess.mockResolvedValue(new Set(['token-1']));
      mocks.session.delete.mockResolvedValue();

      await sut.delete(authStub.user1, 'token-1');

      expect(mocks.access.authDevice.checkOwnerAccess).toHaveBeenCalledWith(
        authStub.user1.user.id,
        new Set(['token-1']),
      );
      expect(mocks.session.delete).toHaveBeenCalledWith('token-1');
    });

    it('should tell the owner about the deleted session', async () => {
      const auth = AuthFactory.create();
      const session = SessionFactory.create({ userId: auth.user.id });
      mocks.access.authDevice.checkOwnerAccess.mockResolvedValue(new Set([session.id]));
      mocks.session.delete.mockResolvedValue();

      await sut.delete(auth, session.id);

      expectResourceEvents(mocks, { userIds: [auth.user.id], changed: [Resource.sessions()] });
    });

    it('should not delete a session of another user', async () => {
      await expect(sut.delete(AuthFactory.create(), newUuid())).rejects.toBeInstanceOf(BadRequestException);

      expect(mocks.session.delete).not.toHaveBeenCalled();
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });
  });
});
