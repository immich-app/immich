import type { Kysely } from 'kysely';
import { randomUUID } from 'node:crypto';
import { GEOCODER_CLEANUP_DELAY } from 'src/constants.js';
import { DATABASE_PARAMETER_CHUNK_SIZE } from 'src/decorators.js';
import { defaults } from 'src/dtos/config.dto.js';
import {
  GeocoderPhase,
  GeocoderPlaceSearch,
  GeocoderUpdates,
  ImmichWorker,
  JobName,
  JobStatus,
  SystemMetadataKey,
} from 'src/enum.js';
import { AssetJobRepository } from 'src/repositories/asset-job.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { CronRepository } from 'src/repositories/cron.repository.js';
import { CryptoRepository } from 'src/repositories/crypto.repository.js';
import { DatabaseRepository } from 'src/repositories/database.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { GeocoderMirrorRepository, type DatasetManifest } from 'src/repositories/geocoder-mirror.repository.js';
import { GeocoderRepository, type ServingGeneration } from 'src/repositories/geocoder.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { ResourceRepository } from 'src/repositories/resource.repository.js';
import { SystemMetadataRepository } from 'src/repositories/system-metadata.repository.js';
import { UserRepository } from 'src/repositories/user.repository.js';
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

const newGeocodingService = () => {
  const { sut, ctx } = newMediumService(GeocoderService, {
    database,
    real: [AssetRepository, AssetJobRepository, LoggingRepository],
    mock: [JobRepository, GeocoderRepository, ConfigRepository],
  });
  const config = structuredClone(defaults);
  vi.spyOn(sut, 'getConfig').mockResolvedValue(config);
  ctx
    .getMock(ConfigRepository)
    .getEnv.mockReturnValue(mockEnvData({ storage: { geocoderLocation: '/datasets', ignoreMountCheckErrors: false } }));
  const reader = ctx.getMock(GeocoderRepository);
  reader.cachedManifest.mockResolvedValue(null);
  reader.serving.mockReturnValue({
    name: 'fixture',
    source: 'bundled',
    path: 'seed',
    bytes: 1,
    dataBytes: 1,
    stamp: geocoderStamp,
  });
  reader.matchesStamp.mockReturnValue(true);
  return { sut, ctx, reader };
};

const readExif = (id: string) =>
  database.selectFrom('asset_exif').selectAll().where('assetId', '=', id).executeTakeFirstOrThrow();

const geocoderState = () => new SystemMetadataRepository(database).get(SystemMetadataKey.GeocoderState);
const placeSearchOf = async (sut: GeocoderService) => {
  const { placeSearch } = await sut.getStatus();
  return placeSearch;
};

