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
  const manifest = {
    presets: [{ id: 'cities', audience: ['host', 'immich'], selections: selection }],
    axes: Object.fromEntries(Object.entries(selection).map(([key, value]) => [key, { values: { [value]: {} } }])),
    build: { date: '2026-12-03', version: 32, patch_version: 32 },
    components: { 'mode.admin': { files: ['planet/admin/places.bin'] }, 'quality.exact': {}, 'poi_tier.none': {}, 'water.none': {}, 'names.en': {} },
    files: { 'planet/admin/places.bin': { size_raw: 1, size_zst: 1, sha256: '00'.repeat(32) } },
  };
  assert.deepEqual(geocoder.resolveSelection(manifest, 'cities', {}, 'immich'), selection);
  const stamp = { buildDate: manifest.build.date, buildVersion: 32, patchVersion: 32, preset: 'cities', selection };
  assert.ok(geocoder.stampMatches(stamp, manifest, 'cities', {}));
  assert.ok(geocoder.stampMatches(stamp, null, 'cities', {}));
  manifest.axes.names.values.all = {};
  manifest.presets[0].selections = { ...selection, names: 'all' };
  assert.equal(geocoder.stampMatches(stamp, manifest, 'cities', {}), false);
  manifest.presets[0].audience = 'host';
  assert.throws(() => geocoder.resolveSelection(manifest, 'cities', {}, 'immich'), /Unavailable/);
});
