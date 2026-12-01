import path from 'node:path';
import { vitest } from 'vitest';
import { StorageCore } from 'src/cores/storage.core.js';
import { StorageFolder } from 'src/enum.js';

vitest.mock('src/constants', () => ({
  IWorker: 'IWorker',
}));

describe('StorageCore', () => {
  describe('isImmichPath', () => {
    beforeAll(() => {
      StorageCore.setMediaLocation('/photos');
    });

    it('should return true for APP_MEDIA_LOCATION path', () => {
      const immichPath = '/photos';
      expect(StorageCore.isImmichPath(immichPath)).toBe(true);
    });

    it('should return true for paths within the APP_MEDIA_LOCATION', () => {
      const immichPath = '/photos/new/';
      expect(StorageCore.isImmichPath(immichPath)).toBe(true);
    });

    it('should return false for paths outside the APP_MEDIA_LOCATION and same starts', () => {
      const nonImmichPath = '/photos_new';
      expect(StorageCore.isImmichPath(nonImmichPath)).toBe(false);
    });

    it('should return false for paths outside the APP_MEDIA_LOCATION', () => {
      const nonImmichPath = '/some/other/path';
      expect(StorageCore.isImmichPath(nonImmichPath)).toBe(false);
    });
  });

  describe('getLibraryFolder', () => {
    const mediaLocation = path.resolve('/data');

    beforeEach(() => {
      StorageCore.setMediaLocation(mediaLocation);
    });

    it('should return the upload root as-is when set', () => {
      const uploadRoot = path.resolve('/mnt/photos/eric');
      const folder = StorageCore.getLibraryFolder({ id: 'user-id', storageLabel: 'label', uploadRoot });
      expect(folder).toBe(uploadRoot);
    });

    it('should fall back to the library folder when the upload root is not set', () => {
      expect(StorageCore.getLibraryFolder({ id: 'user-id', storageLabel: 'label', uploadRoot: null })).toBe(
        path.join(mediaLocation, StorageFolder.Library, 'label'),
      );
      expect(StorageCore.getLibraryFolder({ id: 'user-id', storageLabel: null })).toBe(
        path.join(mediaLocation, StorageFolder.Library, 'user-id'),
      );
    });
  });
});
