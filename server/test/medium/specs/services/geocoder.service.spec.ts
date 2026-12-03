import type { Kysely } from 'kysely';
import { randomUUID } from 'node:crypto';
import { DATABASE_PARAMETER_CHUNK_SIZE } from 'src/decorators.js';
import { defaults } from 'src/dtos/config.dto.js';
import { GeocoderPhase, GeocoderUpdates, JobName, JobStatus, SystemMetadataKey } from 'src/enum.js';
import { AssetJobRepository } from 'src/repositories/asset-job.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { DatabaseRepository } from 'src/repositories/database.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { GeocoderMirrorRepository, type DatasetManifest } from 'src/repositories/geocoder-mirror.repository.js';
import { GeocoderRepository } from 'src/repositories/geocoder.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MapRepository } from 'src/repositories/map.repository.js';
import { SystemMetadataRepository } from 'src/repositories/system-metadata.repository.js';
import type { DB } from 'src/schema/index.js';
import { GeocoderService } from 'src/services/geocoder.service.js';
import { mapGeocode, selectionFingerprint } from 'src/utils/geocode.js';
import { geocoderStamp } from 'test/fixtures/geocoder.stub.js';
import { newMediumService } from 'test/medium.factory.js';
import { mockEnvData } from 'test/repositories/config.repository.mock.js';
import { getKyselyDB } from 'test/utils.js';

let database: Kysely<DB>;
beforeAll(async () => {
  database = await getKyselyDB();
});
afterAll(async () => {
  await database.destroy();
});

it('retains quarantine across a failed repair and clears it after a worker publishes a fresh generation', async () => {
  const createService = () => {
    const service = newMediumService(GeocoderService, {
      database,
      real: [LoggingRepository, SystemMetadataRepository, DatabaseRepository],
      mock: [GeocoderRepository, GeocoderMirrorRepository, ConfigRepository, JobRepository, EventRepository],
    });
    service.ctx.getMock(ConfigRepository).getEnv.mockReturnValue(
      mockEnvData({
        storage: { geocoderLocation: '/datasets', ignoreMountCheckErrors: false },
      }),
    );
    return service;
  };
  const { sut: worker, ctx } = createService();
  const config = structuredClone(defaults);
  config.reverseGeocoding.geocoder.enabled = true;
  config.reverseGeocoding.geocoder.updates = GeocoderUpdates.Mirror;
  vi.spyOn(worker, 'getConfig').mockResolvedValue(config);
  const geocoder = ctx.getMock(GeocoderRepository);
  geocoder.withWriter.mockImplementation((_root, work) => work());
  const selection = { region: 'test', mode: 'admin', quality: 'exact', poi_tier: 'none', water: 'none', names: 'en' };
  const seed = {
    source: 'bundled' as const,
    name: 'bundled-2026-12-02',
    path: '/seed',
    bytes: 40,
    stamp: { buildDate: '2026-12-02', buildVersion: 2, patchVersion: 1, preset: 'cities', selection },
  };
  geocoder.serving.mockReturnValue(seed);
  ctx.getMock(GeocoderMirrorRepository).target.mockRejectedValue(new Error('mirror offline'));
  const badGeneration = 'damaged';
  await new SystemMetadataRepository(database).set(SystemMetadataKey.GeocoderState, {
    badGeneration,
    phase: GeocoderPhase.Error,
  });
  geocoder.current.mockResolvedValue(badGeneration);
  await expect(worker.install({ repair: badGeneration })).rejects.toThrow('mirror offline');
  expect(geocoder.openLive).not.toHaveBeenCalled();

  const { sut: reader, ctx: readerCtx } = createService();
  vi.spyOn(reader, 'getConfig').mockResolvedValue(config);
  const disk = readerCtx.getMock(GeocoderRepository);
  disk.serving.mockReturnValue(seed);
  disk.matchesStamp.mockReturnValue(true);
  disk.disk.mockResolvedValue({ availableBytes: 0, network: false });
  disk.cachedManifest.mockResolvedValue(null);
  disk.seedStamp.mockResolvedValue(null);
  disk.credits.mockReturnValue([]);
  expect(await reader.getStatus()).toMatchObject({
    lastCheck: expect.any(String),
    phase: GeocoderPhase.Error,
    error: 'Error: mirror offline',
    badGeneration,
    serving: { source: 'bundled', name: seed.name },
  });

  const latest = { latest: '2026-12-03', build_version: 2, patch_version: 1, oldest_patches: '2026-12-02' };
  const manifest = { build: { date: latest.latest }, components: {}, files: {} } as DatasetManifest;
  ctx.getMock(GeocoderMirrorRepository).target.mockResolvedValue({ latest, manifest });
  geocoder.disk.mockResolvedValue({ availableBytes: 1000, network: false });
  geocoder.resolveSelection.mockReturnValue(selection);
  geocoder.cacheManifest.mockResolvedValue();
  geocoder.resetStaging.mockResolvedValue();
  geocoder.assemble.mockResolvedValue();
  geocoder.remove.mockResolvedValue();
  geocoder.verify.mockResolvedValue({});
  geocoder.buildSearch.mockResolvedValue();
  geocoder.leasedGenerations.mockResolvedValue([]);
  geocoder.publish.mockResolvedValue();
  ctx.getMock(GeocoderMirrorRepository).download.mockResolvedValue();
  geocoder.canLink.mockResolvedValue(true);
  const fresh = {
    kind: 'fresh' as const,
    reason: 'selection' as const,
    bytes: 40,
    disk: { staging: 40, transport: 0, intermediate: 0, searchScratch: 0, total: 40, shortfall: 0 },
  };
  geocoder.planUpdate.mockReturnValue(fresh);
  geocoder.plan.mockReturnValue(fresh);
  geocoder.resolve.mockReturnValue({ files: {}, objects: [] });
  ctx.getMock(EventRepository).emit.mockResolvedValue();
  ctx.getMock(JobRepository).queue.mockResolvedValue();
  await worker.install({ repair: badGeneration });
  expect(geocoder.plan).toHaveBeenCalledWith(expect.objectContaining({ local: null }), undefined);
  expect(geocoder.publish).toHaveBeenCalledOnce();
  const persisted = await new SystemMetadataRepository(database).get(SystemMetadataKey.GeocoderState);
  expect(persisted?.phase).toBe(GeocoderPhase.Ready);
  expect(persisted).not.toHaveProperty('badGeneration');
  expect(persisted).not.toHaveProperty('error');
});

