import {
  albumDisplayName,
  folderPathPrefix,
  getInboxPath,
  getLeafFolder,
  getLibraryTrashDir,
  getLibraryTrashFilePath,
  getNewAlbumFolderPath,
  nextAvailableFileName,
  nextAvailableFolderPath,
  normalizeLibraryPath,
  withLibraryTrashExclusion,
} from 'src/utils/library-folder-album.js';

describe('library-folder-album', () => {
  describe('getLeafFolder', () => {
    it('returns only the immediate parent inside an import path', () => {
      expect(getLeafFolder('/photos/2024/Italy/Rome/img.jpg', ['/photos'])).toBe('/photos/2024/Italy/Rome');
    });

    it('skips files at the import root', () => {
      expect(getLeafFolder('/photos/img.jpg', ['/photos'])).toBeUndefined();
    });
  });

  describe('albumDisplayName', () => {
    it('uses the folder basename when it is unique', () => {
      expect(albumDisplayName('/photos/2024/Italy/Rome', ['/photos'], new Set())).toBe('Rome');
    });

    it('uses the relative path when the basename is already used', () => {
      expect(albumDisplayName('/photos/2024/Italy/Rome', ['/photos'], new Set(['Rome']))).toBe('2024/Italy/Rome');
    });
  });

  it('builds inbox and new album paths under the first import path', () => {
    expect(getInboxPath(['/photos'])).toBe('/photos/Uploads');
    expect(getNewAlbumFolderPath(['/photos'], 'My Trip')).toBe('/photos/My Trip');
  });

  it('builds a hidden trash path under the import path', () => {
    expect(getLibraryTrashDir('/photos')).toBe('/photos/.immich-trash');
    expect(getLibraryTrashFilePath('/photos', 'asset-id', 'IMG.jpg')).toBe('/photos/.immich-trash/asset-id.jpg');
    expect(withLibraryTrashExclusion([])).toEqual(['**/.immich-trash/**']);
  });

  it('normalizes prefixes and unique names', () => {
    expect(normalizeLibraryPath('/photos/Rome/')).toBe('/photos/Rome');
    expect(folderPathPrefix('/photos/Rome')).toBe('/photos/Rome/');
    expect(nextAvailableFolderPath('/photos/My Trip', 0)).toBe('/photos/My Trip');
    expect(nextAvailableFolderPath('/photos/My Trip', 1)).toBe('/photos/My Trip-2');
    expect(nextAvailableFileName('/photos/Uploads', 'img.jpg', 1)).toBe('/photos/Uploads/img-1.jpg');
  });
});
