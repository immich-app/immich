import assert from 'node:assert/strict';
import { test } from 'node:test';
import { destinations } from './src/versions.mjs';

test('keeps the selected article, query and heading when switching versions', () => {
  const archive = { label: 'v3.4.3', url: 'https://docs.v3.4.3.archive.immich.app' };
  const legacy = { label: 'v1.100.0', url: 'https://v1.100.0.archive.immich.app', rootPath: '/docs' };
  const path = '/install/upgrading/?from=docs#versioning-policy';
  assert.deepEqual(destinations(path, [archive, legacy]), [
    { label: 'Next', url: 'https://docs.main.preview.immich.app' + path },
    { label: 'Latest', url: 'https://docs.immich.app' + path },
    { label: 'v3.4.3', url: 'https://docs.v3.4.3.archive.immich.app' + path },
    { label: 'v1.100.0', url: 'https://v1.100.0.archive.immich.app/docs' + path },
  ]);
});

test('keeps Next and Latest available when the archive service is offline', () => {
  assert.deepEqual(destinations('/FAQ/'), [
    { label: 'Next', url: 'https://docs.main.preview.immich.app/FAQ/' },
    { label: 'Latest', url: 'https://docs.immich.app/FAQ/' },
  ]);
});
