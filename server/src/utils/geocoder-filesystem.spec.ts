import { hasSharedGeocoderLocks } from 'src/utils/geocoder-filesystem.js';

describe(hasSharedGeocoderLocks.name, () => {
  it.each([
    ['nfs', 'nolock', false],
    ['nfs', 'local_lock=flock', false],
    ['nfs4', 'local_lock=all', false],
    ['nfs4', 'local_lock=none', true],
    ['cifs', 'nobrl', false],
    ['smb3', 'rw', true],
    ['unknown', 'rw', false],
  ])('should check shared leases on the most specific %s mount with %s', (type, options, expected) => {
    const mounts = `7 1 0:4 / / rw - ext4 /dev/sda rw\n8 7 0:7 / /shared\\040data rw - ${type} nas ${options}\n9 8 0:8 / /shared\\040database rw - nfs nas nolock`;
    expect(hasSharedGeocoderLocks('/shared data/cache', mounts)).toBe(expected);
    expect(hasSharedGeocoderLocks('/absent', '')).toBe(false);
  });
});
