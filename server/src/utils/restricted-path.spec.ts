import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PathNotAllowedError, openRestrictedPath } from 'src/utils/restricted-path.js';

describe(openRestrictedPath.name, () => {
  let root: string;
  let photos: string;
  let sibling: string;

  beforeEach(async () => {
    root = await mkdtemp(join(await realpath(tmpdir()), 'immich-restricted-path-'));
    photos = join(root, 'photos');
    sibling = join(root, 'photos2');
    await Promise.all([photos, sibling].map((folder) => mkdir(folder)));
    await writeFile(join(photos, 'photo.jpg'), 'photo');
    await writeFile(join(sibling, 'photo.jpg'), 'secret');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('should open a file in an allowed folder', async () => {
    await using file = await openRestrictedPath({ path: join(photos, 'photo.jpg'), allowedFolders: [photos] });

    await expect(readFile(file.path, 'utf8')).resolves.toBe('photo');
  });

  it('should ignore a missing allowed folder', async () => {
    const allowedFolders = [join(root, 'missing'), photos];

    await using file = await openRestrictedPath({ path: join(photos, 'photo.jpg'), allowedFolders });

    await expect(readFile(file.path, 'utf8')).resolves.toBe('photo');
  });

  it('should not restrict a path without allowed folders', async () => {
    await symlink(join(sibling, 'photo.jpg'), join(photos, 'link.jpg'));

    await using file = await openRestrictedPath({ path: join(photos, 'link.jpg') });

    expect(file.path).toBe(join(photos, 'link.jpg'));
  });

  it('should not confuse folders that share a prefix', async () => {
    await expect(
      openRestrictedPath({ path: join(sibling, 'photo.jpg'), allowedFolders: [photos] }),
    ).rejects.toBeInstanceOf(PathNotAllowedError);
  });

  it('should reject everything when no folder is allowed', async () => {
    await expect(openRestrictedPath({ path: join(photos, 'photo.jpg'), allowedFolders: [] })).rejects.toBeInstanceOf(
      PathNotAllowedError,
    );
  });

  it.skipIf(process.platform !== 'linux')('should keep using the opened file after a swap', async () => {
    const path = join(photos, 'photo.jpg');
    await using file = await openRestrictedPath({ path, allowedFolders: [photos] });
    await using folder = await openRestrictedPath({ path: photos, allowedFolders: [photos] });

    await rename(photos, join(root, 'moved'));
    await symlink(sibling, photos);

    await expect(readFile(path, 'utf8')).resolves.toBe('secret');
    await expect(readFile(file.path, 'utf8')).resolves.toBe('photo');
    await expect(readFile(join(folder.path, 'photo.jpg'), 'utf8')).resolves.toBe('photo');
  });
});