const newGeocodingService = () => {
  const { sut, ctx } = newMediumService(GeocoderService, {
    database,
    real: [AssetRepository, AssetJobRepository, LoggingRepository],
    mock: [JobRepository, GeocoderRepository, MapRepository, ConfigRepository],
  });
  const config = structuredClone(defaults);
  config.reverseGeocoding.geocoder.enabled = true;
  vi.spyOn(sut, 'getConfig').mockResolvedValue(config);
  ctx
    .getMock(ConfigRepository)
    .getEnv.mockReturnValue(mockEnvData({ storage: { geocoderLocation: '/datasets', ignoreMountCheckErrors: false } }));
  const reader = ctx.getMock(GeocoderRepository);
  reader.cachedManifest.mockResolvedValue(null);
  reader.serving.mockReturnValue({ name: 'fixture', source: 'bundled', path: 'seed', bytes: 1, stamp: geocoderStamp });
  reader.matchesStamp.mockReturnValue(true);
  return { sut, ctx, reader };
};

const readExif = (id: string) =>
  database.selectFrom('asset_exif').selectAll().where('assetId', '=', id).executeTakeFirstOrThrow();

it('runs Missing and All using only stored coordinates and changes only distinct answers', async () => {
  const { sut, ctx, reader } = newGeocodingService();
  let stamp = geocoderStamp;
  let village = 'Fixture Crossing';
  reader.reverse.mockImplementation((lat) =>
    Promise.resolve({
      stamp,
      answer: lat === 39 ? { licence: 'ODbL', address: { village, country: 'USA', country_code: 'US' } } : {},
    }),
  );
  ctx.getMock(MapRepository).getCountryName.mockResolvedValue('United States');
  const jobs = ctx.getMock(JobRepository);
  jobs.queue.mockResolvedValue();
  const { user } = await ctx.newUser();
  const add = async (latitude: number | null, longitude: number | null) => {
    const { asset } = await ctx.newAsset({ ownerId: user.id });
    await ctx.newExif({ assetId: asset.id, latitude, longitude });
    return asset.id;
  };
  const crossing = await add(39, -108);
  const ocean = await add(0, -10);
  const noGps = await add(null, null);
  const request = {
    requestId: 'request',
    target: { preset: 'cities', selection: selectionFingerprint(stamp.selection) },
  };
  const rerun = async (force: boolean) => {
    jobs.queue.mockClear();
    expect(await sut.queueGeocoding({ ...request, force })).toBe(JobStatus.Success);
    for (const [job] of jobs.queue.mock.calls) {
      if (job.name !== JobName.AssetGeocode) throw new Error('Unexpected job');
      expect(job.data.ids).not.toContain(noGps);
      await sut.geocodeAssets(job.data);
    }
  };
  await rerun(false);
  const first = await readExif(crossing);
  const empty = await readExif(ocean);
  expect(first).toMatchObject({
    city: village,
    geocodeAddressVillage: village,
    country: 'United States',
    geocodeAddressCountry: 'USA',
  });
  expect(empty.geocodeDatasetBuild).toBeTruthy();
  await rerun(false);
  expect(jobs.queue).not.toHaveBeenCalled();
  stamp = { ...stamp, buildDate: '2026-12-03' };
  village = 'Fixture Junction';
  await rerun(true);
  const changed = await readExif(crossing);
  expect(changed.city).toBe(village);
  expect(changed.updateId).not.toBe(first.updateId);
  expect(await readExif(ocean)).toMatchObject({ updateId: empty.updateId });
  await rerun(true);
  expect(await readExif(crossing)).toMatchObject({ updateId: changed.updateId });
  expect(await readExif(noGps)).toMatchObject({ geocodeDatasetBuild: null });
});

