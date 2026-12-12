import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
const [mode] = process.argv.slice(2);
const api = 'http://127.0.0.1:2299/api';
let token = '';
async function request(path, method = 'GET', data) {
  const res = await fetch(api + path, {
    method,
    headers: {
      ...(data instanceof FormData ? {} : { 'content-type': 'application/json' }),
      authorization: 'Bearer ' + token,
    },
    body: data instanceof FormData ? data : JSON.stringify(data),
  });
  const raw = await res.text();
  assert.ok(res.ok, res.status + ' ' + raw);
  return raw && JSON.parse(raw);
}
const auth = { email: 'fixture@example.com', password: 'fixture-test-password' };
const seed = mode === 'seed';
const preset = mode === 'streets' || mode === 'max' ? mode : 'cities';
if (seed) await request('/auth/admin-sign-up', 'POST', { ...auth, name: 'Fixture admin' });
token = (await request('/auth/login', 'POST', auth)).accessToken;
if (mode === 'update') await request('/jobs', 'POST', { name: 'geocoder-update' });
let geocodeRequestId;
let namedByGeoNames;
if (preset === 'streets') {
  namedByGeoNames = await nameByGeoNames('palisade.jpg');
  assert.equal(Number((await request('/admin/geocoder/legacy-count')).count), 1);
  const config = await request('/admin/config');
  const { customize } = config.reverseGeocoding.geocoder;
  const catalog = await request('/admin/geocoder/presets?region=' + customize.region);
  console.log('Presets', catalog);
  const card = (name) => catalog.presets.find((item) => item.preset === name);
  assert.equal(card('cities').bundled, true);
  assert.equal(card('max').available, true);
  assert.equal(card('streets').available, true);
  assert.ok(card('streets').downloadBytes > 0);
  assert.ok(card('streets').diskBytes > card('cities').diskBytes);
  assert.ok(card('streets').updateBytes >= card('streets').diskBytes);
  config.reverseGeocoding.geocoder.preset = preset;
  await request('/admin/config', 'PUT', config);
  geocodeRequestId = randomUUID();
  const requested = await request('/admin/geocoder/geocode-requests', 'POST', {
    requestId: geocodeRequestId,
    preset,
    customize,
  });
  assert.deepEqual(requested, { requestId: geocodeRequestId, queued: false });
  const waiting = await request('/admin/geocoder/status');
  assert.equal(waiting.geocodeRequest?.requestId, geocodeRequestId);
} else if (preset === 'max') {
  const config = await request('/admin/config');
  config.reverseGeocoding.geocoder.preset = preset;
  await request('/admin/config', 'PUT', config);
}

let status;
for (let i = 0; i < 90; i++) {
  status = await request('/admin/geocoder/status');
  if (
    status.serving?.preset === preset &&
    status.placeSearch === 'ready' &&
    (seed ? status.serving.source === 'bundled' : status.serving.source === 'live' && status.phase === 'ready')
  ) {
    break;
  }
  await setTimeout(500);
}
console.log(mode, status);
assert.equal(status.serving?.source, seed ? 'bundled' : 'live');
assert.equal(status.serving?.preset, preset);
// The seed ships no place search index: the server builds it on first start.
assert.equal(status.placeSearch, 'ready');
if (!seed) assert.equal(status.phase, 'ready');

