import assert from 'node:assert/strict';
import { setTimeout } from 'node:timers/promises';
const [mode] = process.argv.slice(2);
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
const seed = mode === 'seed';
const preset = mode === 'addresses' ? 'addresses' : 'cities';
if (seed) await request('/auth/admin-sign-up', 'POST', { ...auth, name: 'Fixture admin' });
token = (await request('/auth/login', 'POST', auth)).accessToken;
if (mode === 'update') await request('/jobs', 'POST', { name: 'geocoder-update' });
if (preset === 'addresses') {
  const config = await request('/admin/config');
  config.reverseGeocoding.geocoder.preset = preset;
  await request('/admin/config', 'PUT', config);
}

let status;
for (let i = 0; i < 90; i++) {
  status = await request('/admin/geocoder/status');
  if (
    status.serving?.preset === preset &&
    (seed ? status.serving.source === 'bundled' : status.serving.source === 'live' && status.phase === 'ready')
  ) {
    break;
  }
  await setTimeout(500);
}
console.log(mode, status);
assert.equal(status.serving?.source, seed ? 'bundled' : 'live');
assert.equal(status.serving?.preset, preset);
if (!seed) assert.equal(status.phase, 'ready');

if (preset === 'addresses') {
  const tokyo = '/search/places?name=Tokyo&lat=35.67&lon=139.76&zoom=10';
  const rome = '/search/places?name=Rome&lang=en&lat=43.21&lon=-75.46';
  const [englishTokyo] = await request(tokyo + '&lang=en');
  const [japaneseTokyo] = await request(tokyo + '&lang=ja');
  const [unbiasedRome] = await request(rome + '&zoom=0');
  const [biasedRome] = await request(rome + '&zoom=10');
  assert.equal(englishTokyo?.name, 'Tokyo');
  assert.equal(japaneseTokyo?.name, '東京都');
  assert.equal(unbiasedRome?.countryCode, 'IT');
  assert.equal(biasedRome?.countryCode, 'US');
  console.log('API v3 place search', { englishTokyo, japaneseTokyo, unbiasedRome, biasedRome });
} else {
  const [place] = await request('/map/reverse-geocode?lat=39&lon=-108');
  console.log('API reverse lookup', place);
  const expected = seed ? 'Fixture Crossing' : 'Fixture Junction';
  assert.equal(place?.city, expected);

  const matches = await request('/search/places?name=Fixture&lang=en&lat=39&lon=-108&zoom=10');
  console.log('API place search', matches);
  assert.deepEqual(
    matches.filter(({ name }) => name === 'Fixture Crossing' || name === 'Fixture Junction').map(({ name }) => name),
    [expected],
  );
  const match = matches.find(({ name }) => name === expected);
  assert.equal(match.admin1name, 'Colorado');
  assert.equal(match.country, 'United States');
  assert.equal(match.countryCode, 'US');
  assert.ok(match.type);
}
