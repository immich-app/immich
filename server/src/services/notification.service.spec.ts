import { AdminConfigDto, SystemConfig, defaults } from 'src/dtos/config.dto.js';
import { AssetFileType, JobName, JobStatus, UserMetadataKey } from 'src/enum.js';
import { Resource } from 'src/resource-paths.js';
import { NotificationService } from 'src/services/notification.service.js';
import { AlbumFactory } from 'test/factories/album.factory.js';
import { AssetFileFactory } from 'test/factories/asset-file.factory.js';
import { AssetFactory } from 'test/factories/asset.factory.js';
import { AuthFactory } from 'test/factories/auth.factory.js';
import { UserFactory } from 'test/factories/user.factory.js';
import { notificationStub } from 'test/fixtures/notification.stub.js';
import { userStub } from 'test/fixtures/user.stub.js';
import { getForAlbum } from 'test/mappers.js';
import { newUuid } from 'test/small.factory.js';
import { ServiceMocks, expectResourceEvents, newTestService } from 'test/utils.js';

const configs = {
  smtpDisabled: Object.freeze<SystemConfig>({
    ...defaults,
    notifications: {
      ...defaults.notifications,
      smtp: {
        ...defaults.notifications.smtp,
        enabled: false,
      },
    },
  }),
  smtpEnabled: Object.freeze<SystemConfig>({
    ...defaults,
    notifications: {
      ...defaults.notifications,
      smtp: {
        ...defaults.notifications.smtp,
        enabled: true,
      },
    },
  }),
  smtpTransport: Object.freeze<SystemConfig>({
    ...defaults,
    notifications: {
      ...defaults.notifications,
      smtp: {
        ...defaults.notifications.smtp,
        enabled: true,
        transport: {
          ignoreCert: false,
          host: 'localhost',
          port: 587,
          secure: false,
          username: 'test',
          password: 'test',
        },
      },
    },
  }),
  appriseEnabled: Object.freeze<SystemConfig>({
    ...defaults,
    notifications: {
      ...defaults.notifications,
      apprise: { ...defaults.notifications.apprise, enabled: true, url: 'http://apprise:8000', configId: 'immich' },
    },
  }),
};

const appriseConfig = (apprise: Partial<SystemConfig['notifications']['apprise']> = {}) => ({
  notifications: { apprise: { enabled: true, url: 'http://apprise:8000', configId: 'immich', ...apprise } },
});

const withPreferences = (value: object) => ({
  ...userStub.user1,
  metadata: [{ key: UserMetadataKey.Preferences, value }],
});

