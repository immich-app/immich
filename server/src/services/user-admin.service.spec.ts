import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { Stats } from 'node:fs';
import path from 'node:path';
import { describe } from 'vitest';
import { StorageCore } from 'src/cores/storage.core.js';
import { mapUserAdmin } from 'src/dtos/user.dto.js';
import { JobName, UserStatus } from 'src/enum.js';
import { UserAdminService } from 'src/services/user-admin.service.js';
import { AuthFactory } from 'test/factories/auth.factory.js';
import { UserFactory } from 'test/factories/user.factory.js';
import { authStub } from 'test/fixtures/auth.stub.js';
import { userStub } from 'test/fixtures/user.stub.js';
import { ServiceMocks, newTestService } from 'test/utils.js';

describe(UserAdminService.name, () => {
  let sut: UserAdminService;
  let mocks: ServiceMocks;

  beforeEach(() => {
    ({ sut, mocks } = newTestService(UserAdminService));

    mocks.user.get.mockImplementation((userId) =>
      Promise.resolve([userStub.admin, userStub.user1].find((user) => user.id === userId) ?? undefined),
    );
  });

  describe('create', () => {
    it('should not create a user if there is no local admin account', async () => {
      mocks.user.getAdmin.mockResolvedValueOnce(void 0);

      await expect(
        sut.create({
          email: 'john_smith@email.com',
          name: 'John Smith',
          password: 'password',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should create user', async () => {
      mocks.user.getAdmin.mockResolvedValue(userStub.admin);
      mocks.user.create.mockResolvedValue(userStub.user1);

      await expect(
        sut.create({
          email: userStub.user1.email,
          name: userStub.user1.name,
          password: 'password',
          storageLabel: 'label',
        }),
      ).resolves.toEqual(mapUserAdmin(userStub.user1));

      expect(mocks.user.getAdmin).toBeCalled();
      expect(mocks.user.create).toBeCalledWith({
        email: userStub.user1.email,
        name: userStub.user1.name,
        storageLabel: 'label',
        password: expect.anything(),
        clusterGroupId: expect.any(String),
      });
    });

    it('should not create a user with an upload root that does not exist', async () => {
      const mediaLocation = path.resolve('/data');
      StorageCore.setMediaLocation(mediaLocation);

      const uploadRoot = path.resolve('/external/photos');
      mocks.storage.stat.mockImplementation(() => {
        const error = { code: 'ENOENT' } as any;
        throw error;
      });
      mocks.user.getAdmin.mockResolvedValue(userStub.admin);

      await expect(
        sut.create({
          email: 'john_smith@email.com',
          name: 'John Smith',
          password: 'password',
          uploadRoot,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(mocks.user.create).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('should save other settings when an unchanged upload root is unavailable', async () => {
      const uploadRoot = path.resolve('/external/photos');
      const user = { ...userStub.user1, uploadRoot };
      mocks.user.get.mockResolvedValue(user);
      mocks.storage.stat.mockRejectedValue(Object.assign(new Error('Missing directory'), { code: 'ENOENT' }));
      mocks.user.update.mockResolvedValue({ ...user, name: 'Updated name' });

      await expect(sut.update(authStub.admin, user.id, { uploadRoot, name: 'Updated name' })).resolves.toMatchObject({
        uploadRoot,
        name: 'Updated name',
      });

      expect(mocks.storage.stat).not.toHaveBeenCalled();
      expect(mocks.storage.checkFileExists).not.toHaveBeenCalled();
      expect(mocks.user.update).toHaveBeenCalledWith(user.id, { name: 'Updated name', updatedAt: expect.any(Date) });
    });

    it.each(['', null])('should clear the upload root without checking the old directory (%j)', async (uploadRoot) => {
      const user = { ...userStub.user1, uploadRoot: path.resolve('/external/photos') };
      mocks.user.get.mockResolvedValue(user);
      mocks.user.update.mockResolvedValue({ ...user, uploadRoot: null });

      await expect(sut.update(authStub.admin, user.id, { uploadRoot })).resolves.toMatchObject({ uploadRoot: null });

      expect(mocks.storage.stat).not.toHaveBeenCalled();
      expect(mocks.storage.checkFileExists).not.toHaveBeenCalled();
      expect(mocks.user.update).toHaveBeenCalledWith(user.id, { uploadRoot: null, updatedAt: expect.any(Date) });
    });

    it('should validate and save a changed upload root', async () => {
      const user = { ...userStub.user1, uploadRoot: path.resolve('/external/photos') };
      const uploadRoot = path.resolve('/external/new-photos');
      mocks.user.get.mockResolvedValue(user);
      mocks.storage.stat.mockResolvedValue({ isDirectory: () => true } as Stats);
      mocks.storage.checkFileExists.mockResolvedValue(true);
      mocks.user.update.mockResolvedValue({ ...user, uploadRoot });

      await expect(sut.update(authStub.admin, user.id, { uploadRoot })).resolves.toMatchObject({ uploadRoot });

      expect(mocks.storage.stat).toHaveBeenCalledWith(uploadRoot);
      expect(mocks.storage.checkFileExists).toHaveBeenCalledWith(uploadRoot, expect.any(Number));
      expect(mocks.user.update).toHaveBeenCalledWith(user.id, { uploadRoot, updatedAt: expect.any(Date) });
    });

    it('should clear only this account’s machine learning results when exclusion is enabled', async () => {
      const user = { ...userStub.user1, excludeFromMl: true };
      const thumbnailPath = '/data/thumbs/person.jpg';
      mocks.user.updateAndClearMlResults.mockResolvedValue({ user, thumbnails: [thumbnailPath] });

      await expect(sut.update(authStub.admin, user.id, { excludeFromMl: true })).resolves.toMatchObject({
        excludeFromMl: true,
      });

      expect(mocks.user.updateAndClearMlResults).toHaveBeenCalledWith(user.id, {
        excludeFromMl: true,
        updatedAt: expect.any(Date),
      });
      expect(mocks.job.queue).toHaveBeenCalledWith({ name: JobName.FileDelete, data: { files: [thumbnailPath] } });
    });

    it('should update the user', async () => {
      const update = {
        shouldChangePassword: true,
        email: 'immich@test.com',
        storageLabel: 'storage_label',
      };
      mocks.user.getByEmail.mockResolvedValue(void 0);
      mocks.user.getByStorageLabel.mockResolvedValue(void 0);
      mocks.user.update.mockResolvedValue(userStub.user1);

      await sut.update(authStub.user1, userStub.user1.id, update);

      expect(mocks.user.getByEmail).toHaveBeenCalledWith(update.email);
      expect(mocks.user.getByStorageLabel).toHaveBeenCalledWith(update.storageLabel);
    });

    it('should not set an empty string for storage label', async () => {
      mocks.user.update.mockResolvedValue(userStub.user1);
      await sut.update(authStub.admin, userStub.user1.id, { storageLabel: '' });
      expect(mocks.user.update).toHaveBeenCalledWith(userStub.user1.id, {
        storageLabel: null,
        updatedAt: expect.any(Date),
      });
    });

    it('should reject an upload root that does not exist', async () => {
      const mediaLocation = path.resolve('/data');
      StorageCore.setMediaLocation(mediaLocation);

      const uploadRoot = path.resolve('/external/photos');
      mocks.storage.stat.mockImplementation(() => {
        const error = { code: 'ENOENT' } as any;
        throw error;
      });
      mocks.user.update.mockResolvedValue(userStub.user1);

      const updating = sut.update(authStub.admin, userStub.user1.id, { uploadRoot });

      await expect(updating).rejects.toBeInstanceOf(BadRequestException);
      await expect(updating).rejects.toThrowError('Invalid upload root: Path does not exist');
      expect(mocks.user.update).not.toHaveBeenCalled();
    });

    it('should reject an upload root inside the media location', async () => {
      const mediaLocation = path.resolve('/data');
      StorageCore.setMediaLocation(mediaLocation);

      const uploadRoot = path.join(mediaLocation, 'library', 'photos');
      mocks.user.update.mockResolvedValue(userStub.user1);

      const updating = sut.update(authStub.admin, userStub.user1.id, { uploadRoot });

      await expect(updating).rejects.toBeInstanceOf(BadRequestException);
      await expect(updating).rejects.toThrowError(
        'Invalid upload root: Path must be outside the Immich media location',
      );
      expect(mocks.user.update).not.toHaveBeenCalled();
    });

    it('should not change an email to one already in use', async () => {
      const dto = { id: userStub.user1.id, email: 'updated@test.com' };

      mocks.user.get.mockResolvedValue(userStub.user1);
      mocks.user.getByEmail.mockResolvedValue(userStub.admin);

      await expect(sut.update(authStub.admin, userStub.user1.id, dto)).rejects.toBeInstanceOf(BadRequestException);

      expect(mocks.user.update).not.toHaveBeenCalled();
    });

    it('should not let the admin change the storage label to one already in use', async () => {
      const dto = { id: userStub.user1.id, storageLabel: 'admin' };

      mocks.user.get.mockResolvedValue(userStub.user1);
      mocks.user.getByStorageLabel.mockResolvedValue(userStub.admin);

      await expect(sut.update(authStub.admin, userStub.user1.id, dto)).rejects.toBeInstanceOf(BadRequestException);

      expect(mocks.user.update).not.toHaveBeenCalled();
    });

    it('update user information should throw error if user not found', async () => {
      mocks.user.get.mockResolvedValueOnce(void 0);

      await expect(
        sut.update(authStub.admin, userStub.user1.id, { shouldChangePassword: true }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('delete', () => {
    it('should throw error if user could not be found', async () => {
      mocks.user.get.mockResolvedValue(void 0);

      await expect(sut.delete(authStub.admin, 'not-found', {})).rejects.toThrowError(BadRequestException);
      expect(mocks.user.delete).not.toHaveBeenCalled();
    });

    it('cannot delete admin user', async () => {
      await expect(sut.delete(authStub.admin, userStub.admin.id, {})).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('should not allow deleting own account', async () => {
      const user = UserFactory.create({ isAdmin: false });
      const auth = AuthFactory.create(user);
      mocks.user.get.mockResolvedValue(user);
      await expect(sut.delete(auth, user.id, {})).rejects.toBeInstanceOf(ForbiddenException);

      expect(mocks.user.delete).not.toHaveBeenCalled();
    });

    it('should delete user', async () => {
      mocks.user.get.mockResolvedValue(userStub.user1);
      mocks.user.update.mockResolvedValue(userStub.user1);

      await expect(sut.delete(authStub.admin, userStub.user1.id, {})).resolves.toEqual(mapUserAdmin(userStub.user1));
      expect(mocks.user.update).toHaveBeenCalledWith(userStub.user1.id, {
        status: UserStatus.Deleted,
        deletedAt: expect.any(Date),
      });
    });

    it('should force delete user', async () => {
      mocks.user.get.mockResolvedValue(userStub.user1);
      mocks.user.update.mockResolvedValue(userStub.user1);

      await expect(sut.delete(authStub.admin, userStub.user1.id, { force: true })).resolves.toEqual(
        mapUserAdmin(userStub.user1),
      );

      expect(mocks.user.update).toHaveBeenCalledWith(userStub.user1.id, {
        status: UserStatus.Removing,
        deletedAt: expect.any(Date),
      });
      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.UserDelete,
        data: { id: userStub.user1.id, force: true },
      });
    });
  });

  describe('restore', () => {
    it('should throw error if user could not be found', async () => {
      mocks.user.get.mockResolvedValue(void 0);
      await expect(sut.restore(authStub.admin, userStub.admin.id)).rejects.toThrowError(BadRequestException);
      expect(mocks.user.update).not.toHaveBeenCalled();
    });

    it('should restore an user', async () => {
      mocks.user.get.mockResolvedValue(userStub.user1);
      mocks.user.restore.mockResolvedValue(userStub.user1);
      await expect(sut.restore(authStub.admin, userStub.user1.id)).resolves.toEqual(mapUserAdmin(userStub.user1));
      expect(mocks.user.restore).toHaveBeenCalledWith(userStub.user1.id);
    });
  });
});
