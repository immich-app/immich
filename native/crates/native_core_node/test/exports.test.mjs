import assert from 'node:assert/strict';
import { test } from 'node:test';
import { geocoder, version } from '@immich/native-core';

test('the release addon exports both native core and the geocoder', () => {
  assert.ok(version());
  assert.equal(typeof geocoder.open, 'function');
  assert.equal(typeof geocoder.applyPatch, 'function');
});

test('the resolver accepts dataset files larger than four gibibytes', () => {
  const path = 'planet/admin/places.bin';
  const size = 5n * 1024n ** 3n;
  const manifest = {
    build: { date: '2026-12-03', version: 32, patch_version: 32 },
    components: {
      'mode.admin': { files: [path] },
      'quality.exact': {},
      'poi_tier.none': {},
      'water.none': {},
      'names.en': {},
    },
    files: { [path]: { size_raw: size, size_zst: 100, sha256: '00'.repeat(32) } },
  };
  const selection = { region: 'planet', mode: 'admin', quality: 'exact', poi_tier: 'none', water: 'none', names: 'en' };
  const resolved = geocoder.resolveFiles(manifest, selection, false);
  assert.equal(resolved.files['places.bin'].size, Number(size));
});
