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
  const size = 5 * 1024 ** 3;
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
  for (const bytes of [size, 2 ** 53]) {
    manifest.files[path].size_raw = bytes;
    const resolved = geocoder.resolveFiles(manifest, selection, false);
    assert.equal(resolved.files['places.bin'].size, bytes);
  }
  manifest.files[path].size_raw = 2 ** 53 + 2;
  assert.throws(() => geocoder.resolveFiles(manifest, selection, false));
});

test('the resolver selects Immich presets, applies overrides and recognizes a serving stamp', () => {
  const selection = { region: 'planet', mode: 'admin', quality: 'exact', poi_tier: 'none', water: 'none', names: 'en' };
  const presets = [{ id: 'cities', selections: selection }, { id: 'max', audience: 'host', selections: selection }];
  const axes = { region: { values: { test: {} } } };
  const resolved = geocoder.resolveSelection(presets, axes, 'cities', { region: 'test' });
  assert.deepEqual(resolved, { ...selection, region: 'test' });
  assert.throws(() => geocoder.resolveSelection(presets, axes, 'max', {}), /Unavailable/);
  assert.throws(() => geocoder.resolveSelection(presets, axes, 'cities', { region: 'unknown' }), /Invalid/);
  assert.ok(geocoder.matchesStamp('cities', resolved, 'cities', { region: 'test' }));
  assert.equal(geocoder.matchesStamp('cities', resolved, 'cities', { region: 'planet' }), false);
  assert.equal(geocoder.matchesStamp('cities', resolved, 'max', {}), false);
});
