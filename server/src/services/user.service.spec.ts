import { BadRequestException, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { UserAdmin } from 'src/database.js';
import { SystemConfig } from 'src/dtos/config.dto.js';
import { CacheControl, JobName, SystemMetadataKey, UserMetadataKey } from 'src/enum.js';
import { Resource } from 'src/resource-paths.js';
import { UserService } from 'src/services/user.service.js';
import { DeepPartial } from 'src/types.js';
import { ImmichFileResponse } from 'src/utils/file.js';
import { AuthFactory } from 'test/factories/auth.factory.js';
import { UserFactory } from 'test/factories/user.factory.js';
import { authStub } from 'test/fixtures/auth.stub.js';
import { systemConfigStub } from 'test/fixtures/system-config.stub.js';
import { userStub } from 'test/fixtures/user.stub.js';
import { mockEnvData } from 'test/repositories/config.repository.mock.js';
import { ServiceMocks, expectResourceEvents, newTestService } from 'test/utils.js';

vi.mock('src/constants.js', async (importOriginal) => {
  const constants = await importOriginal<typeof import('src/constants.js')>();
  return { ...constants, ADMIN_ONBOARDING_STEPS: [...constants.ADMIN_ONBOARDING_STEPS, 'synthetic_step'] };
});

const makeDeletedAt = (daysAgo: number) => {
  const deletedAt = new Date();
  deletedAt.setDate(deletedAt.getDate() - daysAgo);
  return deletedAt;
};

describe(UserService.name, () => {
  let sut: UserService;
  let mocks: ServiceMocks;

  beforeEach(() => {
    ({ sut, mocks } = newTestService(UserService));
    mocks.user.get.mockImplementation((userId) =>
      Promise.resolve([userStub.admin, userStub.user1].find((user) => user.id === userId) ?? undefined),
    );
  });

  describe('getAdminOnboardingProgress', () => {
    it('lists all steps in order on a new server', async () => {
      mocks.systemMetadata.get.mockResolvedValue(null);
      mocks.user.getMetadata.mockResolvedValue([]);

      await expect(sut.getAdminOnboardingProgress(authStub.admin)).resolves.toEqual({
        pendingSteps: ['server_privacy', 'storage_template', 'backup', 'synthetic_step'],
      });
      expect(mocks.systemMetadata.get).toHaveBeenCalledWith(SystemMetadataKey.AdminOnboarding);
      expect(mocks.user.getMetadata).toHaveBeenCalledWith(authStub.admin.user.id);
    });

    it('resumes an interrupted setup with just the unfinished steps', async () => {
      mocks.systemMetadata.get.mockResolvedValue({ isOnboarded: false });
      mocks.user.getMetadata.mockResolvedValue([
        { key: UserMetadataKey.AdminOnboarding, value: { server_privacy: true, retired_step: true } },
      ]);

      await expect(sut.getAdminOnboardingProgress(authStub.admin)).resolves.toEqual({
        pendingSteps: ['storage_template', 'backup', 'synthetic_step'],
      });
    });

    it.each([true, false])(
      'shows only newly shipped steps on a configured server when personal onboarding is %s',
      async (isOnboarded) => {
        mocks.systemMetadata.get.mockResolvedValue({ isOnboarded: true });
        mocks.user.getMetadata.mockResolvedValue(
          isOnboarded ? [{ key: UserMetadataKey.Onboarding, value: { isOnboarded } }] : [],
        );

        await expect(sut.getAdminOnboardingProgress(authStub.admin)).resolves.toEqual({
          pendingSteps: ['synthetic_step'],
        });
      },
    );

    it('keeps newly shipped steps hidden after acknowledgement', async () => {
      mocks.systemMetadata.get.mockResolvedValue({ isOnboarded: true });
      mocks.user.getMetadata.mockResolvedValue([
        { key: UserMetadataKey.AdminOnboarding, value: { synthetic_step: true } },
      ]);

      await expect(sut.getAdminOnboardingProgress(authStub.admin)).resolves.toEqual({ pendingSteps: [] });
    });

    it('treats the configured test step as newly shipped', async () => {
      mocks.config.getEnv.mockReturnValue(mockEnvData({ testNewAdminOnboardingStep: 'backup' }));
      mocks.systemMetadata.get.mockResolvedValue({ isOnboarded: true });
      mocks.user.getMetadata.mockResolvedValue([]);

      await expect(sut.getAdminOnboardingProgress(authStub.admin)).resolves.toEqual({
        pendingSteps: ['backup', 'synthetic_step'],
      });
    });

    describe('geocoder step', () => {
      const mockSettings = (
        setup: { isOnboarded: boolean } | null,
        reverseGeocoding: DeepPartial<SystemConfig['reverseGeocoding']>,
      ) =>
        mocks.systemMetadata.get.mockImplementation((key) =>
          Promise.resolve(key === SystemMetadataKey.SystemConfig ? { reverseGeocoding } : setup),
        );

      it('shows the step once to an onboarded admin while the geocoder serves place names', async () => {
        mockSettings({ isOnboarded: true }, { geocoder: { enabled: true } });
        mocks.user.getMetadata.mockResolvedValue([{ key: UserMetadataKey.Onboarding, value: { isOnboarded: true } }]);

        await expect(sut.getAdminOnboardingProgress(authStub.admin)).resolves.toEqual({
          pendingSteps: ['geocoder', 'synthetic_step'],
        });
      });

      it('places the step after the original setup on a new server', async () => {
        mockSettings(null, { geocoder: { enabled: true } });
        mocks.user.getMetadata.mockResolvedValue([]);

        await expect(sut.getAdminOnboardingProgress(authStub.admin)).resolves.toEqual({
          pendingSteps: ['server_privacy', 'storage_template', 'backup', 'geocoder', 'synthetic_step'],
        });
      });

      it('hides the step after acknowledgement', async () => {
        mockSettings({ isOnboarded: true }, { geocoder: { enabled: true } });
        mocks.user.getMetadata.mockResolvedValue([{ key: UserMetadataKey.AdminOnboarding, value: { geocoder: true } }]);

        await expect(sut.getAdminOnboardingProgress(authStub.admin)).resolves.toEqual({
          pendingSteps: ['synthetic_step'],
        });
      });

      it.each<[string, DeepPartial<SystemConfig['reverseGeocoding']>]>([
        ['the geocoder is not the place data source yet', { geocoder: { enabled: false } }],
        ['reverse geocoding is off', { enabled: false, geocoder: { enabled: true } }],
      ])('keeps the step pending but hidden while %s', async (_, reverseGeocoding) => {
        mockSettings({ isOnboarded: true }, reverseGeocoding);
        mocks.user.getMetadata.mockResolvedValue([]);

        await expect(sut.getAdminOnboardingProgress(authStub.admin)).resolves.toEqual({
          pendingSteps: ['synthetic_step'],
        });
        expect(mocks.user.markAdminOnboardingStepSeen).not.toHaveBeenCalled();
      });
    });
  });

  describe('updateAdminOnboardingProgress', () => {
    it('rejects an unregistered step', async () => {
      await expect(sut.updateAdminOnboardingProgress(authStub.admin, { stepId: 'unknown' })).rejects.toThrow(
        BadRequestException,
      );
      expect(mocks.user.markAdminOnboardingStepSeen).not.toHaveBeenCalled();
    });

    it('records the geocoder step', async () => {
      mocks.user.markAdminOnboardingStepSeen.mockResolvedValue(true);

      await sut.updateAdminOnboardingProgress(authStub.admin, { stepId: 'geocoder' });

      expect(mocks.user.markAdminOnboardingStepSeen).toHaveBeenCalledWith(authStub.admin.user.id, 'geocoder');
    });

    it('records the step for the current admin and invalidates their progress', async () => {
      mocks.user.markAdminOnboardingStepSeen.mockResolvedValue(true);

      await sut.updateAdminOnboardingProgress(authStub.admin, { stepId: 'synthetic_step' });

      const id = authStub.admin.user.id;
      expect(mocks.user.markAdminOnboardingStepSeen).toHaveBeenCalledWith(id, 'synthetic_step');
      expectResourceEvents(mocks, { userIds: [id], changed: [Resource.myAdminOnboarding()] });
    });

    it('accepts duplicate acknowledgements without notifying other tabs again', async () => {
      mocks.user.markAdminOnboardingStepSeen.mockResolvedValue(false);

      await sut.updateAdminOnboardingProgress(authStub.admin, { stepId: 'synthetic_step' });

      expect(mocks.resource.send).not.toHaveBeenCalled();
    });
  });

  describe('getAll', () => {
    it('admin should get all users', async () => {
      const user = UserFactory.create();
      const auth = AuthFactory.create(user);

      mocks.user.getList.mockResolvedValue([user]);

      await expect(sut.search(auth)).resolves.toEqual([expect.objectContaining({ id: user.id, email: user.email })]);

      expect(mocks.user.getList).toHaveBeenCalledWith({ withDeleted: false });
    });

    it('non-admin should get all users when publicUsers enabled', async () => {
      const user = UserFactory.create();
      const auth = AuthFactory.create(user);

      mocks.user.getList.mockResolvedValue([user]);

      await expect(sut.search(auth)).resolves.toEqual([expect.objectContaining({ id: user.id, email: user.email })]);

      expect(mocks.user.getList).toHaveBeenCalledWith({ withDeleted: false });
    });

    it('non-admin user should only receive itself when publicUsers is disabled', async () => {
      mocks.user.getList.mockResolvedValue([userStub.user1]);
      mocks.systemMetadata.get.mockResolvedValue(systemConfigStub.publicUsersDisabled);

      await expect(sut.search(authStub.user1)).resolves.toEqual([
        expect.objectContaining({
          id: authStub.user1.user.id,
          email: authStub.user1.user.email,
        }),
      ]);

      expect(mocks.user.getList).not.toHaveBeenCalledWith({ withDeleted: false });
    });
  });

  describe('get', () => {
    it('should get a user by id', async () => {
      mocks.user.get.mockResolvedValue(userStub.admin);

      await sut.get(authStub.admin.user.id);

      expect(mocks.user.get).toHaveBeenCalledWith(authStub.admin.user.id, { withDeleted: false });
    });

    it('should throw an error if a user is not found', async () => {
      mocks.user.get.mockResolvedValue(void 0);

      await expect(sut.get(authStub.admin.user.id)).rejects.toBeInstanceOf(BadRequestException);

      expect(mocks.user.get).toHaveBeenCalledWith(authStub.admin.user.id, { withDeleted: false });
    });
  });

  describe('getMe', () => {
    it("should get the auth user's info", async () => {
      const user = authStub.admin.user;

      await expect(sut.getMe(authStub.admin)).resolves.toMatchObject({
        id: user.id,
        email: user.email,
      });
    });
  });

  describe('updateMe', () => {
    it('should tell the user about the changed profile', async () => {
      const user = UserFactory.create();
      mocks.user.update.mockResolvedValue(user);

      await sut.updateMe(AuthFactory.create(user), { name: 'New name' });

      expectResourceEvents(mocks, { userIds: [user.id], changed: [Resource.myUser(), Resource.user(user)] });
    });

    it('should not change the email to one already in use', async () => {
      const user = UserFactory.create();
      mocks.user.getByEmail.mockResolvedValue(UserFactory.create());

      await expect(sut.updateMe(AuthFactory.create(user), { email: 'taken@immich.cloud' })).rejects.toBeInstanceOf(
        BadRequestException,
      );

      expect(mocks.user.update).not.toHaveBeenCalled();
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });
  });

  describe('updateMyPreferences', () => {
    it('should tell the user about the changed preferences', async () => {
      const user = UserFactory.create();
      mocks.user.getMetadata.mockResolvedValue([]);
      mocks.user.upsertMetadata.mockResolvedValue();

      await sut.updateMyPreferences(AuthFactory.create(user), { memories: { enabled: false } });

      expectResourceEvents(mocks, { userIds: [user.id], changed: [Resource.myPreferences()] });
    });
  });

  describe('createProfileImage', () => {
    it('should throw an error if the user does not exist', async () => {
      const file = { path: '/profile/path' } as Express.Multer.File;

      mocks.user.get.mockResolvedValue(void 0);
      mocks.user.update.mockResolvedValue({ ...userStub.admin, profileImagePath: file.path });

      await expect(sut.createProfileImage(authStub.admin, file)).rejects.toThrowError(BadRequestException);
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });

    it('should throw an error if the user profile could not be updated with the new image', async () => {
      const file = { path: '/profile/path' } as Express.Multer.File;
      const user = UserFactory.create({ profileImagePath: '/path/to/profile.jpg' });
      mocks.user.get.mockResolvedValue(user);
      mocks.user.update.mockRejectedValue(new InternalServerErrorException('mocked error'));

      await expect(sut.createProfileImage(authStub.admin, file)).rejects.toThrowError(InternalServerErrorException);
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException and clean up raw upload when thumbnail processing fails', async () => {
      const file = { path: '/profile/path' } as Express.Multer.File;
      const user = UserFactory.create({ profileImagePath: '/path/to/profile.jpg' });

      mocks.user.get.mockResolvedValue(user);
      mocks.media.generateThumbnail.mockRejectedValue(new Error('not an image'));

      await expect(sut.createProfileImage(authStub.admin, file)).rejects.toThrowError(BadRequestException);

      expect(mocks.user.update).not.toHaveBeenCalled();
      expect(mocks.resource.send).not.toHaveBeenCalled();
      expect(mocks.job.queue.mock.calls).toEqual([[{ name: JobName.FileDelete, data: { files: [file.path] } }]]);
    });

    it('should delete the raw upload and the previous profile image', async () => {
      const user = UserFactory.create({ profileImagePath: '/path/to/profile.jpg' });
      const file = { path: '/profile/path' } as Express.Multer.File;

      mocks.user.get.mockResolvedValue(user);
      mocks.user.update.mockResolvedValue({ ...userStub.admin, profileImagePath: file.path });

      await sut.createProfileImage(authStub.admin, file);

      expect(mocks.job.queue.mock.calls).toEqual([
        [{ name: JobName.FileDelete, data: { files: [file.path, user.profileImagePath] } }],
      ]);
    });

    it('should delete only the raw upload if no previous profile image is set', async () => {
      const file = { path: '/profile/path' } as Express.Multer.File;

      mocks.user.get.mockResolvedValue(userStub.admin);
      mocks.user.update.mockResolvedValue({ ...userStub.admin, profileImagePath: file.path });

      await sut.createProfileImage(authStub.admin, file);

      expect(mocks.job.queue.mock.calls).toEqual([[{ name: JobName.FileDelete, data: { files: [file.path] } }]]);
      expect(mocks.job.queueAll).not.toHaveBeenCalled();
    });

    it('should tell the user about the new profile image', async () => {
      const user = UserFactory.create();
      const file = { path: '/profile/path' } as Express.Multer.File;
      mocks.user.get.mockResolvedValue(user);
      mocks.user.update.mockResolvedValue({ ...user, profileImagePath: file.path });

      await sut.createProfileImage(AuthFactory.create(user), file);

      expectResourceEvents(mocks, { userIds: [user.id], changed: [Resource.myUser(), Resource.user(user)] });
    });
  });

  describe('deleteProfileImage', () => {
    it('should send an http error has no profile image', async () => {
      mocks.user.get.mockResolvedValue(userStub.admin);

      await expect(sut.deleteProfileImage(authStub.admin)).rejects.toBeInstanceOf(BadRequestException);

      expect(mocks.resource.send).not.toHaveBeenCalled();
      expect(mocks.job.queue).not.toHaveBeenCalled();
      expect(mocks.job.queueAll).not.toHaveBeenCalled();
    });

    it('should delete the profile image if user has one', async () => {
      const user = UserFactory.create({ profileImagePath: '/path/to/profile.jpg' });
      const files = [user.profileImagePath];

      mocks.user.get.mockResolvedValue(user);

      await sut.deleteProfileImage(authStub.admin);

      expect(mocks.job.queue.mock.calls).toEqual([[{ name: JobName.FileDelete, data: { files } }]]);
    });

    it('should tell the user about the removed profile image', async () => {
      const user = UserFactory.create({ profileImagePath: '/path/to/profile.jpg' });
      mocks.user.get.mockResolvedValue(user);

      await sut.deleteProfileImage(AuthFactory.create(user));

      expectResourceEvents(mocks, { userIds: [user.id], changed: [Resource.myUser(), Resource.user(user)] });
    });
  });

  describe('getUserProfileImage', () => {
    it('should throw an error if the user does not exist', async () => {
      mocks.user.get.mockResolvedValue(void 0);

      await expect(sut.getProfileImage(userStub.admin.id)).rejects.toBeInstanceOf(NotFoundException);

      expect(mocks.user.get).toHaveBeenCalledWith(userStub.admin.id, {});
    });

    it('should throw an error if the user does not have a picture', async () => {
      mocks.user.get.mockResolvedValue(userStub.admin);

      await expect(sut.getProfileImage(userStub.admin.id)).rejects.toBeInstanceOf(NotFoundException);

      expect(mocks.user.get).toHaveBeenCalledWith(userStub.admin.id, {});
    });

    it('should return the profile picture', async () => {
      const user = UserFactory.create({ profileImagePath: '/path/to/profile.jpg' });
      mocks.user.get.mockResolvedValue(user);

      await expect(sut.getProfileImage(user.id)).resolves.toEqual(
        new ImmichFileResponse({
          path: '/path/to/profile.jpg',
          contentType: 'image/jpeg',
          cacheControl: CacheControl.None,
        }),
      );

      expect(mocks.user.get).toHaveBeenCalledWith(user.id, {});
    });

    it('should return the profile picture with the content-type matching the stored file', async () => {
      const user = UserFactory.create({ profileImagePath: '/path/to/profile.webp' });
      mocks.user.get.mockResolvedValue(user);

      await expect(sut.getProfileImage(user.id)).resolves.toEqual(
        new ImmichFileResponse({
          path: '/path/to/profile.webp',
          contentType: 'image/webp',
          cacheControl: CacheControl.None,
        }),
      );
    });
  });

  describe('handleQueueUserDelete', () => {
    it('should skip users not ready for deletion', async () => {
      mocks.user.getDeletedAfter.mockResolvedValue([]);

      await sut.handleUserDeleteCheck();

      expect(mocks.user.getDeletedAfter).toHaveBeenCalled();
      expect(mocks.job.queue).not.toHaveBeenCalled();
      expect(mocks.job.queueAll).toHaveBeenCalledWith([]);
    });

    it('should queue user ready for deletion', async () => {
      const user = UserFactory.create();
      mocks.user.getDeletedAfter.mockResolvedValue([{ id: user.id }]);

      await sut.handleUserDeleteCheck();

      expect(mocks.user.getDeletedAfter).toHaveBeenCalled();
      expect(mocks.job.queueAll).toHaveBeenCalledWith([{ name: JobName.UserDelete, data: { id: user.id } }]);
    });
  });

  describe('handleUserDelete', () => {
    it('should skip users not ready for deletion', async () => {
      const user = { id: 'user-1', deletedAt: makeDeletedAt(5) } as UserAdmin;

      mocks.user.get.mockResolvedValue(user);

      await sut.handleUserDelete({ id: user.id });

      expect(mocks.storage.unlinkDir).not.toHaveBeenCalled();
      expect(mocks.user.delete).not.toHaveBeenCalled();
    });

    it('should delete the user and associated assets', async () => {
      const user = { id: 'deleted-user', deletedAt: makeDeletedAt(10) } as UserAdmin;
      const options = { force: true, recursive: true };

      mocks.user.get.mockResolvedValue(user);

      await sut.handleUserDelete({ id: user.id });

      expect(mocks.storage.unlinkDir).toHaveBeenCalledWith(
        expect.stringContaining('/data/library/deleted-user'),
        options,
      );
      expect(mocks.storage.unlinkDir).toHaveBeenCalledWith(
        expect.stringContaining('/data/upload/deleted-user'),
        options,
      );
      expect(mocks.storage.unlinkDir).toHaveBeenCalledWith(
        expect.stringContaining('/data/profile/deleted-user'),
        options,
      );
      expect(mocks.storage.unlinkDir).toHaveBeenCalledWith(
        expect.stringContaining('/data/thumbs/deleted-user'),
        options,
      );
      expect(mocks.storage.unlinkDir).toHaveBeenCalledWith(
        expect.stringContaining('/data/encoded-video/deleted-user'),
        options,
      );
      expect(mocks.album.deleteAll).toHaveBeenCalledWith(user.id);
      expect(mocks.user.delete).toHaveBeenCalledWith(user, true);
    });

    it('should delete the library path for a storage label', async () => {
      const user = { id: 'deleted-user', deletedAt: makeDeletedAt(10), storageLabel: 'admin' } as UserAdmin;

      mocks.user.get.mockResolvedValue(user);

      await sut.handleUserDelete({ id: user.id });

      const options = { force: true, recursive: true };

      expect(mocks.storage.unlinkDir).toHaveBeenCalledWith(expect.stringContaining('data/library/admin'), options);
    });
  });

  describe('setLicense', () => {
    it('should save client license if valid', async () => {
      const license = { licenseKey: 'IMCL-license-key', activationKey: 'activation-key' };

      mocks.user.upsertMetadata.mockResolvedValue();

      await sut.setLicense(authStub.user1, license);

      expect(mocks.user.upsertMetadata).toHaveBeenCalledWith(authStub.user1.user.id, {
        key: UserMetadataKey.License,
        value: expect.any(Object),
      });
    });

    it('should save server license as client if valid', async () => {
      const license = { licenseKey: 'IMSV-license-key', activationKey: 'activation-key' };

      mocks.user.upsertMetadata.mockResolvedValue();

      await sut.setLicense(authStub.user1, license);

      expect(mocks.user.upsertMetadata).toHaveBeenCalledWith(authStub.user1.user.id, {
        key: UserMetadataKey.License,
        value: expect.any(Object),
      });
    });

    it('should not save license if invalid', async () => {
      const license = { licenseKey: 'license-key', activationKey: 'activation-key' };
      const call = sut.setLicense(authStub.admin, license);

      mocks.user.upsertMetadata.mockResolvedValue();

      await expect(call).rejects.toThrowError('Invalid license key');

      expect(mocks.user.upsertMetadata).not.toHaveBeenCalled();
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });

    it('should tell the user about the new license', async () => {
      const user = UserFactory.create();
      mocks.user.upsertMetadata.mockResolvedValue();

      await sut.setLicense(AuthFactory.create(user), {
        licenseKey: 'IMCL-license-key',
        activationKey: 'activation-key',
      });

      expectResourceEvents(mocks, { userIds: [user.id], changed: [Resource.myLicense()] });
    });
  });

  describe('deleteLicense', () => {
    it('should delete license', async () => {
      mocks.user.upsertMetadata.mockResolvedValue();

      await sut.deleteLicense(authStub.admin);

      expect(mocks.user.upsertMetadata).not.toHaveBeenCalled();
    });

    it('should tell the user about the removed license', async () => {
      const user = UserFactory.create();
      mocks.user.deleteMetadata.mockResolvedValue();

      await sut.deleteLicense(AuthFactory.create(user));

      expectResourceEvents(mocks, { userIds: [user.id], changed: [Resource.myLicense()] });
    });
  });

  describe('setOnboarding', () => {
    it('should tell the user about the changed onboarding', async () => {
      const user = UserFactory.create();
      mocks.user.upsertMetadata.mockResolvedValue();

      await sut.setOnboarding(AuthFactory.create(user), { isOnboarded: true });

      expectResourceEvents(mocks, { userIds: [user.id], changed: [Resource.myOnboarding()] });
    });
  });

  describe('deleteOnboarding', () => {
    it('should tell the user about the reset onboarding', async () => {
      const user = UserFactory.create();
      mocks.user.deleteMetadata.mockResolvedValue();

      await sut.deleteOnboarding(AuthFactory.create(user));

      expectResourceEvents(mocks, { userIds: [user.id], changed: [Resource.myOnboarding()] });
    });
  });

  describe('handleUserSyncUsage', () => {
    it('should sync usage', async () => {
      await sut.handleUserSyncUsage();

      expect(mocks.user.syncUsage).toHaveBeenCalledTimes(1);
    });
  });
});