describe(GeocoderService.name, () => {
  it('should keep quarantine through a failed repair and clear it on publish', async () => {
    const createService = () => {
      const service = newMediumService(GeocoderService, {
        database,
        real: [LoggingRepository, SystemMetadataRepository, DatabaseRepository, CryptoRepository],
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
      dataBytes: 40,
      stamp: { buildDate: '2026-12-02', buildVersion: 2, patchVersion: 1, preset: 'cities', selection },
    };
    geocoder.serving.mockReturnValue(seed);
    geocoder.cachedManifest.mockResolvedValue(null);
    geocoder.seedStamp.mockResolvedValue(null);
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
    disk.seedInfo.mockResolvedValue(null);
    disk.credits.mockReturnValue([]);
    disk.hasPlaceSearch.mockReturnValue(true);
    readerCtx.getMock(JobRepository).isGeocoderInstallPending.mockResolvedValue(false);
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
    geocoder.searchBudget.mockReturnValue({ searchBytes: 0, searchScratch: 0 });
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

  it('should keep a newly stamped answer if a legacy re-geocode is already running', async () => {
    const { ctx, sut, reader } = newGeocodingService();
    const { user } = await ctx.newUser();
    const { asset } = await ctx.newAsset({ ownerId: user.id });
    await ctx.newExif({ assetId: asset.id, latitude: 39, longitude: -108, city: 'Legacy' });
    reader.reverse.mockImplementation(async () => {
      await database
        .updateTable('asset_exif')
        .set({ city: 'Already updated', geocodeDatasetBuild: geocoderStamp.buildDate })
        .where('assetId', '=', asset.id)
        .execute();
      return { stamp: geocoderStamp, answer: { licence: 'ODbL', address: { city: 'Second answer' } } };
    });
    await sut.geocodeAssets({
      ids: [asset.id],
      requestId: 'legacy',
      force: true,
      legacyOnly: true,
      target: { preset: 'cities', selection: selectionFingerprint(geocoderStamp.selection) },
    });
    const exif = await readExif(asset.id);
    expect(exif.city).toBe('Already updated');
  });

  it('should run Missing and All and change only distinct answers', async () => {
    const { sut, ctx, reader } = newGeocodingService();
    let stamp = geocoderStamp;
    let village = 'Fixture Crossing';
    reader.reverse.mockImplementation((lat) =>
      Promise.resolve({
        stamp,
        answer:
          lat === 39 ? { licence: 'ODbL', address: { village, country: 'United States', country_code: 'US' } } : {},
      }),
    );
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
        if (job.name !== JobName.AssetGeocode) {
          throw new Error('Unexpected job');
        }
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
      geocodeAddressCountry: 'United States',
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

  it('should keep an answer when an unrelated exif edit lands during the lookup', async () => {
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

  it('should guard batch writes against coordinate edits and stale generations', async () => {
    const { ctx } = newMediumService(GeocoderService, {
      database,
      real: [AssetRepository, LoggingRepository],
      mock: [],
    });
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

  it('should read stored points for more IDs than one query can bind', async () => {
    const { ctx } = newMediumService(GeocoderService, {
      database,
      real: [AssetRepository, LoggingRepository],
      mock: [],
    });
    const repo = ctx.get(AssetRepository);
    const { user } = await ctx.newUser();
    const { asset } = await ctx.newAsset({ ownerId: user.id });
    await ctx.newExif({ assetId: asset.id, latitude: 39, longitude: -108 });
    const ids = [...Array.from({ length: 2 * DATABASE_PARAMETER_CHUNK_SIZE }, () => randomUUID()), asset.id];
    expect(await repo.getExifLocations(ids)).toMatchObject([{ assetId: asset.id, latitude: 39 }]);
  });

  describe('the seed place search index', () => {
    const root = '/datasets';
    const index = `${root}/seed-search`;
    const seedOf = (buildDate: string): ServingGeneration => ({
      name: `bundled-${buildDate}`,
      source: 'bundled',
      path: '/build/geocoder/cities',
      bytes: 40,
      dataBytes: 40,
      stamp: { ...geocoderStamp, buildDate },
    });
    const live: ServingGeneration = {
      name: 'latest',
      source: 'live',
      path: `${root}/generations/latest`,
      bytes: 50,
      dataBytes: 50,
      stamp: { ...geocoderStamp, buildDate: '2026-12-03' },
    };

    const newDevice = (seed: ServingGeneration) => {
      const disk = { seedIndex: null as string | null, current: null as string | null, builds: 0, seed };
      const config = structuredClone(defaults);
      const workers: { sut: GeocoderService }[] = [];
      const newWorker = (worker: ImmichWorker) => {
        const { sut, ctx } = newMediumService(GeocoderService, {
          database,
          real: [LoggingRepository, SystemMetadataRepository, DatabaseRepository, UserRepository],
          mock: [
            GeocoderRepository,
            GeocoderMirrorRepository,
            ConfigRepository,
            JobRepository,
            EventRepository,
            CronRepository,
            CryptoRepository,
            ResourceRepository,
          ],
        });
        vi.spyOn(sut, 'getConfig').mockImplementation(() => Promise.resolve(config));
        const env = ctx.getMock(ConfigRepository);
        env.getEnv.mockReturnValue(mockEnvData({ storage: { geocoderLocation: root, ignoreMountCheckErrors: false } }));
        env.getWorker.mockReturnValue(worker);
        ctx.getMock(CryptoRepository).hashSha256.mockReturnValue(Buffer.from('key'));
        const jobs = ctx.getMock(JobRepository);
        jobs.queue.mockResolvedValue();
        jobs.isGeocoderInstallPending.mockResolvedValue(false);
        jobs.pause.mockResolvedValue();
        jobs.resume.mockResolvedValue();
        const cron = ctx.getMock(CronRepository);
        cron.create.mockReturnValue(undefined);
        cron.update.mockReturnValue(undefined);
        ctx.getMock(EventRepository).emit.mockResolvedValue();
        const reader = { serving: null as ServingGeneration | null, search: false };
        const datasets = ctx.getMock(GeocoderRepository);
        datasets.serving.mockImplementation(() => reader.serving);
        datasets.hasPlaceSearch.mockImplementation(() => reader.search);
        datasets.current.mockImplementation(() => Promise.resolve(disk.current));
        datasets.generations.mockImplementation(() => Promise.resolve(disk.current ? [disk.current] : []));
        datasets.readStamp.mockImplementation((path) =>
          Promise.resolve(path === disk.seed.path ? disk.seed.stamp : live.stamp),
        );
        datasets.matchesStamp.mockReturnValue(true);
        datasets.cachedManifest.mockResolvedValue(null);
        datasets.seedStamp.mockImplementation(() => Promise.resolve(disk.seed.stamp));
        datasets.credits.mockReturnValue([]);
        datasets.disk.mockResolvedValue({ availableBytes: 1024 ** 3, network: false });
        datasets.withWriter.mockImplementation((_root, work) => work());
        datasets.resetStaging.mockResolvedValue();
        datasets.remove.mockImplementation((path) => {
          if (path === index) {
            disk.seedIndex = null;
          }
          return Promise.resolve();
        });
        datasets.indexBytes.mockImplementation((path) =>
          Promise.resolve(path === index && disk.seedIndex ? 60_000_000 : null),
        );
        datasets.currentSince.mockResolvedValue(Date.now() - GEOCODER_CLEANUP_DELAY - 1000);
        datasets.close.mockImplementation(() => {
          reader.serving = null;
          reader.search = false;
          return Promise.resolve();
        });
        datasets.openSeed.mockImplementation(() => {
          reader.serving = disk.seed;
          reader.search = disk.seedIndex === disk.seed.name;
          return Promise.resolve();
        });
        datasets.openLive.mockImplementation(() => {
          reader.serving = live;
          reader.search = true;
          return Promise.resolve();
        });
        datasets.reopenSeedSearch.mockImplementation(() => {
          if (reader.serving?.source === 'bundled') {
            reader.search = disk.seedIndex === reader.serving.name;
          }
          return Promise.resolve();
        });
        datasets.buildSeedSearch.mockImplementation(() => {
          if (reader.serving?.source !== 'bundled') {
            return Promise.resolve(false);
          }
          disk.builds++;
          disk.seedIndex = reader.serving.name;
          reader.search = true;
          return Promise.resolve(true);
        });
        const queued = () => jobs.queue.mock.calls.map(([{ name }]) => name);
        const handle = { sut, ctx, datasets, reader, jobs, queued };
        workers.push(handle);
        return handle;
      };
      const broadcast = async (event: 'GeocoderSearchReady' | 'GeocoderDatasetSwapped') => {
        for (const { sut } of workers) {
          await (event === 'GeocoderSearchReady' ? sut.reopenSeedSearch() : sut.reload());
        }
      };
      const shutdown = async () => {
        for (const { sut } of workers.splice(0)) {
          await sut.onShutdown();
        }
      };
      return { disk, config, newWorker, broadcast, shutdown };
    };

    beforeEach(async () => {
      await new SystemMetadataRepository(database).delete(SystemMetadataKey.GeocoderState);
    });

    it('should build once on an offline boot and reuse the index after a restart', async () => {
      const device = newDevice(seedOf('2026-12-02'));
      device.config.reverseGeocoding.geocoder.updates = GeocoderUpdates.Off;
      const microservices = device.newWorker(ImmichWorker.Microservices);
      const api = device.newWorker(ImmichWorker.Api);
      await microservices.sut.onBootstrap({ newConfig: device.config });
      await api.sut.onBootstrap({ newConfig: device.config });
      expect(microservices.reader.serving?.source).toBe('bundled');
      expect(microservices.queued()).toEqual([JobName.GeocoderSeedSearch, JobName.GeocoderCleanup]);
      expect(api.queued()).toEqual([]);
      expect(await placeSearchOf(api.sut)).toBe(GeocoderPlaceSearch.Unavailable);

      expect(await microservices.sut.buildSeedSearch()).toBe(JobStatus.Success);
      expect(microservices.ctx.getMock(EventRepository).emit).toHaveBeenCalledWith('GeocoderSearchReady');
      await device.broadcast('GeocoderSearchReady');
      expect(await geocoderState()).toMatchObject({ seedSearch: { name: 'bundled-2026-12-02', state: 'ready' } });
      expect(await placeSearchOf(api.sut)).toBe(GeocoderPlaceSearch.Ready);
      await device.shutdown();

      const restarted = device.newWorker(ImmichWorker.Microservices);
      await restarted.sut.onBootstrap({ newConfig: device.config });
      expect(restarted.reader.search).toBe(true);
      expect(restarted.queued()).not.toContain(JobName.GeocoderSeedSearch);
      expect(await restarted.sut.buildSeedSearch()).toBe(JobStatus.Skipped);
      expect(device.disk.builds).toBe(1);
      await device.shutdown();
    });

    it('should search the seed after its build, then the live index', async () => {
      const device = newDevice(seedOf('2026-11-01'));
      device.config.reverseGeocoding.geocoder.updates = GeocoderUpdates.Mirror;
      const microservices = device.newWorker(ImmichWorker.Microservices);
      const api = device.newWorker(ImmichWorker.Api);
      await microservices.sut.onBootstrap({ newConfig: device.config });
      await api.sut.onBootstrap({ newConfig: device.config });
      expect(microservices.queued()).toEqual([
        JobName.GeocoderSeedSearch,
        JobName.GeocoderCleanup,
        JobName.GeocoderUpdate,
      ]);

      await microservices.sut.buildSeedSearch();
      await device.broadcast('GeocoderSearchReady');
      expect(api.reader.search).toBe(true);

      device.disk.current = live.name;
      await device.broadcast('GeocoderDatasetSwapped');
      expect(api.reader.serving?.name).toBe(live.name);
      expect(await placeSearchOf(api.sut)).toBe(GeocoderPlaceSearch.Ready);
      expect(device.disk.seedIndex).toBe('bundled-2026-11-01');
      await microservices.sut.cleanup();
      expect(device.disk.seedIndex).toBeNull();
      expect(device.disk.builds).toBe(1);
      await device.shutdown();
    });

    it.each([
      ['fall back to the seed index', 'bundled-2026-12-02', []],
      ['queue the seed index build', null, [JobName.GeocoderSeedSearch]],
    ])('should %s when the live generation is quarantined', async (_, seedIndex, jobs) => {
      const device = newDevice(seedOf('2026-12-02'));
      device.config.reverseGeocoding.geocoder.updates = GeocoderUpdates.Mirror;
      device.disk.current = live.name;
      device.disk.seedIndex = seedIndex;
      const microservices = device.newWorker(ImmichWorker.Microservices);
      await microservices.sut.onBootstrap({ newConfig: device.config });
      expect(microservices.reader.serving?.name).toBe(live.name);
      microservices.jobs.queue.mockClear();

      await new SystemMetadataRepository(database).set(SystemMetadataKey.GeocoderState, {
        phase: GeocoderPhase.Error,
        badGeneration: live.name,
      });
      await device.broadcast('GeocoderDatasetSwapped');
      expect(microservices.reader.serving?.source).toBe('bundled');
      expect(microservices.reader.search).toBe(!!seedIndex);
      expect(microservices.queued()).toEqual(jobs);
      await device.shutdown();
    });

    it('should rebuild for a new seed date', async () => {
      const device = newDevice(seedOf('2026-12-02'));
      device.config.reverseGeocoding.geocoder.updates = GeocoderUpdates.Off;
      device.disk.seedIndex = 'bundled-2026-11-01';
      await new SystemMetadataRepository(database).set(SystemMetadataKey.GeocoderState, {
        seedSearch: { name: 'bundled-2026-11-01', state: GeocoderPlaceSearch.Ready },
      });
      const microservices = device.newWorker(ImmichWorker.Microservices);
      await microservices.sut.onBootstrap({ newConfig: device.config });
      expect(microservices.reader.search).toBe(false);
      expect(microservices.queued()).toContain(JobName.GeocoderSeedSearch);
      expect(await placeSearchOf(microservices.sut)).toBe(GeocoderPlaceSearch.Unavailable);
      expect(await microservices.sut.buildSeedSearch()).toBe(JobStatus.Success);
      expect(device.disk.seedIndex).toBe('bundled-2026-12-02');
      expect(await geocoderState()).toMatchObject({ seedSearch: { name: 'bundled-2026-12-02', state: 'ready' } });
      expect(await placeSearchOf(microservices.sut)).toBe(GeocoderPlaceSearch.Ready);
      await device.shutdown();
    });

    it("should not block the API worker's open while the build runs", async () => {
      const device = newDevice(seedOf('2026-12-02'));
      const microservices = device.newWorker(ImmichWorker.Microservices);
      const api = device.newWorker(ImmichWorker.Api);
      await microservices.sut.onBootstrap({ newConfig: device.config });
      await api.sut.onBootstrap({ newConfig: device.config });
      const build = Promise.withResolvers<boolean>();
      const finish = microservices.datasets.buildSeedSearch.getMockImplementation()!;
      microservices.datasets.buildSeedSearch.mockImplementationOnce(async () => {
        await build.promise;
        return finish();
      });
      const job = microservices.sut.buildSeedSearch();
      await vi.waitFor(async () => expect(await placeSearchOf(api.sut)).toBe(GeocoderPlaceSearch.Building));

      await api.sut.reopenSeedSearch();
      expect(api.datasets.reopenSeedSearch).toHaveBeenCalledOnce();
      expect(api.reader.search).toBe(false);
      const { error } = await api.sut.getStatus();
      expect(error).toContain('is being built');

      build.resolve(true);
      expect(await job).toBe(JobStatus.Success);
      await device.broadcast('GeocoderSearchReady');
      expect(api.reader.search).toBe(true);
      await device.shutdown();
    });
  });
});
