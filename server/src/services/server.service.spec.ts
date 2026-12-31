import { SystemMetadataKey } from 'src/enum.js';
import { Resource } from 'src/resource-paths.js';
import { ServerService } from 'src/services/server.service.js';
import { mockEnvData } from 'test/repositories/config.repository.mock.js';
import { mockAdmins } from 'test/repositories/user.repository.mock.js';
import { ServiceMocks, expectResourceEvents, newTestService } from 'test/utils.js';

describe(ServerService.name, () => {
  let sut: ServerService;
  let mocks: ServiceMocks;

  beforeEach(() => {
    ({ sut, mocks } = newTestService(ServerService));
  });

  it('should work', () => {
    expect(sut).toBeDefined();
  });

  describe('getStorage', () => {
    it('should format disk space in decimal units and preserve raw byte counts', async () => {
      mocks.storage.checkDiskUsage.mockResolvedValue({
        free: 549_755_813_888,
        available: 500_000_000_000,
        total: 1_099_511_627_776,
      });

      await expect(sut.getStorage()).resolves.toEqual({
        diskAvailable: '500.0 GB',
        diskAvailableRaw: 500_000_000_000,
        diskSize: '1.1 TB',
        diskSizeRaw: 1_099_511_627_776,
        diskUsagePercentage: 50,
        diskUse: '549.8 GB',
        diskUseRaw: 549_755_813_888,
      });

      expect(mocks.storage.checkDiskUsage).toHaveBeenCalledWith(expect.stringContaining('/data/library'));
    });

    it.each([
      { total: 999, expected: '999 B' },
      { total: 1000, expected: '1.0 KB' },
      { total: 1_000_000, expected: '1.0 MB' },
      { total: 1_000_000_000, expected: '1.0 GB' },
      { total: 1_000_000_000_000, expected: '1.0 TB' },
      { total: 1_000_000_000_000_000, expected: '1.0 PB' },
      { total: 1_000_000_000_000_000_000, expected: '1.0 EB' },
    ])('should format $total bytes as $expected', async ({ total, expected }) => {
      mocks.storage.checkDiskUsage.mockResolvedValue({ free: total, available: total, total });

      await expect(sut.getStorage()).resolves.toEqual({
        diskAvailable: expected,
        diskAvailableRaw: total,
        diskSize: expected,
        diskSizeRaw: total,
        diskUsagePercentage: 0,
        diskUse: '0 B',
        diskUseRaw: 0,
      });
    });
  });

  describe('ping', () => {
    it('should respond with pong', () => {
      expect(sut.ping()).toEqual({ res: 'pong' });
    });
  });

  describe('getFeatures', () => {
    it('should respond the server features', async () => {
      await expect(sut.getFeatures()).resolves.toEqual({
        smartSearch: true,
        duplicateDetection: true,
        facialRecognition: true,
        importFaces: false,
        map: true,
        reverseGeocoding: true,
        oauth: false,
        oauthAutoLaunch: false,
        ocr: true,
        passwordLogin: true,
        search: true,
        sidecar: true,
        configFile: false,
        trash: true,
        email: false,
        realtimeTranscoding: false,
      });
      expect(mocks.systemMetadata.get).toHaveBeenCalled();
    });
  });

  describe('getSystemConfig', () => {
    it('should respond the server configuration', async () => {
      await expect(sut.getSystemConfig()).resolves.toEqual({
        loginPageMessage: '',
        oauthButtonText: 'Login with OAuth',
        oauthAccountManagementUrl: '',
        trashDays: 30,
        userDeleteDelay: 7,
        isInitialized: false,
        isOnboarded: false,
        externalDomain: '',
        publicUsers: true,
        mapDarkStyleUrl: 'https://tiles.immich.cloud/v1/style/dark.json',
        mapLightStyleUrl: 'https://tiles.immich.cloud/v1/style/light.json',
        maintenanceMode: false,
        minFaces: 3,
      });
      expect(mocks.systemMetadata.get).toHaveBeenCalled();
    });

    it('should be initialized once setup is complete', async () => {
      mocks.systemMetadata.get.mockImplementation((key) =>
        Promise.resolve(key === SystemMetadataKey.Setup ? { isComplete: true } : null),
      );

      await expect(sut.getSystemConfig()).resolves.toMatchObject({ isInitialized: true });
    });

    it('should not be initialized when an admin exists but setup is not complete', async () => {
      mocks.user.hasAdmin.mockResolvedValue(true);

      await expect(sut.getSystemConfig()).resolves.toMatchObject({ isInitialized: false });
    });

    it('should be initialized when setup is disabled', async () => {
      mocks.config.getEnv.mockReturnValue(mockEnvData({ setup: { allow: false } }));

      await expect(sut.getSystemConfig()).resolves.toMatchObject({ isInitialized: true });
    });
  });

  describe('getStats', () => {
    it('should total up usage by user', async () => {
      mocks.user.getUserStats.mockResolvedValue([
        {
          userId: 'user1',
          userName: '1 User',
          photos: 10,
          videos: 11,
          usage: 12_345,
          usagePhotos: 1,
          usageVideos: 11_345,
          quotaSizeInBytes: 0,
        },
        {
          userId: 'user2',
          userName: '2 User',
          photos: 10,
          videos: 20,
          usage: 123_456,
          usagePhotos: 100,
          usageVideos: 23_456,
          quotaSizeInBytes: 0,
        },
        {
          userId: 'user3',
          userName: '3 User',
          photos: 100,
          videos: 0,
          usage: 987_654,
          usagePhotos: 900,
          usageVideos: 87_654,
          quotaSizeInBytes: 0,
        },
      ]);

      await expect(sut.getStatistics()).resolves.toEqual({
        photos: 120,
        videos: 31,
        usage: 1_123_455,
        usagePhotos: 1001,
        usageVideos: 122_455,
        usageByUser: [
          {
            photos: 10,
            quotaSizeInBytes: 0,
            usage: 12_345,
            usagePhotos: 1,
            usageVideos: 11_345,
            userName: '1 User',
            userId: 'user1',
            videos: 11,
          },
          {
            photos: 10,
            quotaSizeInBytes: 0,
            usage: 123_456,
            usagePhotos: 100,
            usageVideos: 23_456,
            userName: '2 User',
            userId: 'user2',
            videos: 20,
          },
          {
            photos: 100,
            quotaSizeInBytes: 0,
            usage: 987_654,
            usagePhotos: 900,
            usageVideos: 87_654,
            userName: '3 User',
            userId: 'user3',
            videos: 0,
          },
        ],
      });

      expect(mocks.user.getUserStats).toHaveBeenCalled();
    });
  });

  describe('setLicense', () => {
    it('should save license if valid', async () => {
      mocks.systemMetadata.set.mockResolvedValue();
      mocks.user.getAdminIds.mockResolvedValue([]);

      const license = { licenseKey: 'IMSV-license-key', activationKey: 'activation-key' };
      await sut.setLicense(license);

      expect(mocks.systemMetadata.set).toHaveBeenCalledWith(SystemMetadataKey.License, expect.any(Object));
    });

    it('should tell every admin about the new license', async () => {
      const adminIds = mockAdmins(mocks.user);
      mocks.systemMetadata.set.mockResolvedValue();

      await sut.setLicense({ licenseKey: 'IMSV-license-key', activationKey: 'activation-key' });

      expectResourceEvents(mocks, { userIds: adminIds, changed: [Resource.serverLicense(), Resource.serverAbout()] });
    });

    it('should not save license if invalid', async () => {
      mocks.user.upsertMetadata.mockResolvedValue();

      const license = { licenseKey: 'license-key', activationKey: 'activation-key' };
      const call = sut.setLicense(license);
      await expect(call).rejects.toThrowError('Invalid license key');
      expect(mocks.user.upsertMetadata).not.toHaveBeenCalled();
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });
  });

  describe('deleteLicense', () => {
    it('should delete license', async () => {
      mocks.user.upsertMetadata.mockResolvedValue();
      mocks.user.getAdminIds.mockResolvedValue([]);

      await sut.deleteLicense();
      expect(mocks.user.upsertMetadata).not.toHaveBeenCalled();
    });

    it('should tell every admin about the removed license', async () => {
      const adminIds = mockAdmins(mocks.user);
      mocks.systemMetadata.delete.mockResolvedValue();

      await sut.deleteLicense();

      expectResourceEvents(mocks, { userIds: adminIds, changed: [Resource.serverLicense(), Resource.serverAbout()] });
    });
  });
});
