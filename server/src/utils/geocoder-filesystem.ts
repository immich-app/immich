import { sep } from 'node:path';

export function hasSharedGeocoderLocks(root: string, mountInfo: string) {
  const mounts = mountInfo.split('\n').flatMap((line) => {
    const [mount, fs] = line.split(' - ', 2);
    if (!fs) {
      return [];
    }
    const [encodedPath, options] = mount.split(' ', 6).slice(4);
    const path = encodedPath.replaceAll(/\\([0-7]{3})/g, (_, octal: string) =>
      String.fromCodePoint(Number.parseInt(octal, 8)),
    );
    const [type, , superOptions] = fs.split(' ', 3);
    return root === path || root.startsWith(path.endsWith(sep) ? path : path + sep)
      ? { path, type, options: new Set([...options.split(','), ...superOptions.split(',')]) }
      : [];
  });
  const mount = mounts.sort((a, b) => b.path.length - a.path.length)[0];
  if (!mount || !['nfs', 'nfs4', 'cifs', 'smb3'].includes(mount.type)) {
    return false;
  }
  return ['nolock', 'local_lock=all', 'local_lock=flock', 'nobrl'].every((option) => !mount.options.has(option));
}
