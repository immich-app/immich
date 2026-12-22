import { getImportFolder } from 'src/utils/storage.js';

describe('getImportFolder', () => {
  it.each([
    { importPaths: ['/photos'], expected: '/photos' },
    { importPaths: ['/photos/'], expected: '/photos' },
    { importPaths: ['/photos/album', '/photos'], expected: '/photos' },
    { importPaths: ['/'], expected: '/' },
    { importPaths: ['/photo', '/photos2'], expected: undefined },
    { importPaths: [], expected: undefined },
  ])('should find $expected in $importPaths', ({ importPaths, expected }) => {
    expect(getImportFolder('/photos/album/photo.jpg', importPaths)).toBe(expected);
  });
});