const tokyo = '/search/places?name=Tokyo&lat=35.67&lon=139.76&zoom=10';
const rome = '/search/places?name=Rome&lang=en&lat=43.21&lon=-75.46';
if (preset === 'streets') {
  assert.ok(status.credits.some(({ id }) => id === 'osm'));
  // Streets searches with the v2 engine, which ignores the language and the location bias by design.
  const [tokyoMatch] = await request(tokyo + '&lang=en');
  const [unbiasedRome] = await request(rome + '&zoom=0');
  assert.equal(tokyoMatch?.countryCode, 'JP');
  assert.equal(unbiasedRome?.countryCode, 'IT');
  console.log('API v2 place search', { tokyoMatch, unbiasedRome });
} else if (preset === 'max') {
  const [englishTokyo] = await request(tokyo + '&lang=en');
  const [japaneseTokyo] = await request(tokyo + '&lang=ja');
  const [unbiasedRome] = await request(rome + '&zoom=0');
  const [biasedRome] = await request(rome + '&zoom=10');
  // The web place picker sends no bias and the interface language before English: ja,en in a Japanese interface.
  const [pickerTokyo] = await request('/search/places?name=Tokyo&lang=ja,en');
  assert.equal(englishTokyo?.name, 'Tokyo');
  assert.equal(japaneseTokyo?.name, '東京都');
  assert.equal(pickerTokyo?.name, '東京都');
  assert.equal(unbiasedRome?.countryCode, 'IT');
  assert.equal(biasedRome?.countryCode, 'US');
  console.log('API v3 place search', { englishTokyo, japaneseTokyo, pickerTokyo, unbiasedRome, biasedRome });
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

async function publicAsset(id, key) {
  const res = await fetch(`${api}/assets/${id}?key=${key}`);
  assert.ok(res.ok, String(res.status));
  return res.json();
}

async function checkPlaceViews(id, city) {
  const summary = await request('/search/geo-summary?groups=countries,cities,landmarks');
  console.log('API geo summary', summary);
  assert.equal(summary.geocoded, true);
  const group = summary.cities.find((item) => item.city === city);
  assert.equal(group?.country, 'United States');
  assert.ok(group.assetCount >= 1);
  assert.ok(summary.countries.some((item) => item.country === 'United States'));

  const { geocoderCredits } = await request('/server/about');
  assert.ok(geocoderCredits.some((credit) => credit.id === 'osm' && credit.url.includes('openstreetmap.org')));

  const marker = (await request('/map/markers')).find((item) => item.id === id);
  assert.equal(marker?.city, city);

  const link = (showMetadata) => request('/shared-links', 'POST', { type: 'INDIVIDUAL', assetIds: [id], showMetadata });
  const [shown, hidden] = await Promise.all([link(true), link(false)]);
  const withMetadata = await publicAsset(id, shown.key);
  assert.equal(withMetadata.exifInfo.city, city);
  assert.ok(withMetadata.exifInfo.location.answer.licence);
  const withoutMetadata = await publicAsset(id, hidden.key);
  assert.equal(withoutMetadata.exifInfo, undefined);
  assert.doesNotMatch(JSON.stringify(withoutMetadata), new RegExp(city));
}

async function upload(filename, trailer = '') {
  const body = new FormData();
  const bytes = await readFile(new URL(filename, import.meta.url));
  body.set('assetData', new Blob([bytes, trailer], { type: 'image/jpeg' }), trailer + filename);
  body.set('fileCreatedAt', '2026-12-02T00:00:00Z');
  body.set('fileModifiedAt', '2026-12-02T00:00:00Z');
  return (await request('/assets', 'POST', body)).id;
}

async function waitForExif(id, city, build) {
  let exif;
  for (let i = 0; i < 120; i++) {
    exif = (await request('/assets/' + id)).exifInfo;
    if (exif?.city === city && exif.location?.datasetBuild === build) break;
    await setTimeout(500);
  }
  assert.equal(exif?.city, city);
  assert.equal(exif.location.datasetBuild, build);
  assert.equal(exif.location.countryCode, 'US');
  assert.equal(exif.country, 'United States');
  assert.ok(exif.location.answer.licence);
  assert.ok(Object.values(exif.location.answer.address).includes(city));
}

async function waitForQueues(...names) {
  for (let i = 0; i < 120; i++) {
    const queues = await Promise.all(names.map((name) => request('/queues/' + name)));
    if (queues.every(({ statistics: { waiting, active, delayed } }) => waiting + active + delayed === 0)) {
      return queues;
    }
    await setTimeout(500);
  }
  assert.fail(names.join(', ') + ' did not finish');
}

async function reGeocode(force) {
  await request('/jobs/geocoding', 'PUT', { command: 'start', force });
  const [{ statistics }] = await waitForQueues('geocoding');
  assert.equal(statistics.failed, 0);
}

/** Leaves a photo as an upgrade finds it: place names that no dataset answered, as GeoNames left them. */
async function nameByGeoNames(filename) {
  const { assets } = await request('/search/metadata', 'POST', { originalFileName: filename });
  assert.equal(assets.items.length, 1);
  const [{ id }] = assets.items;
  const { Client } = createRequire(join(process.cwd(), 'package.json'))('pg');
  const client = new Client({ connectionString: process.env.DB_URL });
  await client.connect();
  try {
    await client.query('update asset_exif set "geocodeDatasetBuild" = null where "assetId" = $1', [id]);
  } finally {
    await client.end();
  }
  return id;
}

async function setReverseGeocoding(enabled) {
  const config = await request('/admin/config');
  await request('/admin/config', 'PUT', { ...config, reverseGeocoding: { ...config.reverseGeocoding, enabled } });
}

async function changedExif() {
  const res = await fetch(api + '/sync/stream', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify({ types: ['AssetExifsV1'] }),
  });
  assert.ok(res.ok, String(res.status));
  const lines = (await res.text())
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  await request('/sync/ack', 'POST', { acks: lines.map(({ ack }) => ack) });
  return lines.filter(({ type }) => type === 'AssetExifV1').map(({ data }) => data);
}

