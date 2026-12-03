import assert from 'node:assert/strict';
import { test } from 'node:test';
import { geocoder, version } from '@immich/native-core';

test('the release addon exports both native core and the geocoder', () => {
  assert.ok(version());
  assert.equal(typeof geocoder.open, 'function');
  assert.equal(typeof geocoder.applyPatch, 'function');
});
