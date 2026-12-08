import { SystemMetadataKey } from 'src/enum.js';
import { Resource } from 'src/resource-paths.js';
import { SystemMetadataService } from 'src/services/system-metadata.service.js';
import { geocoderStamp } from 'test/fixtures/geocoder.stub.js';
import { mockAdmins } from 'test/repositories/user.repository.mock.js';
import { ServiceMocks, expectResourceEvents, newTestService } from 'test/utils.js';

describe(SystemMetadataService.name, () => {
  let sut: SystemMetadataService;
  let mocks: ServiceMocks;

  beforeEach(() => {
    ({ sut, mocks } = newTestService(SystemMetadataService));
    mocks.user.getAdminIds.mockResolvedValue([]);
  });

  it('should work', () => {
    expect(sut).toBeDefined();
  });

  describe('getAdminOnboarding', () => {
    it('should get isOnboarded state', async () => {
      mocks.systemMetadata.get.mockResolvedValue({ isOnboarded: true });
      await expect(sut.getAdminOnboarding()).resolves.toEqual({ isOnboarded: true });
      expect(mocks.systemMetadata.get).toHaveBeenCalledWith('admin-onboarding');
    });

    it('should default isOnboarded to false', async () => {
      await expect(sut.getAdminOnboarding()).resolves.toEqual({ isOnboarded: false });
      expect(mocks.systemMetadata.get).toHaveBeenCalledWith('admin-onboarding');
    });
  });

  describe('updateAdminOnboarding', () => {
    it('should update isOnboarded to true', async () => {
      await expect(sut.updateAdminOnboarding({ isOnboarded: true })).resolves.toBeUndefined();
      expect(mocks.systemMetadata.set).toHaveBeenCalledWith(SystemMetadataKey.AdminOnboarding, { isOnboarded: true });
    });

    it('should update isOnboarded to false', async () => {
      await expect(sut.updateAdminOnboarding({ isOnboarded: false })).resolves.toBeUndefined();
      expect(mocks.systemMetadata.set).toHaveBeenCalledWith(SystemMetadataKey.AdminOnboarding, { isOnboarded: false });
    });

    it('should tell every admin', async () => {
      const adminIds = mockAdmins(mocks.user);

      await sut.updateAdminOnboarding({ isOnboarded: true });

      expectResourceEvents(mocks, {
        userIds: adminIds,
        changed: [Resource.adminOnboarding(), Resource.myAdminOnboarding(), Resource.serverConfig()],
      });
    });
  });

  describe('getReverseGeocodingState', () => {
    it('should describe the served dataset', () => {
      mocks.geocoder.serving.mockReturnValue({
        name: 'bundled',
        path: '/build/geocoder/cities',
        source: 'bundled',
        stamp: geocoderStamp,
        bytes: 42,
        dataBytes: 42,
      });

      expect(sut.getReverseGeocodingState()).toEqual({ lastUpdate: '2026-12-02', lastImportFileName: 'bundled' });
      expect(mocks.systemMetadata.get).not.toHaveBeenCalled();
    });

    it('should be empty while no dataset is served', () => {
      mocks.geocoder.serving.mockReturnValue(null);

      expect(sut.getReverseGeocodingState()).toEqual({ lastUpdate: null, lastImportFileName: null });
    });
  });
});