describe(NotificationService.name, () => {
  let sut: NotificationService;
  let mocks: ServiceMocks;

  beforeEach(() => {
    ({ sut, mocks } = newTestService(NotificationService));
  });

  it('should work', () => {
    expect(sut).toBeDefined();
  });

  describe('updateAll', () => {
    it('should tell only the notification owner', async () => {
      const auth = AuthFactory.create();
      const ids = [newUuid(), newUuid()];
      mocks.access.notification.checkOwnerAccess.mockResolvedValue(new Set(ids));
      mocks.notification.updateAll.mockResolvedValue();

      await sut.updateAll(auth, { ids, readAt: new Date() });

      expectResourceEvents(mocks, { userIds: [auth.user.id], changed: [Resource.notifications()] });
    });
  });

  describe('deleteAll', () => {
    it('should tell only the notification owner', async () => {
      const auth = AuthFactory.create();
      const ids = [newUuid(), newUuid()];
      mocks.access.notification.checkOwnerAccess.mockResolvedValue(new Set(ids));
      mocks.notification.deleteAll.mockResolvedValue();

      await sut.deleteAll(auth, { ids });

      expectResourceEvents(mocks, { userIds: [auth.user.id], deleted: ids.map((id) => Resource.notification({ id })) });
    });
  });

  describe('update', () => {
    it('should tell only the notification owner', async () => {
      const auth = AuthFactory.create();
      const id = newUuid();
      mocks.access.notification.checkOwnerAccess.mockResolvedValue(new Set([id]));
      mocks.notification.update.mockResolvedValue({ ...notificationStub.albumEvent, id });

      await sut.update(auth, id, { readAt: new Date() });

      expectResourceEvents(mocks, { userIds: [auth.user.id], changed: [Resource.notification({ id })] });
    });
  });

  describe('delete', () => {
    it('should tell only the notification owner', async () => {
      const auth = AuthFactory.create();
      const id = newUuid();
      mocks.access.notification.checkOwnerAccess.mockResolvedValue(new Set([id]));
      mocks.notification.delete.mockResolvedValue();

      await sut.delete(auth, id);
      expectResourceEvents(mocks, { userIds: [auth.user.id], deleted: [Resource.notification({ id })] });
    });
  });

  describe('onConfigUpdate', () => {
    it('should emit client and server events', () => {
      const update = { oldConfig: defaults, newConfig: defaults };
      expect(sut.onConfigUpdate(update)).toBeUndefined();
      expect(mocks.websocket.clientBroadcast).toHaveBeenCalledWith('on_config_update');
      expect(mocks.websocket.serverSend).toHaveBeenCalledWith('ConfigUpdate', update);
    });
  });

  describe('onLibraryCreate', () => {
    it('should relay the event to other servers', () => {
      sut.onLibraryCreate({ id: 'library-id' });
      expect(mocks.websocket.serverSend).toHaveBeenCalledWith('LibraryCreate', { id: 'library-id' });
    });
  });

  describe('onLibraryUpdate', () => {
    it('should relay the event to other servers', () => {
      sut.onLibraryUpdate({ id: 'library-id' });
      expect(mocks.websocket.serverSend).toHaveBeenCalledWith('LibraryUpdate', { id: 'library-id' });
    });
  });

  describe('onLibraryDelete', () => {
    it('should relay the event to other servers', () => {
      sut.onLibraryDelete({ id: 'library-id' });
      expect(mocks.websocket.serverSend).toHaveBeenCalledWith('LibraryDelete', { id: 'library-id' });
    });
  });

  describe('onConfigValidateEvent', () => {
    it('validates smtp config when enabling smtp', async () => {
      const oldConfig = configs.smtpDisabled;
      const newConfig = configs.smtpEnabled;

      mocks.email.verifySmtp.mockResolvedValue(true);
      await expect(sut.onConfigValidate({ oldConfig, newConfig })).resolves.not.toThrow();
      expect(mocks.email.verifySmtp).toHaveBeenCalledWith(newConfig.notifications.smtp.transport);
    });

    it('validates smtp config when transport changes', async () => {
      const oldConfig = configs.smtpEnabled;
      const newConfig = configs.smtpTransport;

      mocks.email.verifySmtp.mockResolvedValue(true);
      await expect(sut.onConfigValidate({ oldConfig, newConfig })).resolves.not.toThrow();
      expect(mocks.email.verifySmtp).toHaveBeenCalledWith(newConfig.notifications.smtp.transport);
    });

    it('skips smtp validation when there are no changes', async () => {
      const oldConfig = { ...configs.smtpEnabled };
      const newConfig = { ...configs.smtpEnabled };

      await expect(sut.onConfigValidate({ oldConfig, newConfig })).resolves.not.toThrow();
      expect(mocks.email.verifySmtp).not.toHaveBeenCalled();
    });

    it('skips smtp validation with DTO when there are no changes', async () => {
      const oldConfig = { ...configs.smtpEnabled };
      const newConfig = configs.smtpEnabled as AdminConfigDto;

      await expect(sut.onConfigValidate({ oldConfig, newConfig })).resolves.not.toThrow();
      expect(mocks.email.verifySmtp).not.toHaveBeenCalled();
    });

    it('skips smtp validation when smtp is disabled', async () => {
      const oldConfig = { ...configs.smtpEnabled };
      const newConfig = { ...configs.smtpDisabled };

      await expect(sut.onConfigValidate({ oldConfig, newConfig })).resolves.not.toThrow();
      expect(mocks.email.verifySmtp).not.toHaveBeenCalled();
    });

    it('should fail if smtp configuration is invalid', async () => {
      const oldConfig = configs.smtpDisabled;
      const newConfig = configs.smtpEnabled;

      mocks.email.verifySmtp.mockRejectedValue(new Error('getaddrinfo ENOTFOUND smtp.example.com'));
      await expect(sut.onConfigValidate({ oldConfig, newConfig })).rejects.toThrow(
        'Invalid SMTP configuration: getaddrinfo ENOTFOUND smtp.example.com',
      );
    });

    it('verifies the apprise config when it is enabled', async () => {
      const newConfig = configs.appriseEnabled;
      mocks.apprise.verify.mockResolvedValue();

      await expect(sut.onConfigValidate({ oldConfig: defaults, newConfig })).resolves.not.toThrow();
      expect(mocks.apprise.verify).toHaveBeenCalledWith(newConfig.notifications.apprise);
    });

    it('skips apprise verification when nothing changed', async () => {
      const config = configs.appriseEnabled;

      await expect(sut.onConfigValidate({ oldConfig: config, newConfig: { ...config } })).resolves.not.toThrow();
      expect(mocks.apprise.verify).not.toHaveBeenCalled();
    });

    it('skips apprise verification when apprise is disabled', async () => {
      await expect(
        sut.onConfigValidate({ oldConfig: configs.appriseEnabled, newConfig: defaults }),
      ).resolves.not.toThrow();
      expect(mocks.apprise.verify).not.toHaveBeenCalled();
    });

    it('rejects an apprise config that fails verification', async () => {
      mocks.apprise.verify.mockRejectedValue(new Error('Authentication failed'));

      await expect(sut.onConfigValidate({ oldConfig: defaults, newConfig: configs.appriseEnabled })).rejects.toThrow(
        'Apprise check failed: Authentication failed',
      );
    });
  });

  describe('onAssetHide', () => {
    it('should send connected clients an event', () => {
      sut.onAssetHide({ assetId: 'asset-id', userId: 'user-id' });
      expect(mocks.websocket.clientSend).toHaveBeenCalledWith('on_asset_hidden', 'user-id', 'asset-id');
    });
  });

  describe('onAssetShow', () => {
    it('should queue the generate thumbnail job', async () => {
      await sut.onAssetShow({ assetId: 'asset-id', userId: 'user-id' });
      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.AssetGenerateThumbnails,
        data: { id: 'asset-id', notify: true },
      });
    });
  });

  describe('onUserSignupEvent', () => {
    it('skips when notify is false', async () => {
      await sut.onUserSignup({ id: '', notify: false });
      expect(mocks.job.queue).not.toHaveBeenCalled();
    });

    it('should queue notify signup event if notify is true', async () => {
      await sut.onUserSignup({ id: '', notify: true });
      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.NotifyUserSignup,
        data: { id: '', password: undefined },
      });
    });
  });

  describe('onAlbumUpdateEvent', () => {
    it('should send a websocket event to every user and queue notify jobs for recipients', async () => {
      await sut.onAlbumUpdate({ id: 'album', userIds: ['1', '42'], recipientIds: ['42'] });
      expect(mocks.websocket.clientSend).toHaveBeenCalledWith('on_album_update', '1', 'album');
      expect(mocks.websocket.clientSend).toHaveBeenCalledWith('on_album_update', '42', 'album');
      expect(mocks.job.queue).toHaveBeenCalledExactlyOnceWith({
        name: JobName.NotifyAlbumUpdate,
        data: { id: 'album', recipientId: '42', delay: 300_000 },
      });
    });

    it('should not queue email jobs when there are no recipients', async () => {
      await sut.onAlbumUpdate({ id: 'album', userIds: ['1'], recipientIds: [] });
      expect(mocks.websocket.clientSend).toHaveBeenCalledWith('on_album_update', '1', 'album');
      expect(mocks.job.queue).not.toHaveBeenCalled();
    });
  });

  describe('onAlbumInviteEvent', () => {
    it('should queue notify album invite event', async () => {
      await sut.onAlbumInvite({ id: '', userId: '42', senderName: 'foo' });
      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.NotifyAlbumInvite,
        data: { id: '', recipientId: '42', senderName: 'foo' },
      });
    });
  });

  describe('onSessionDeleteEvent', () => {
    it('should send a on_session_delete client event', () => {
      vi.useFakeTimers();
      sut.onSessionDelete({ sessionId: 'id' });
      expect(mocks.websocket.clientSend).not.toHaveBeenCalled();

      vi.advanceTimersByTime(500);

      expect(mocks.websocket.clientSend).toHaveBeenCalledWith('on_session_delete', 'id', 'id');
    });
  });

  describe('onAssetTrash', () => {
    it('should send connected clients an websocket', () => {
      sut.onAssetTrash({ assetId: 'asset-id', userId: 'user-id' });
      expect(mocks.websocket.clientSend).toHaveBeenCalledWith('on_asset_trash', 'user-id', ['asset-id']);
    });
  });

  describe('onAssetDelete', () => {
    it('should send connected clients an event', () => {
      sut.onAssetDelete({ assetId: 'asset-id', userId: 'user-id' });
      expect(mocks.websocket.clientSend).toHaveBeenCalledWith('on_asset_delete', 'user-id', 'asset-id');
    });
  });

  describe('onAssetsTrash', () => {
    it('should send connected clients an event', () => {
      sut.onAssetsTrash({ assetIds: ['asset-id'], userId: 'user-id' });
      expect(mocks.websocket.clientSend).toHaveBeenCalledWith('on_asset_trash', 'user-id', ['asset-id']);
    });
  });

  describe('onAssetsRestore', () => {
    it('should send connected clients an event', () => {
      sut.onAssetsRestore({ assetIds: ['asset-id'], userId: 'user-id' });
      expect(mocks.websocket.clientSend).toHaveBeenCalledWith('on_asset_restore', 'user-id', ['asset-id']);
    });
  });

  describe('onStackCreate', () => {
    it('should send connected clients an event', () => {
      sut.onStackCreate({ stackId: 'stack-id', userId: 'user-id' });
      expect(mocks.websocket.clientSend).toHaveBeenCalledWith('on_asset_stack_update', 'user-id');
    });
  });

  describe('onStackUpdate', () => {
    it('should send connected clients an event', () => {
      sut.onStackUpdate({ stackId: 'stack-id', userId: 'user-id' });
      expect(mocks.websocket.clientSend).toHaveBeenCalledWith('on_asset_stack_update', 'user-id');
    });
  });

  describe('onStackDelete', () => {
    it('should send connected clients an event', () => {
      sut.onStackDelete({ stackId: 'stack-id', userId: 'user-id' });
      expect(mocks.websocket.clientSend).toHaveBeenCalledWith('on_asset_stack_update', 'user-id');
    });
  });

  describe('onStacksDelete', () => {
    it('should send connected clients an event', () => {
      sut.onStacksDelete({ stackIds: ['stack-id'], userId: 'user-id' });
      expect(mocks.websocket.clientSend).toHaveBeenCalledWith('on_asset_stack_update', 'user-id');
    });
  });

  describe('handleUserSignup', () => {
    it('should skip if user could not be found', async () => {
      await expect(sut.handleUserSignup({ id: '' })).resolves.toBe(JobStatus.Skipped);
    });

    it('should be successful', async () => {
      mocks.user.get.mockResolvedValue(userStub.admin);
      mocks.systemMetadata.get.mockResolvedValue({ server: {} });
      mocks.email.renderEmail.mockResolvedValue({ html: '', text: '' });

      await expect(sut.handleUserSignup({ id: '' })).resolves.toBe(JobStatus.Success);
      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.SendMail,
        data: expect.objectContaining({ subject: 'Welcome to Immich' }),
      });
    });
  });

  describe('handleAlbumInvite', () => {
    it('should skip if album could not be found', async () => {
      await expect(sut.handleAlbumInvite({ id: '', recipientId: '', senderName: 'foo' })).resolves.toBe(
        JobStatus.Skipped,
      );
      expect(mocks.user.get).not.toHaveBeenCalled();
    });

    it('should skip if recipient could not be found', async () => {
      mocks.album.getById.mockResolvedValue(getForAlbum(AlbumFactory.create()));

      await expect(sut.handleAlbumInvite({ id: '', recipientId: '', senderName: 'foo' })).resolves.toBe(
        JobStatus.Skipped,
      );
      expect(mocks.job.queue).not.toHaveBeenCalled();
    });

    it('should skip if the recipient has email notifications disabled', async () => {
      mocks.album.getById.mockResolvedValue(getForAlbum(AlbumFactory.create()));
      mocks.user.get.mockResolvedValue({
        ...userStub.user1,
        metadata: [
          {
            key: UserMetadataKey.Preferences,
            value: { emailNotifications: { enabled: false, albumInvite: true } },
          },
        ],
      });
      mocks.notification.create.mockResolvedValue(notificationStub.albumEvent);

      await expect(sut.handleAlbumInvite({ id: '', recipientId: '', senderName: 'foo' })).resolves.toBe(
        JobStatus.Skipped,
      );
    });

    it('should skip if the recipient has email notifications for album invite disabled', async () => {
      mocks.album.getById.mockResolvedValue(getForAlbum(AlbumFactory.create()));
      mocks.user.get.mockResolvedValue({
        ...userStub.user1,
        metadata: [
          {
            key: UserMetadataKey.Preferences,
            value: { emailNotifications: { enabled: true, albumInvite: false } },
          },
        ],
      });
      mocks.notification.create.mockResolvedValue(notificationStub.albumEvent);

      await expect(sut.handleAlbumInvite({ id: '', recipientId: '', senderName: 'foo' })).resolves.toBe(
        JobStatus.Skipped,
      );
    });

    it('should send invite email', async () => {
      mocks.album.getById.mockResolvedValue(getForAlbum(AlbumFactory.create()));
      mocks.user.get.mockResolvedValue({
        ...userStub.user1,
        metadata: [
          {
            key: UserMetadataKey.Preferences,
            value: { emailNotifications: { enabled: true, albumInvite: true } },
          },
        ],
      });
      mocks.systemMetadata.get.mockResolvedValue({ server: {} });
      mocks.notification.create.mockResolvedValue(notificationStub.albumEvent);
      mocks.email.renderEmail.mockResolvedValue({ html: '', text: '' });

      await expect(sut.handleAlbumInvite({ id: '', recipientId: '', senderName: 'foo' })).resolves.toBe(
        JobStatus.Success,
      );
      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.SendMail,
        data: expect.objectContaining({ subject: expect.stringContaining('You have been added to a shared album') }),
      });
    });

    it('should send invite email without album thumbnail if thumbnail asset does not exist', async () => {
      const album = AlbumFactory.create({ albumThumbnailAssetId: newUuid() });
      mocks.album.getById.mockResolvedValue(getForAlbum(album));
      mocks.user.get.mockResolvedValue({
        ...userStub.user1,
        metadata: [
          {
            key: UserMetadataKey.Preferences,
            value: { emailNotifications: { enabled: true, albumInvite: true } },
          },
        ],
      });
      mocks.systemMetadata.get.mockResolvedValue({ server: {} });
      mocks.notification.create.mockResolvedValue(notificationStub.albumEvent);
      mocks.email.renderEmail.mockResolvedValue({ html: '', text: '' });
      mocks.assetJob.getAlbumThumbnailFiles.mockResolvedValue([]);

      await expect(sut.handleAlbumInvite({ id: '', recipientId: '', senderName: 'foo' })).resolves.toBe(
        JobStatus.Success,
      );
      expect(mocks.assetJob.getAlbumThumbnailFiles).toHaveBeenCalledWith(
        album.albumThumbnailAssetId,
        AssetFileType.Thumbnail,
      );
      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.SendMail,
        data: expect.objectContaining({
          subject: expect.stringContaining('You have been added to a shared album'),
          imageAttachments: undefined,
        }),
      });
    });

    it('should send invite email with album thumbnail as jpeg', async () => {
      const assetFile = AssetFileFactory.create({ type: AssetFileType.Thumbnail });
      const album = AlbumFactory.create({ albumThumbnailAssetId: assetFile.assetId });
      mocks.album.getById.mockResolvedValue(getForAlbum(album));
      mocks.user.get.mockResolvedValue({
        ...userStub.user1,
        metadata: [
          {
            key: UserMetadataKey.Preferences,
            value: { emailNotifications: { enabled: true, albumInvite: true } },
          },
        ],
      });
      mocks.systemMetadata.get.mockResolvedValue({ server: {} });
      mocks.notification.create.mockResolvedValue(notificationStub.albumEvent);
      mocks.email.renderEmail.mockResolvedValue({ html: '', text: '' });
      mocks.assetJob.getAlbumThumbnailFiles.mockResolvedValue([assetFile]);

      await expect(sut.handleAlbumInvite({ id: '', recipientId: '', senderName: 'foo' })).resolves.toBe(
        JobStatus.Success,
      );
      expect(mocks.assetJob.getAlbumThumbnailFiles).toHaveBeenCalledWith(
        album.albumThumbnailAssetId,
        AssetFileType.Thumbnail,
      );
      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.SendMail,
        data: expect.objectContaining({
          subject: expect.stringContaining('You have been added to a shared album'),
          imageAttachments: [{ filename: 'album-thumbnail.jpg', path: expect.anything(), cid: expect.anything() }],
        }),
      });
    });

    it('should send invite email with album thumbnail and arbitrary extension', async () => {
      const asset = AssetFactory.from().file({ type: AssetFileType.Thumbnail }).build();
      const album = AlbumFactory.from({ albumThumbnailAssetId: asset.id })
        .asset(asset, (builder) => builder.exif())
        .build();
      mocks.album.getById.mockResolvedValue(getForAlbum(album));
      mocks.user.get.mockResolvedValue({
        ...userStub.user1,
        metadata: [
          {
            key: UserMetadataKey.Preferences,
            value: { emailNotifications: { enabled: true, albumInvite: true } },
          },
        ],
      });
      mocks.systemMetadata.get.mockResolvedValue({ server: {} });
      mocks.notification.create.mockResolvedValue(notificationStub.albumEvent);
      mocks.email.renderEmail.mockResolvedValue({ html: '', text: '' });
      mocks.assetJob.getAlbumThumbnailFiles.mockResolvedValue([asset.files[0]]);

      await expect(sut.handleAlbumInvite({ id: '', recipientId: '', senderName: 'foo' })).resolves.toBe(
        JobStatus.Success,
      );
      expect(mocks.assetJob.getAlbumThumbnailFiles).toHaveBeenCalledWith(
        album.albumThumbnailAssetId,
        AssetFileType.Thumbnail,
      );
      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.SendMail,
        data: expect.objectContaining({
          subject: expect.stringContaining('You have been added to a shared album'),
          imageAttachments: [{ filename: 'album-thumbnail.jpg', path: expect.anything(), cid: expect.anything() }],
        }),
      });
    });
  });

  describe('apprise album notifications', () => {
    beforeEach(() => {
      mocks.album.getById.mockResolvedValue(getForAlbum(AlbumFactory.create()));
      mocks.notification.create.mockResolvedValue(notificationStub.albumEvent);
      mocks.email.renderEmail.mockResolvedValue({ html: '', text: '' });
    });

    it('queues an invite without the URLs in the job data', async () => {
      mocks.user.get.mockResolvedValue(
        withPreferences({ appriseNotifications: { enabled: true, urls: ['json://alice'] } }),
      );
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig());

      await sut.handleAlbumInvite({ id: '', recipientId: '', senderName: 'foo' });

      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.SendApprise,
        data: {
          recipientId: userStub.user1.id,
          title: 'Shared Album Invitation',
          body: expect.stringContaining('foo shared an album'),
        },
      });
    });

    it('queues an update for the recipient', async () => {
      mocks.user.get.mockResolvedValue(
        withPreferences({ appriseNotifications: { enabled: true, urls: ['json://alice'] } }),
      );
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig());
      mocks.assetJob.getAlbumThumbnailFiles.mockResolvedValue([]);

      await sut.handleAlbumUpdate({ id: '', recipientId: '' });

      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.SendApprise,
        data: expect.objectContaining({ recipientId: userStub.user1.id, title: 'Shared Album Update' }),
      });
    });

    it('does not queue apprise when the user has no URLs', async () => {
      mocks.user.get.mockResolvedValue(withPreferences({ appriseNotifications: { enabled: true } }));
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig());

      await sut.handleAlbumInvite({ id: '', recipientId: '', senderName: 'foo' });

      expect(mocks.job.queue).not.toHaveBeenCalledWith(expect.objectContaining({ name: JobName.SendApprise }));
    });

    it('does not queue apprise until the user turns it on', async () => {
      mocks.user.get.mockResolvedValue(withPreferences({ appriseNotifications: { urls: ['json://alice'] } }));
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig());

      await sut.handleAlbumInvite({ id: '', recipientId: '', senderName: 'foo' });

      expect(mocks.job.queue).not.toHaveBeenCalledWith(expect.objectContaining({ name: JobName.SendApprise }));
    });

    it('still queues apprise when email notifications are off', async () => {
      mocks.user.get.mockResolvedValue(
        withPreferences({
          emailNotifications: { enabled: false },
          appriseNotifications: { enabled: true, urls: ['json://alice'] },
        }),
      );
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig());

      await expect(sut.handleAlbumInvite({ id: '', recipientId: '', senderName: 'foo' })).resolves.toBe(
        JobStatus.Skipped,
      );
      expect(mocks.job.queue).toHaveBeenCalledWith(expect.objectContaining({ name: JobName.SendApprise }));
      expect(mocks.job.queue).not.toHaveBeenCalledWith(expect.objectContaining({ name: JobName.SendMail }));
    });

    it('does not queue apprise when the user turned it off', async () => {
      mocks.user.get.mockResolvedValue(
        withPreferences({ appriseNotifications: { enabled: true, urls: ['json://alice'], albumInvite: false } }),
      );
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig());

      await sut.handleAlbumInvite({ id: '', recipientId: '', senderName: 'foo' });

      expect(mocks.job.queue).not.toHaveBeenCalledWith(expect.objectContaining({ name: JobName.SendApprise }));
      expect(mocks.job.queue).toHaveBeenCalledWith(expect.objectContaining({ name: JobName.SendMail }));
    });

    it('does not queue apprise when it is disabled', async () => {
      mocks.user.get.mockResolvedValue(
        withPreferences({ appriseNotifications: { enabled: true, urls: ['json://alice'] } }),
      );
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig({ enabled: false }));

      await sut.handleAlbumInvite({ id: '', recipientId: '', senderName: 'foo' });

      expect(mocks.job.queue).not.toHaveBeenCalledWith(expect.objectContaining({ name: JobName.SendApprise }));
      expect(mocks.job.queue).toHaveBeenCalledWith(expect.objectContaining({ name: JobName.SendMail }));
    });

    it('queues a notification for a user who chose a tag', async () => {
      mocks.user.get.mockResolvedValue(
        withPreferences({ appriseNotifications: { enabled: true, useServerConfig: true, tag: 'family' } }),
      );
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig());

      await sut.handleAlbumInvite({ id: '', recipientId: '', senderName: 'foo' });

      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.SendApprise,
        data: {
          recipientId: userStub.user1.id,
          title: 'Shared Album Invitation',
          body: expect.stringContaining('foo shared an album'),
        },
      });
    });

    it('does not queue apprise when no tag is chosen', async () => {
      mocks.user.get.mockResolvedValue(
        withPreferences({ appriseNotifications: { enabled: true, urls: ['json://alice'], useServerConfig: true } }),
      );
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig());

      await sut.handleAlbumInvite({ id: '', recipientId: '', senderName: 'foo' });

      expect(mocks.job.queue).not.toHaveBeenCalledWith(expect.objectContaining({ name: JobName.SendApprise }));
    });

    it("queues for the user's URLs when the administrator has no config ID set", async () => {
      mocks.user.get.mockResolvedValue(
        withPreferences({
          appriseNotifications: { enabled: true, urls: ['json://alice'], useServerConfig: true, tag: 'family' },
        }),
      );
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig({ configId: '' }));

      await sut.handleAlbumInvite({ id: '', recipientId: '', senderName: 'foo' });

      expect(mocks.job.queue).toHaveBeenCalledWith(expect.objectContaining({ name: JobName.SendApprise }));
    });

    it('does not queue apprise for a tag when the administrator has no config ID set', async () => {
      mocks.user.get.mockResolvedValue(
        withPreferences({ appriseNotifications: { enabled: true, useServerConfig: true, tag: 'family' } }),
      );
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig({ configId: '' }));

      await sut.handleAlbumInvite({ id: '', recipientId: '', senderName: 'foo' });

      expect(mocks.job.queue).not.toHaveBeenCalledWith(expect.objectContaining({ name: JobName.SendApprise }));
    });
  });

  describe('getAppriseTags', () => {
    it('lists the tags in the server configuration', async () => {
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig());
      mocks.apprise.getTags.mockResolvedValue(['family', 'me']);

      await expect(sut.getAppriseTags()).resolves.toEqual({ enabled: true, tags: ['family', 'me'] });
      expect(mocks.apprise.getTags).toHaveBeenCalledWith(expect.objectContaining({ configId: 'immich' }));
    });

    it.each([
      ['apprise is disabled', { enabled: false }],
      ['no config ID is set', { configId: '' }],
    ])('is not available when %s', async (_, apprise) => {
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig(apprise));

      await expect(sut.getAppriseTags()).resolves.toEqual({ enabled: false, tags: [] });
      expect(mocks.apprise.getTags).not.toHaveBeenCalled();
    });

    it('lists no tags when the configuration is locked', async () => {
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig());
      mocks.apprise.getTags.mockRejectedValue(new Error('Access denied'));

      await expect(sut.getAppriseTags()).resolves.toEqual({ enabled: true, tags: [] });
    });
  });

  describe('handleAlbumUpdate', () => {
    it('should skip if album could not be found', async () => {
      await expect(sut.handleAlbumUpdate({ id: '', recipientId: '1' })).resolves.toBe(JobStatus.Skipped);
      expect(mocks.user.get).not.toHaveBeenCalled();
    });

    it('should skip if owner could not be found', async () => {
      mocks.album.getById.mockResolvedValue(getForAlbum(AlbumFactory.from().owner({ id: 'non-existent' }).build()));

      await expect(sut.handleAlbumUpdate({ id: '', recipientId: '1' })).resolves.toBe(JobStatus.Skipped);
      expect(mocks.systemMetadata.get).not.toHaveBeenCalled();
    });

    it('should skip recipient that could not be looked up', async () => {
      const album = AlbumFactory.from().albumUser({ userId: 'non-existent' }).build();
      mocks.album.getById.mockResolvedValue(getForAlbum(album));
      mocks.notification.create.mockResolvedValue(notificationStub.albumEvent);
      mocks.email.renderEmail.mockResolvedValue({ html: '', text: '' });
      mocks.assetJob.getAlbumThumbnailFiles.mockResolvedValue([]);

      await sut.handleAlbumUpdate({ id: '', recipientId: 'non-existent' });
      expect(mocks.user.get).toHaveBeenCalledWith('non-existent', { withDeleted: false });
      expect(mocks.email.renderEmail).not.toHaveBeenCalled();
    });

    it('should skip recipient with disabled email notifications', async () => {
      const user = UserFactory.from()
        .metadata({
          key: UserMetadataKey.Preferences,
          value: { emailNotifications: { enabled: false, albumUpdate: true } },
        })
        .build();
      const album = AlbumFactory.from().albumUser({ userId: user.id }).build();
      mocks.album.getById.mockResolvedValue(getForAlbum(album));
      mocks.user.get.mockResolvedValue(user);
      mocks.notification.create.mockResolvedValue(notificationStub.albumEvent);
      mocks.email.renderEmail.mockResolvedValue({ html: '', text: '' });
      mocks.assetJob.getAlbumThumbnailFiles.mockResolvedValue([]);

      await sut.handleAlbumUpdate({ id: '', recipientId: user.id });
      expect(mocks.user.get).toHaveBeenCalledWith(user.id, { withDeleted: false });
      expect(mocks.email.renderEmail).not.toHaveBeenCalled();
    });

    it('should skip recipient with disabled email notifications for the album update event', async () => {
      const user = UserFactory.from()
        .metadata({
          key: UserMetadataKey.Preferences,
          value: { emailNotifications: { enabled: true, albumUpdate: false } },
        })
        .build();
      const album = AlbumFactory.from().albumUser({ userId: user.id }).build();
      mocks.album.getById.mockResolvedValue(getForAlbum(album));
      mocks.user.get.mockResolvedValue(user);
      mocks.notification.create.mockResolvedValue(notificationStub.albumEvent);
      mocks.email.renderEmail.mockResolvedValue({ html: '', text: '' });
      mocks.assetJob.getAlbumThumbnailFiles.mockResolvedValue([]);

      await sut.handleAlbumUpdate({ id: '', recipientId: user.id });
      expect(mocks.user.get).toHaveBeenCalledWith(user.id, { withDeleted: false });
      expect(mocks.email.renderEmail).not.toHaveBeenCalled();
    });

    it('should send email', async () => {
      const user = UserFactory.create();
      const album = AlbumFactory.from().albumUser({ userId: user.id }).build();
      mocks.album.getById.mockResolvedValue(getForAlbum(album));
      mocks.user.get.mockResolvedValue(user);
      mocks.notification.create.mockResolvedValue(notificationStub.albumEvent);
      mocks.email.renderEmail.mockResolvedValue({ html: '', text: '' });
      mocks.assetJob.getAlbumThumbnailFiles.mockResolvedValue([]);

      await sut.handleAlbumUpdate({ id: '', recipientId: user.id });
      expect(mocks.user.get).toHaveBeenCalledWith(user.id, { withDeleted: false });
      expect(mocks.email.renderEmail).toHaveBeenCalled();
      expect(mocks.job.queue).toHaveBeenCalled();
    });

    it('should add new recipients for new images if job is already queued', async () => {
      await sut.onAlbumUpdate({ id: '1', userIds: ['2'], recipientIds: ['2'] });
      expect(mocks.job.removeJob).toHaveBeenCalledWith(JobName.NotifyAlbumUpdate, '1/2');
      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.NotifyAlbumUpdate,
        data: {
          id: '1',
          delay: 300_000,
          recipientId: '2',
        },
      });
    });
  });

  describe('handleSendEmail', () => {
    it('should skip if smtp notifications are disabled', async () => {
      mocks.systemMetadata.get.mockResolvedValue({ notifications: { smtp: { enabled: false } } });
      await expect(sut.handleSendEmail({ html: '', subject: '', text: '', to: '' })).resolves.toBe(JobStatus.Skipped);
    });

    it('should send mail successfully', async () => {
      mocks.systemMetadata.get.mockResolvedValue({
        notifications: { smtp: { enabled: true, from: 'test@immich.app' } },
      });
      mocks.email.sendEmail.mockResolvedValue({ messageId: '', response: '' });

      await expect(sut.handleSendEmail({ html: '', subject: '', text: '', to: '' })).resolves.toBe(JobStatus.Success);
      expect(mocks.email.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ replyTo: 'test@immich.app' }));
    });

    it('should send mail with replyTo successfully', async () => {
      mocks.systemMetadata.get.mockResolvedValue({
        notifications: { smtp: { enabled: true, from: 'test@immich.app', replyTo: 'demo@immich.app' } },
      });
      mocks.email.sendEmail.mockResolvedValue({ messageId: '', response: '' });

      await expect(sut.handleSendEmail({ html: '', subject: '', text: '', to: '' })).resolves.toBe(JobStatus.Success);
      expect(mocks.email.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ replyTo: 'demo@immich.app' }));
    });
  });

  describe('handleSendApprise', () => {
    const job = { recipientId: userStub.user1.id, title: 'title', body: 'body' };

    beforeEach(() => {
      mocks.user.get.mockResolvedValue(
        withPreferences({ appriseNotifications: { enabled: true, urls: ['json://alice'] } }),
      );
    });

    it('skips when apprise is disabled', async () => {
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig({ enabled: false }));

      await expect(sut.handleSendApprise(job)).resolves.toBe(JobStatus.Skipped);
      expect(mocks.apprise.notify).not.toHaveBeenCalled();
    });

    it('skips when the URL is missing', async () => {
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig({ url: '' }));

      await expect(sut.handleSendApprise(job)).resolves.toBe(JobStatus.Skipped);
      expect(mocks.apprise.notify).not.toHaveBeenCalled();
    });

    it("sends to the user's URLs", async () => {
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig());
      mocks.apprise.notify.mockResolvedValue();

      await expect(sut.handleSendApprise(job)).resolves.toBe(JobStatus.Success);
      expect(mocks.user.get).toHaveBeenCalledWith(userStub.user1.id, { withDeleted: false });
      expect(mocks.apprise.notify).toHaveBeenCalledWith(expect.objectContaining({ url: 'http://apprise:8000' }), {
        title: 'title',
        body: 'body',
        urls: ['json://alice'],
      });
    });

    it('passes errors on to the job queue', async () => {
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig());
      mocks.apprise.notify.mockRejectedValue(new Error('boom'));

      await expect(sut.handleSendApprise(job)).rejects.toThrow('boom');
    });

    it("sends only to the user's tag through the server configuration", async () => {
      mocks.user.get.mockResolvedValue(
        withPreferences({
          appriseNotifications: { enabled: true, urls: ['json://alice'], useServerConfig: true, tag: 'family' },
        }),
      );
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig());
      mocks.apprise.notifyTag.mockResolvedValue();

      await expect(sut.handleSendApprise(job)).resolves.toBe(JobStatus.Success);
      expect(mocks.apprise.notifyTag).toHaveBeenCalledWith(expect.objectContaining({ configId: 'immich' }), {
        title: 'title',
        body: 'body',
        tag: 'family',
      });
      expect(mocks.apprise.notify).not.toHaveBeenCalled();
    });

    it("falls back to the user's URLs when the config ID was removed", async () => {
      mocks.user.get.mockResolvedValue(
        withPreferences({
          appriseNotifications: { enabled: true, urls: ['json://alice'], useServerConfig: true, tag: 'family' },
        }),
      );
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig({ configId: '' }));
      mocks.apprise.notify.mockResolvedValue();

      await expect(sut.handleSendApprise(job)).resolves.toBe(JobStatus.Success);
      expect(mocks.apprise.notify).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ urls: ['json://alice'] }),
      );
      expect(mocks.apprise.notifyTag).not.toHaveBeenCalled();
    });

    it('skips when the user no longer exists', async () => {
      mocks.user.get.mockResolvedValue(void 0);
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig());

      await expect(sut.handleSendApprise(job)).resolves.toBe(JobStatus.Skipped);
      expect(mocks.apprise.notify).not.toHaveBeenCalled();
    });

    it('skips when the user turned apprise off before it was sent', async () => {
      mocks.user.get.mockResolvedValue(
        withPreferences({ appriseNotifications: { enabled: false, urls: ['json://alice'] } }),
      );
      mocks.systemMetadata.get.mockResolvedValue(appriseConfig());

      await expect(sut.handleSendApprise(job)).resolves.toBe(JobStatus.Skipped);
      expect(mocks.apprise.notify).not.toHaveBeenCalled();
    });
  });
});