it('keeps an answer when an unrelated exif edit lands during the lookup', async () => {
  const { sut, ctx, reader } = newGeocodingService();
  const { user } = await ctx.newUser();
  const { asset } = await ctx.newAsset({ ownerId: user.id });
  await ctx.newExif({ assetId: asset.id, latitude: 39, longitude: -108 });
  reader.reverse.mockImplementation(async () => {
    await ctx.get(AssetRepository).updateAllExif([asset.id], { description: 'Caption' });
    return { stamp: geocoderStamp, answer: { licence: 'ODbL', address: { village: 'Fixture Crossing' } } };
  });
  const target = { preset: 'cities', selection: selectionFingerprint(geocoderStamp.selection) };

  await expect(sut.geocodeAssets({ requestId: 'request', target, force: true, ids: [asset.id] })).resolves.toBe(
    JobStatus.Success,
  );
  expect(await readExif(asset.id)).toMatchObject({
    description: 'Caption',
    geocodeAddressVillage: 'Fixture Crossing',
    geocodePreset: 'cities',
  });
});

it('guards batch writes against concurrent coordinate edits and stale dataset generations', async () => {
  const { ctx } = newMediumService(GeocoderService, { database, real: [AssetRepository, LoggingRepository], mock: [] });
  const repo = ctx.get(AssetRepository);
  const { user } = await ctx.newUser();
  const { asset } = await ctx.newAsset({ ownerId: user.id });
  const latitude = 39,
    longitude = -108;
  const location = mapGeocode({ licence: 'ODbL', address: { town: 'New', country: 'USA' } }, geocoderStamp);
  await repo.upsertExif({
    exif: { assetId: asset.id, latitude, longitude, ...location },
    lockedPropertiesBehavior: 'override',
  });
  const [before] = await repo.getExifLocations([asset.id]);
  const stale = { ...location, assetId: asset.id, latitude, longitude, city: 'Stale' };
  expect(await repo.updateGeocodeLocations([{ ...stale, geocodeDatasetBuild: '2026-12-01' }])).toBe(0);
  expect(await repo.updateGeocodeLocations([{ ...stale, latitude: 40 }])).toBe(0);
  expect(await repo.getExifLocations([asset.id])).toMatchObject([{ updateId: before.updateId }]);
  const switched = { ...stale, geocodePreset: 'standard', geocodeDatasetBuild: '2026-12-01' };
  expect(await repo.updateGeocodeLocations([switched])).toBe(1);
  expect(await repo.getExifLocations([asset.id])).toMatchObject([{ geocodePreset: 'standard' }]);
  await repo.updateAllExif([asset.id], { longitude: -109 });
  expect(await repo.updateGeocodeLocations([stale])).toBe(0);
  expect(await repo.getExifLocations([asset.id])).toMatchObject([{ geocodeDatasetBuild: null }]);
});

it('reads stored points for more IDs than one query can bind', async () => {
  const { ctx } = newMediumService(GeocoderService, { database, real: [AssetRepository, LoggingRepository], mock: [] });
  const repo = ctx.get(AssetRepository);
  const { user } = await ctx.newUser();
  const { asset } = await ctx.newAsset({ ownerId: user.id });
  await ctx.newExif({ assetId: asset.id, latitude: 39, longitude: -108 });
  const ids = [...Array.from({ length: 2 * DATABASE_PARAMETER_CHUNK_SIZE }, () => randomUUID()), asset.id];
  expect(await repo.getExifLocations(ids)).toMatchObject([{ assetId: asset.id, latitude: 39 }]);
});