async function uploadWithoutLookup() {
  await setReverseGeocoding(false);
  const id = await upload('crossing.jpg', 'missing-');
  let exif;
  for (let i = 0; i < 120 && exif?.latitude == null; i++) {
    await setTimeout(500);
    exif = (await request('/assets/' + id)).exifInfo;
  }
  await waitForQueues('sidecar', 'metadataExtraction', 'thumbnailGeneration');
  exif = (await request('/assets/' + id)).exifInfo;
  assert.notEqual(exif.latitude, null);
  assert.equal(exif.city, null);
  assert.equal(exif.location, undefined);
  await setReverseGeocoding(true);
  return id;
}

if (seed) {
  const id = await upload('crossing.jpg');
  await waitForExif(id, 'Fixture Crossing', status.serving.buildDate);
  await checkPlaceViews(id, 'Fixture Crossing');
} else if (mode === 'update') {
  const { assets } = await request('/search/metadata', 'POST', { originalFileName: 'crossing.jpg' });
  assert.equal(assets.items.length, 1);
  const id = assets.items[0].id;
  const original = (await request('/assets/' + id)).exifInfo;
  assert.equal(original.city, 'Fixture Crossing');
  assert.notEqual(original.location.datasetBuild, status.serving.buildDate);
  await waitForExif(await upload('palisade.jpg'), 'Palisade', status.serving.buildDate);
  const missing = await uploadWithoutLookup();
  await changedExif();
  await reGeocode(false);
  await waitForExif(missing, 'Fixture Junction', status.serving.buildDate);
  await waitForExif(id, 'Fixture Crossing', original.location.datasetBuild);
  const synced = await changedExif();
  assert.deepEqual(
    synced.map(({ assetId }) => assetId),
    [missing],
  );
  const [answer] = synced;
  assert.equal(answer.city, 'Fixture Junction');
  assert.equal(answer.geocodeDatasetBuild, status.serving.buildDate);
  assert.equal(answer.geocodeCountryCode, 'US');
  assert.ok(answer.geocodeLicence);
  assert.ok(
    Object.entries(answer).some(([key, value]) => key.startsWith('geocodeAddress') && value === 'Fixture Junction'),
  );
  await reGeocode(true);
  await waitForExif(id, 'Fixture Junction', status.serving.buildDate);
}

if (geocodeRequestId) {
  let exif;
  for (let i = 0; i < 120 && exif?.location?.preset !== preset; i++) {
    await setTimeout(500);
    exif = (await request('/assets/' + namedByGeoNames)).exifInfo;
  }
  assert.equal(exif.location?.preset, preset);
  assert.equal(exif.location.datasetBuild, status.serving.buildDate);
  console.log('Requested re-geocode answered', exif.city, exif.location.preset);
  const [{ statistics }] = await waitForQueues('geocoding');
  assert.equal(statistics.failed, 0);
  assert.equal((await request('/admin/geocoder/status')).geocodeRequest, undefined);
  // The request looks up only photos named by GeoNames; the others keep their answers.
  const { assets } = await request('/search/metadata', 'POST', { originalFileName: '.jpg' });
  assert.equal(assets.items.length, 3);
  for (const { id, originalFileName } of assets.items.filter(({ id }) => id !== namedByGeoNames)) {
    assert.equal((await request('/assets/' + id)).exifInfo.location?.preset, 'cities', originalFileName);
  }
  assert.equal(Number((await request('/admin/geocoder/legacy-count')).count), 0);
}
