import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { setTimeout } from 'node:timers/promises';
const [mode] = process.argv.slice(2);
const { geocoder } = createRequire(process.cwd() + '/package.json')('@immich/native-core');
const api = 'http://127.0.0.1:2299/api';
let token = '';
async function request(path, method = 'GET', data) {
  const res = await fetch(api + path, {
    method,
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify(data),
  });
  const raw = await res.text();
  assert.ok(res.ok, res.status + ' ' + raw);
  return raw && JSON.parse(raw);
}
const auth = { email: 'fixture@example.com', password: 'fixture-test-password' };
if (mode === 'seed') await request('/auth/admin-sign-up', 'POST', { ...auth, name: 'Fixture admin' });
token = (await request('/auth/login', 'POST', auth)).accessToken;
if (mode === 'update') await request('/jobs', 'POST', { name: 'geocoder-update' });
let status;
for (let i = 0; i < 90; i++) {
  status = await request('/admin/geocoder/status');
  if (
    mode === 'seed'
      ? status.serving?.source === 'bundled'
      : status.serving?.source === 'live' && status.phase === 'ready'
  )
    break;
  await setTimeout(500);
}
const seed = mode === 'seed';
console.log(mode, status);
assert.equal(status.serving?.source, seed ? 'bundled' : 'live');
const root = process.env.IMMICH_GEOCODER_LOCATION;
if (!seed) {
  assert.equal((await readFile(root + '/current', 'utf8')).trim(), status.serving.name);
  assert.equal(status.phase, 'ready');
}
const path = seed ? '/build/geocoder/cities' : root + '/generations/' + status.serving.name;
const handle = await geocoder.open(path);
try {
  const { address } = await handle.reverse(39, -108);
  console.log('STACK_REVERSE', address.village);
  assert.equal(address.village, seed ? 'Fixture Crossing' : 'Fixture Junction');
} finally {
  await handle.close();
}
