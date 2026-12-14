import type { geocoder } from '@immich/native-core';
import { BadRequestException } from '@nestjs/common';
import assert from 'node:assert/strict';
import {
  GEOCODER_CLEANUP_DELAY,
  GEOCODER_LOCK_WARNING,
  GEOCODER_SEARCH_SIZES_MISSING,
  GEOCODER_SELECTION_UNPUBLISHED,
} from 'src/constants.js';
import { defaults, type SystemConfig } from 'src/dtos/config.dto.js';
import {
  ConfigSource,
  DatabaseLock,
  GeocoderPhase,
  GeocoderPlaceSearch,
  GeocoderPreset,
  GeocoderUpdates,
  ImmichWorker,
  JobName,
  JobStatus,
  ManualJobName,
  QueueName,
  SystemMetadataKey,
} from 'src/enum.js';
import { CryptoRepository } from 'src/repositories/crypto.repository.js';
import type { DatasetManifest } from 'src/repositories/geocoder-mirror.repository.js';
import { GeocoderPresetService } from 'src/services/geocoder-preset.service.js';
import { GeocoderService } from 'src/services/geocoder.service.js';
import { JobService } from 'src/services/job.service.js';
import type { SystemMetadata } from 'src/types.js';
import { selectionFingerprint } from 'src/utils/geocode.js';
import { mockEnvData } from 'test/repositories/config.repository.mock.js';
import { mockAdmins } from 'test/repositories/user.repository.mock.js';
import { makeStream, newTestService, type ServiceOverrides } from 'test/utils.js';

const key = SystemMetadataKey.GeocoderState;
const wanted = {
  region: 'planet',
  mode: 'admin-minimal',
  quality: 'simplified',
  poi_tier: 'none',
  water: 'none',
  names: 'en',
};
const latest = { latest: '2026-12-03', oldest_patches: '2026-12-01', build_version: 32, patch_version: 32 };
const manifest = { build: { date: latest.latest }, components: {}, files: {} } as DatasetManifest;
const stamp = {
  buildDate: '2026-12-02',
  buildVersion: 32,
  patchVersion: 32,
  selection: wanted,
  preset: GeocoderPreset.Cities,
};
const serving = {
  stamp,
  path: '/seed',
  name: 'bundled-2026-12-02',
  bytes: 42,
  dataBytes: 19,
  source: 'bundled' as const,
};
const disk = { staging: 10, intermediate: 0, transport: 2, searchScratch: 4, total: 16, shortfall: 0 };
const patch: geocoder.UpdatePlan = {
  kind: 'patch',
  disk,
  dates: [latest.latest],
  dirs: ['test/admin'],
  bytes: 12,
  patches: [{ date: latest.latest, path: 'test/admin/patch.gcpatch', bytes: 12, sha256: 'abc' }],
};
const fresh: geocoder.UpdatePlan = { kind: 'fresh', reason: 'selection', bytes: 42, disk };
const services: GeocoderService[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) {
    await service.onShutdown();
  }
});

const setup = (overrides: Partial<ServiceOverrides> = {}) => {
  const { sut, mocks } = newTestService(GeocoderService, overrides);
  const presetService = newTestService(GeocoderPresetService, {
    ...(mocks as unknown as ServiceOverrides),
    ...overrides,
  }).sut;
  services.push(sut);
  const config = structuredClone(defaults);
  config.reverseGeocoding.geocoder.updates = GeocoderUpdates.Mirror;
  mocks.systemMetadata.set.mockResolvedValue(undefined);
  mocks.database.isBusy.mockReturnValue(false);
  for (const service of [sut, presetService]) {
    vi.spyOn(service, 'getConfig').mockResolvedValue(config);
    vi.spyOn(service, 'getResolvedConfig').mockResolvedValue({ config, fields: {} });
  }
  mocks.config.getEnv.mockReturnValue(
    mockEnvData({ storage: { geocoderLocation: '/datasets', ignoreMountCheckErrors: false } }),
  );
  mocks.config.getWorker.mockReturnValue(ImmichWorker.Microservices);
  mocks.geocoder.withWriter.mockImplementation((_root, work) => work());
  mocks.geocoder.serving.mockReturnValue(serving);
  mocks.geocoder.current.mockResolvedValue(null);
  mocks.geocoder.generations.mockResolvedValue([]);
  mocks.geocoder.readStamp.mockResolvedValue(stamp);
  mocks.geocoder.disk.mockResolvedValue({ availableBytes: 1000, network: false });
  mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest });
  mocks.geocoder.resolveSelection.mockReturnValue(wanted);
  mocks.geocoder.matchesStamp.mockImplementation((config, stamp) => config.preset === stamp.preset);
  mocks.geocoder.searchBudget.mockReturnValue({ searchBytes: 32, searchScratch: 78 });
  mocks.geocoder.planUpdate.mockReturnValue(fresh);
  mocks.cron.create.mockReturnValue(undefined);
  mocks.cron.update.mockReturnValue(undefined);
  mocks.crypto.hashSha256.mockReturnValue(Buffer.from('key'));
  mocks.geocoder.resolve.mockReturnValue({ files: {}, objects: [] });
  mocks.geocoder.canLink.mockResolvedValue(true);
  mocks.geocoder.leasedGenerations.mockResolvedValue(['lagging-worker']);
  mocks.geocoder.plan.mockReturnValue(fresh);
  mocks.geocoder.credits.mockReturnValue([]);
  mocks.geocoder.hasPlaceSearch.mockReturnValue(true);
  return { sut, presetService, mocks, config };
};

const unreachable = (mocks: ReturnType<typeof setup>['mocks']) =>
  mocks.geocoderMirror.target.mockRejectedValue(new Error('fetch failed'));
const unresolvable = (mocks: ReturnType<typeof setup>['mocks']) => {
  const broken = { ...manifest, presets: [{ id: GeocoderPreset.Cities, audience: 'immich' }], axes: {} };
  mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: broken as unknown as DatasetManifest });
  mocks.geocoder.resolveSelection.mockImplementation((catalog) => {
    if (catalog === broken) {
      throw new Error('Unknown names');
    }
    return wanted;
  });
};

const answeredBy = ({ preset, selection }: { preset: string; selection: string }) => ({
  geocodePreset: preset,
  geocodeSelection: selection,
});

const withInstallQueue = () => {
  const crypto = new CryptoRepository();
  const { sut, mocks, config } = setup({ crypto });
  const installs: string[] = [];
  mocks.job.queue.mockImplementation((item) => {
    if (item.name === JobName.GeocoderInstall && item.data?.selectionKey) {
      installs.push(item.data.selectionKey);
    }
    return Promise.resolve();
  });
  mocks.job.isGeocoderInstallPending.mockImplementation((selectionKey) =>
    Promise.resolve(installs.includes(selectionKey)),
  );
  const jobs = newTestService(JobService, {
    crypto,
    job: mocks.job as never,
    geocoder: mocks.geocoder as never,
    config: mocks.config as never,
  }).sut;
  vi.spyOn(jobs, 'getConfig').mockResolvedValue(config);
  const standard = structuredClone(config);
  standard.reverseGeocoding.geocoder.preset = GeocoderPreset.Standard;
  return { sut, mocks, config, jobs, installs, standard };
};

const seedLive = { ...serving, name: 'latest', path: '/datasets/generations/latest', source: 'live' as const };
const seedSetup = () => {
  const context = setup();
  context.mocks.geocoder.hasPlaceSearch.mockReturnValue(false);
  context.mocks.geocoder.buildSeedSearch.mockResolvedValue(true);
  context.mocks.geocoder.indexBytes.mockResolvedValue(null);
  context.mocks.geocoder.disk.mockResolvedValue({ availableBytes: 1024 ** 3, network: false });
  return context;
};
const savedSeedSearch = (mocks: ReturnType<typeof setup>['mocks']) =>
  mocks.systemMetadata.set.mock.calls.map(([, value]) => (value as { seedSearch?: unknown }).seedSearch);
const sweepSetup = (servedFor: number, network = false) => {
  const context = seedSetup();
  const { mocks } = context;
  mocks.geocoder.serving.mockReturnValue(seedLive);
  mocks.geocoder.current.mockResolvedValue(seedLive.name);
  mocks.geocoder.generations.mockResolvedValue([seedLive.name]);
  mocks.geocoder.indexBytes.mockResolvedValue(63_000_000);
  mocks.geocoder.disk.mockResolvedValue({ availableBytes: 1000, network });
  mocks.geocoder.currentSince.mockResolvedValue(Date.now() - servedFor);
  return context;
};
const removesRetired = () => {
  const context = setup();
  context.mocks.geocoder.current.mockResolvedValue('current');
  context.mocks.geocoder.generations.mockResolvedValue(['current', 'previous']);
  context.mocks.geocoder.retiredAt.mockResolvedValue(Date.now() - GEOCODER_CLEANUP_DELAY - 1000);
  context.mocks.geocoder.removeGeneration.mockResolvedValue(true);
  return context;
};
const failedForSpace = { phase: GeocoderPhase.Error, requiredBytes: 20, shortfall: 4 };

describe(GeocoderService.name, () => {
  const geocoding = {
    requestId: 'abc',
    target: { preset: 'cities', selection: selectionFingerprint(wanted) },
    force: true,
  };
  const pending = {
    assetId: 'asset',
    latitude: 39,
    longitude: -108,
    geocodeDatasetBuild: null,
    geocodeSelection: null,
    geocodePreset: null,
    updateId: 'before',
    lockedProperties: null,
  };

  it('should stream a thousand IDs per job and stop a superseded scan', async () => {
    const { sut, mocks } = setup();
    const assets = Array.from({ length: 1001 }, (_, i) => ({ id: String(i) }));
    mocks.assetJob.streamForGeocoding.mockReturnValue(makeStream(assets));
    mocks.geocoder.matchesStamp.mockReturnValueOnce(true).mockReturnValueOnce(false);
    expect(await sut.queueGeocoding(geocoding)).toBe(JobStatus.Skipped);
    expect(mocks.job.queue).toHaveBeenCalledExactlyOnceWith({
      name: JobName.AssetGeocode,
      data: { ...geocoding, ids: assets.slice(0, 1000).map(({ id }) => id) },
    });
    expect(mocks.logger.log).toHaveBeenCalledWith(
      expect.stringContaining('Abandoning geocoding request abc for cities'),
    );
  });

  it('should retry a run until this worker opens the selected dataset', async () => {
    const { sut, mocks } = setup();
    mocks.assetJob.streamForGeocoding.mockReturnValue(makeStream([{ id: 'asset' }]));
    mocks.geocoder.serving.mockReturnValue(null);
    await expect(sut.queueGeocoding(geocoding)).rejects.toThrow('waits for this worker');
    expect(mocks.job.queue).not.toHaveBeenCalled();
    expect(mocks.logger.log).not.toHaveBeenCalled();
  });

  it('should retry a batch while this worker still serves the previous selection', async () => {
    const { sut, mocks } = setup();
    mocks.geocoder.serving.mockReturnValue({ ...serving, stamp: { ...stamp, preset: GeocoderPreset.Standard } });
    await expect(sut.geocodeAssets({ ...geocoding, ids: ['asset'] })).rejects.toThrow('waits for this worker');
    expect(mocks.asset.getExifLocations).not.toHaveBeenCalled();
  });

  it('should read the saved configuration when checking a request', async () => {
    const { sut, mocks } = setup();
    mocks.assetJob.streamForGeocoding.mockReturnValue(makeStream([{ id: 'asset' }]));
    await sut.queueGeocoding(geocoding);
    expect(sut.getConfig).toHaveBeenCalledWith({ withCache: false });
  });

  it('should abandon a request once reverse geocoding is disabled', async () => {
    const { sut, mocks, config } = setup();
    config.reverseGeocoding.enabled = false;
    expect(await sut.geocodeAssets({ ...geocoding, ids: ['asset'] })).toBe(JobStatus.Skipped);
    expect(mocks.asset.getExifLocations).not.toHaveBeenCalled();
    expect(mocks.logger.log).toHaveBeenCalledWith(expect.stringContaining('reverse geocoding is disabled'));
  });

  it('should drop a queued batch when its preset is superseded', async () => {
    const { sut, mocks } = setup();
    const target = { preset: 'standard', selection: geocoding.target.selection };
    expect(await sut.geocodeAssets({ ...geocoding, target, ids: ['asset'] })).toBe(JobStatus.Skipped);
    expect(mocks.asset.getExifLocations).not.toHaveBeenCalled();
  });

  it('should check the saved preset defaults before running a queued batch', async () => {
    const { sut, mocks, config } = setup();
    mocks.geocoder.cachedManifest.mockResolvedValue({ mirror: config.reverseGeocoding.geocoder.mirrorUrl, manifest });
    mocks.geocoder.matchesStamp.mockImplementation((_config, _stamp, catalog) => catalog === null);
    expect(await sut.geocodeAssets({ ...geocoding, ids: ['asset'] })).toBe(JobStatus.Skipped);
    expect(mocks.geocoder.matchesStamp).toHaveBeenCalledWith(config.reverseGeocoding.geocoder, stamp, manifest);
    expect(mocks.asset.getExifLocations).not.toHaveBeenCalled();
  });

  it('should skip assets that lost a coordinate or gained a stamp since the scan', async () => {
    const { sut, mocks } = setup();
    mocks.asset.getExifLocations.mockResolvedValue([
      { ...pending, latitude: null },
      { ...pending, longitude: null },
      { ...pending, geocodeDatasetBuild: new Date(), ...answeredBy(geocoding.target) },
    ]);
    expect(await sut.geocodeAssets({ ...geocoding, force: false, ids: ['asset'] })).toBe(JobStatus.Success);
    expect(mocks.geocoder.reverse).not.toHaveBeenCalled();
    expect(mocks.asset.updateGeocodeLocations).not.toHaveBeenCalled();
  });

  it('should answer a Missing asset that another selection answered', async () => {
    const { sut, mocks } = setup();
    const seed = { preset: 'cities', selection: selectionFingerprint({ ...wanted, region: 'seed' }) };
    mocks.asset.getExifLocations.mockResolvedValue([
      { ...pending, geocodeDatasetBuild: new Date(), ...answeredBy(seed) },
    ]);
    mocks.geocoder.reverse.mockResolvedValue({ answer: {}, stamp });
    expect(await sut.geocodeAssets({ ...geocoding, force: false, ids: ['asset'] })).toBe(JobStatus.Success);
    expect(mocks.asset.updateGeocodeLocations).toHaveBeenCalledWith(
      [expect.objectContaining({ assetId: 'asset', ...answeredBy(geocoding.target) })],
      undefined,
    );
  });

  it('should pass the request target to the Missing scan', async () => {
    const { sut, mocks } = setup();
    mocks.assetJob.streamForGeocoding.mockReturnValue(makeStream([]));
    await sut.queueGeocoding({ ...geocoding, force: false });
    expect(mocks.assetJob.streamForGeocoding).toHaveBeenCalledWith(geocoding.target, false, undefined);
  });

  it('should retry a batch whose lookup raced a dataset swap', async () => {
    const { sut, mocks } = setup();
    mocks.asset.getExifLocations.mockResolvedValue([pending]);
    mocks.geocoder.reverse.mockResolvedValue({ answer: {}, stamp: { ...stamp, preset: 'streets' } });
    await expect(sut.geocodeAssets({ ...geocoding, ids: ['asset'] })).rejects.toThrow('swapped during the batch');
    expect(mocks.asset.updateGeocodeLocations).not.toHaveBeenCalled();
  });

  it('should retry a batch whose dataset closed during the lookup', async () => {
    const { sut, mocks } = setup();
    mocks.asset.getExifLocations.mockResolvedValue([pending]);
    mocks.geocoder.reverse.mockResolvedValue(null);
    await expect(sut.geocodeAssets({ ...geocoding, ids: ['asset'] })).rejects.toThrow('swapped during the batch');
    expect(mocks.asset.updateGeocodeLocations).not.toHaveBeenCalled();
  });

  it('should discard the batch when its lookup came from a newly selected dataset', async () => {
    const { sut, mocks } = setup();
    mocks.asset.getExifLocations.mockResolvedValue([pending]);
    mocks.geocoder.matchesStamp.mockReturnValueOnce(true).mockReturnValueOnce(false);
    mocks.geocoder.reverse.mockResolvedValue({ answer: {}, stamp: { ...stamp, preset: 'streets' } });
    expect(await sut.geocodeAssets({ ...geocoding, ids: ['asset'] })).toBe(JobStatus.Skipped);
    expect(mocks.asset.updateGeocodeLocations).not.toHaveBeenCalled();
  });

  it('should recheck the selected preset before committing the batch', async () => {
    const { sut, mocks } = setup();
    mocks.geocoder.matchesStamp.mockReturnValueOnce(true).mockReturnValueOnce(false);
    mocks.asset.getExifLocations.mockResolvedValue([pending]);
    mocks.geocoder.reverse.mockResolvedValue({ answer: {}, stamp });
    expect(await sut.geocodeAssets({ ...geocoding, ids: ['asset'] })).toBe(JobStatus.Skipped);
    expect(mocks.asset.updateGeocodeLocations).not.toHaveBeenCalled();
  });

  it('should leave the dataset alone while disabled', async () => {
    const { sut, config, mocks } = setup();
    config.reverseGeocoding.enabled = false;
    expect(await sut.update({})).toBe(JobStatus.Skipped);
    expect(mocks.database.withLock).not.toHaveBeenCalled();
  });

  it('should serve the seed offline on bootstrap without enqueueing a download', async () => {
    const { sut, config, mocks } = setup();
    config.reverseGeocoding.geocoder.updates = GeocoderUpdates.Off;
    await sut.onBootstrap({ newConfig: config });
    expect(mocks.geocoder.current).toHaveBeenCalled();
    expect(mocks.job.queue).toHaveBeenCalledExactlyOnceWith({ name: JobName.GeocoderCleanup });
    expect(await sut.getStatus()).toMatchObject({ serving: { source: 'bundled' } });
    expect(await sut.update({})).toBe(JobStatus.Skipped);
    expect(mocks.geocoderMirror.target).not.toHaveBeenCalled();
  });

  it('should hold metadata extraction until the dataset opens', async () => {
    const { sut, config, mocks } = setup();
    await sut.holdMetadataExtraction();
    expect(mocks.job.pause).toHaveBeenCalledExactlyOnceWith(QueueName.MetadataExtraction);
    expect(mocks.job.resume).not.toHaveBeenCalled();

    await sut.onBootstrap({ newConfig: config });

    expect(mocks.job.resume).toHaveBeenCalledExactlyOnceWith(QueueName.MetadataExtraction);
    expect(mocks.geocoder.current.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.job.resume.mock.invocationCallOrder[0],
    );
  });

  it('should resume metadata extraction when reverse geocoding is disabled', async () => {
    const { sut, config, mocks } = setup();
    config.reverseGeocoding.enabled = false;
    await sut.onBootstrap({ newConfig: config });
    expect(mocks.geocoder.current).not.toHaveBeenCalled();
    expect(mocks.job.resume).toHaveBeenCalledExactlyOnceWith(QueueName.MetadataExtraction);
  });

  it('should resume metadata extraction when the geocoder fails to start', async () => {
    const { sut, config, mocks } = setup();
    mocks.systemMetadata.get.mockRejectedValue(new Error('database unavailable'));
    await expect(sut.onBootstrap({ newConfig: config })).rejects.toThrow('database unavailable');
    expect(mocks.job.resume).toHaveBeenCalledExactlyOnceWith(QueueName.MetadataExtraction);
  });

  it('should leave metadata extraction to the microservices worker', async () => {
    const { sut, config, mocks } = setup();
    mocks.config.getWorker.mockReturnValue(ImmichWorker.Api);
    await sut.onBootstrap({ newConfig: config });
    expect(mocks.job.resume).not.toHaveBeenCalled();
  });

  it('should report a serving dataset without place search in the status', async () => {
    const { sut, mocks } = setup();
    mocks.geocoder.hasPlaceSearch.mockReturnValue(false);
    const status = await sut.getStatus();
    expect(status).toMatchObject({ serving: { name: serving.name }, placeSearch: GeocoderPlaceSearch.Unavailable });
    expect(status.error).toBeUndefined();
    mocks.geocoder.serving.mockReturnValue(null);
    expect(await sut.getStatus()).toMatchObject({ serving: null, placeSearch: GeocoderPlaceSearch.Unavailable });
  });

  it('should validate a new online selection with the mirror', async () => {
    const { sut, config, mocks } = setup();
    config.reverseGeocoding.geocoder.preset = GeocoderPreset.Streets;
    await sut.validate({ newConfig: config, oldConfig: structuredClone(defaults) });
    expect(mocks.geocoderMirror.target).toHaveBeenCalledOnce();
    const oldConfig = structuredClone(defaults);
    oldConfig.reverseGeocoding.geocoder.updates = GeocoderUpdates.Mirror;
    mocks.geocoder.cachedManifest.mockResolvedValue({ mirror: config.reverseGeocoding.geocoder.mirrorUrl, manifest });
    await sut.validate({ newConfig: config, oldConfig });
    expect(mocks.geocoderMirror.target).toHaveBeenCalledOnce();
  });

  it('should consult the mirror when a cached manifest cannot resolve a new preset', async () => {
    const { sut, config, mocks } = setup();
    config.reverseGeocoding.geocoder.preset = GeocoderPreset.Max;
    mocks.geocoder.cachedManifest.mockResolvedValue({ mirror: config.reverseGeocoding.geocoder.mirrorUrl, manifest });
    mocks.geocoder.resolveSelection.mockImplementationOnce(() => {
      throw new Error('absent from cache');
    });
    await sut.validate({ newConfig: config, oldConfig: structuredClone(defaults) });
    expect(mocks.geocoderMirror.target).toHaveBeenCalledOnce();
  });

  it('should reopen periodically on the API worker after a missed swap', async () => {
    const { sut, config, mocks } = setup();
    vi.useFakeTimers();
    try {
      mocks.config.getWorker.mockReturnValue(ImmichWorker.Api);
      await sut.onBootstrap({ newConfig: config });
      expect(mocks.job.queue).not.toHaveBeenCalled();
      mocks.cron.create.mock.calls[0][0].onTick();
      await vi.advanceTimersByTimeAsync(0);
      expect(mocks.geocoder.current).toHaveBeenCalledTimes(2);
    } finally {
      await sut.onShutdown();
      vi.useRealTimers();
    }
  });

  it('should not reopen a reader when disabled during a swap', async () => {
    const { sut, mocks, config } = setup();
    await sut.onBootstrap({ newConfig: config });
    const metadata = Promise.withResolvers<null>();
    mocks.systemMetadata.get.mockImplementationOnce(() => metadata.promise);
    const reload = sut.reload();
    await sut.onShutdown();
    mocks.geocoder.current.mockClear();
    metadata.resolve(null);
    await reload;
    expect(mocks.geocoder.current).not.toHaveBeenCalled();
  });

  it('should start the bundled reader when the volume check fails', async () => {
    const { sut, mocks, config } = setup();
    mocks.geocoder.disk.mockRejectedValueOnce(new Error('volume unavailable'));
    await sut.onBootstrap({ newConfig: config });
    expect(mocks.logger.warn).toHaveBeenCalledWith(expect.stringContaining('volume unavailable'));
    expect(mocks.geocoder.current).toHaveBeenCalledOnce();
  });

  it('should keep an early update running when the worker finishes bootstrap', async () => {
    const { sut, mocks, config } = setup();
    mocks.geocoderMirror.download.mockImplementation(async (_base, _manifest, _files, _dest, signal) => {
      await sut.onBootstrap({ newConfig: config });
      signal.throwIfAborted();
    });
    expect(await sut.update({})).toBe(JobStatus.Success);
  });

  it('should keep serving when the desired offline preset is unavailable', async () => {
    const { sut, config } = setup();
    Object.assign(config.reverseGeocoding.geocoder, { preset: GeocoderPreset.Streets, updates: GeocoderUpdates.Off });
    await sut.onBootstrap({ newConfig: config });
    expect(await sut.getStatus()).toMatchObject({
      desiredPreset: GeocoderPreset.Streets,
      serving: { preset: GeocoderPreset.Cities },
      error: expect.stringContaining('mirror'),
    });
    await expect(sut.validate({ newConfig: config, oldConfig: structuredClone(defaults) })).rejects.toThrow('mirror');
  });

  it.each([
    ['a cached catalog the binding rejects', 'catalog', JobName.GeocoderInstall],
    ['an unreadable seed stamp', 'stamp', JobName.GeocoderUpdate],
  ])('should report ready after a good check that follows %s at boot', async (_, broken, check) => {
    const { sut, mocks, config } = setup();
    const mirror = config.reverseGeocoding.geocoder.mirrorUrl;
    const rejected = { build: { date: '2026-11-01' } } as DatasetManifest;
    let cached = { mirror, manifest: broken === 'catalog' ? rejected : manifest };
    let state: SystemMetadata[typeof key] | null = null;
    mocks.systemMetadata.get.mockImplementation(() => Promise.resolve(state));
    mocks.systemMetadata.set.mockImplementation((_key, value) => {
      state = value as typeof state;
      return Promise.resolve();
    });
    mocks.geocoder.cachedManifest.mockImplementation(() => Promise.resolve(cached));
    mocks.geocoder.cacheManifest.mockImplementation((_root, url, value) => {
      cached = { mirror: url, manifest: value };
      return Promise.resolve();
    });
    let stampReadable = broken !== 'stamp';
    mocks.geocoder.seedStamp.mockImplementation(() =>
      stampReadable ? Promise.resolve(stamp) : Promise.reject(new Error('EACCES: permission denied')),
    );
    mocks.geocoder.matchesStamp.mockImplementation((choice, { preset }, catalog) => {
      if (catalog === rejected) {
        throw new Error('missing field `presets`');
      }
      return choice.preset === preset;
    });
    mocks.geocoder.plan.mockReturnValue({ kind: 'current', disk });

    await sut.onBootstrap({ newConfig: config });
    expect(mocks.job.queue).toHaveBeenCalledWith(expect.objectContaining({ name: check }));
    stampReadable = true;
    expect(await sut.update({})).toBe(JobStatus.Success);

    const status = await sut.getStatus();
    expect(status.phase).toBe(GeocoderPhase.Ready);
    expect(status.error).toBeUndefined();
  });

  it('should record an unpublished combination without the catalog rule id', async () => {
    const { sut, mocks } = setup();
    const rule = 'admin-minimal-needs-simplified';
    const catalog = {
      ...manifest,
      constraints: [{ id: rule, when: { mode: 'admin-minimal' }, requires: { quality: 'simplified' } }],
    } as DatasetManifest;
    mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: catalog });
    mocks.geocoder.resolveSelection.mockImplementation(() => {
      throw new Error(`${rule}: Cities and towns need simplified boundaries`);
    });
    let state: SystemMetadata[typeof key] | null = null;
    mocks.systemMetadata.get.mockImplementation(() => Promise.resolve(state));
    mocks.systemMetadata.set.mockImplementation((_key, value) => {
      state = value as typeof state;
      return Promise.resolve();
    });

    await expect(sut.update({})).rejects.toThrow(GEOCODER_SELECTION_UNPUBLISHED);

    const status = await sut.getStatus();
    expect(status).toMatchObject({ phase: GeocoderPhase.Error, selectionUnpublished: true });
    expect(status.error).toBeUndefined();
    expect(JSON.stringify(status)).not.toContain(rule);
  });

  it('should finish a check when the next update cannot be sized', async () => {
    const { sut, mocks } = setup();
    mocks.geocoder.plan.mockReturnValue({ kind: 'current', disk });
    mocks.geocoder.matchesStamp.mockImplementation(() => {
      throw new Error('missing field `presets`');
    });
    expect(await sut.update({})).toBe(JobStatus.Success);
    expect(mocks.logger.debug).toHaveBeenCalledWith(expect.stringContaining('missing field'));
  });

  it('should reject a cached host-only preset offline despite a matching stamp', async () => {
    const { sut, mocks, config } = setup();
    config.reverseGeocoding.geocoder.updates = GeocoderUpdates.Off;
    mocks.geocoder.cachedManifest.mockResolvedValue({ mirror: config.reverseGeocoding.geocoder.mirrorUrl, manifest });
    mocks.geocoder.seedStamp.mockResolvedValue(stamp);
    mocks.geocoder.resolveSelection.mockImplementation(() => {
      throw new Error('Unavailable geocoder preset: cities for immich');
    });
    await expect(sut.validate({ newConfig: config, oldConfig: defaults })).rejects.toThrow();
    await sut.onBootstrap({ newConfig: config });
    expect(await sut.getStatus()).toMatchObject({ desiredSelection: null, serving: { name: serving.name } });
    expect(mocks.geocoderMirror.target).not.toHaveBeenCalled();
  });

  it('should require the installed preset when two presets have identical axes', async () => {
    const { sut, mocks, config } = setup();
    config.reverseGeocoding.geocoder.updates = GeocoderUpdates.Off;
    config.reverseGeocoding.geocoder.preset = GeocoderPreset.Streets;
    mocks.geocoder.cachedManifest.mockResolvedValue({ mirror: config.reverseGeocoding.geocoder.mirrorUrl, manifest });
    mocks.geocoder.seedStamp.mockResolvedValue(null);
    await expect(sut.validate({ newConfig: config, oldConfig: defaults })).rejects.toThrow('mirror');
    expect(mocks.geocoder.matchesStamp).toHaveBeenCalledWith(
      { ...config.reverseGeocoding.geocoder, enabled: true },
      stamp,
      manifest,
    );
  });

  it('should recover offline status from the live stamp after a database restore', async () => {
    const { sut, config, mocks } = setup();
    config.reverseGeocoding.geocoder.updates = GeocoderUpdates.Off;
    mocks.geocoder.serving.mockReturnValue({ ...serving, source: 'live' });
    mocks.systemMetadata.get.mockResolvedValue({ phase: GeocoderPhase.Downloading });
    await sut.onBootstrap({ newConfig: config });
    expect(await sut.getStatus()).toMatchObject({
      desiredSelection: { poiTier: wanted.poi_tier, region: wanted.region },
      serving: { source: 'live', buildDate: stamp.buildDate },
    });
  });

  it("should use the serving stamp offline when the cache is another mirror's", async () => {
    const { sut, config, mocks } = setup();
    config.reverseGeocoding.geocoder.updates = GeocoderUpdates.Off;
    mocks.geocoder.cachedManifest.mockResolvedValue({ mirror: 'old', manifest });
    await sut.validate({ newConfig: config, oldConfig: structuredClone(defaults) });
    expect(mocks.geocoder.resolveSelection).not.toHaveBeenCalled();
    expect(mocks.geocoderMirror.target).not.toHaveBeenCalled();
  });

  it('should check for the copy fallback on filesystems without hard links', async () => {
    const { sut, mocks } = setup();
    mocks.geocoder.disk.mockResolvedValue({ availableBytes: disk.total + 3, network: true });
    mocks.geocoder.canLink.mockResolvedValue(false);
    mocks.geocoder.resolve.mockReturnValue({ files: { data: { size: 10, source: 'data', sha256: '' } }, objects: [] });
    await expect(sut.update({})).rejects.toThrow('7 more bytes');
    expect(mocks.geocoderMirror.download).not.toHaveBeenCalled();
    expect(await sut.getStatus()).toMatchObject({ networkFilesystem: true, unsafeLocks: false });
  });

  it('should report a network filesystem without shared locks apart from the dataset error', async () => {
    const { sut, mocks } = setup();
    mocks.geocoder.disk.mockResolvedValue({ availableBytes: 1000, network: true, unsafeLocks: true });
    const status = await sut.getStatus();
    expect(status).toMatchObject({ networkFilesystem: true, unsafeLocks: true });
    expect(status.error).toBeUndefined();
    expect(JSON.stringify(status)).not.toContain(GEOCODER_LOCK_WARNING);
  });

  it('should budget only the copied files for a patch without hard links', async () => {
    const { sut, mocks } = setup();
    mocks.geocoder.canLink.mockResolvedValue(false);
    mocks.geocoder.plan.mockReturnValue(patch);
    await sut.update({});
    expect(mocks.geocoder.plan).toHaveBeenCalledWith(
      expect.objectContaining({ baseCopyBytes: serving.dataBytes }),
      undefined,
    );
  });

  it('should keep the install pending when the stamp infers the region', async () => {
    const { sut, mocks, config } = setup();
    config.reverseGeocoding.geocoder.mirrorUrl = 'https://new.example.test/';
    const europe = { ...wanted, region: 'europe' };
    mocks.geocoder.serving.mockReturnValue({ ...serving, stamp: { ...stamp, selection: europe } });
    mocks.job.isGeocoderInstallPending.mockResolvedValue(true);
    expect(await sut.getStatus()).toMatchObject({
      desiredSelection: expect.objectContaining({ region: 'europe' }),
      installQueued: true,
    });
  });

  it('should end an install before staging if the mirror lacks search sizes', async () => {
    const { sut, mocks } = setup();
    mocks.geocoder.searchBudget.mockReturnValue(null);
    await expect(sut.update({})).rejects.toThrow(GEOCODER_SEARCH_SIZES_MISSING);
    expect(mocks.geocoderMirror.download).not.toHaveBeenCalled();
  });

  it.each(['current', 'ahead'] as const)(
    'should keep a %s dataset ready when the mirror lacks search sizes',
    async (kind) => {
      const { sut, mocks } = setup();
      mocks.geocoder.searchBudget.mockReturnValue(null);
      mocks.geocoder.plan.mockReturnValue({ kind, disk });
      expect(await sut.update({ nightly: true })).toBe(JobStatus.Success);
      expect(mocks.geocoder.plan).toHaveBeenCalledWith(expect.anything(), serving.path);
      expect(mocks.systemMetadata.set).toHaveBeenLastCalledWith(
        key,
        expect.objectContaining({ phase: GeocoderPhase.Ready, error: undefined }),
      );
    },
  );

  it('should name a serving dataset with the saved overrides Custom', async () => {
    const { sut, config } = setup();
    config.reverseGeocoding.geocoder.customize.region = 'europe';
    expect(await sut.getStatus()).toMatchObject({ serving: { custom: true } });
  });

  describe('an option the config file sets', () => {
    const fileSets = (value: string) => {
      const context = setup();
      const { sut, presetService, mocks, config } = context;
      config.reverseGeocoding.geocoder.preset = GeocoderPreset.Standard;
      config.reverseGeocoding.geocoder.customize.names = value;
      for (const service of [sut, presetService]) {
        vi.spyOn(service, 'getResolvedConfig').mockResolvedValue({
          config,
          fields: {
            'reverseGeocoding.geocoder.customize.names': {
              sources: [
                { source: ConfigSource.Default, value: null },
                { source: ConfigSource.File, value },
              ],
            },
          },
        });
      }
      const catalog = {
        ...manifest,
        presets: Object.values(GeocoderPreset).map((id) => ({ id, audience: 'immich', selections: wanted })),
        axes: {},
      } as unknown as DatasetManifest;
      mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: catalog });
      mocks.geocoder.cachedManifest.mockResolvedValue({
        mirror: config.reverseGeocoding.geocoder.mirrorUrl,
        manifest: catalog,
      });
      mocks.geocoder.serving.mockReturnValue({
        ...serving,
        source: 'live',
        name: 'live-standard',
        path: '/datasets/generations/live-standard',
        stamp: { ...stamp, preset: GeocoderPreset.Standard, selection: { ...wanted, names: value } },
      });
      return context;
    };

    it.each([
      ['the preset value', wanted.names, false],
      ['another value', 'all', true],
    ])('should name the selection Custom in every state only for %s', async (_, value, custom) => {
      const { sut, presetService, mocks } = fileSets(value);

      expect(await sut.getStatus()).toMatchObject({ serving: { custom } });
      await sut.update({});
      expect(mocks.systemMetadata.set).toHaveBeenCalledWith(
        key,
        expect.objectContaining({ download: expect.objectContaining({ preset: GeocoderPreset.Standard, custom }) }),
      );
      const { presets } = await presetService.getPresets({});
      expect(presets.find(({ preset }) => preset === GeocoderPreset.Standard)?.custom).toBe(custom);
    });

    it.each([
      { state: 'cannot be reached', mirror: unreachable, value: wanted.names, custom: false },
      { state: 'cannot be reached', mirror: unreachable, value: 'all', custom: true },
      { state: 'lists a preset it cannot resolve', mirror: unresolvable, value: wanted.names, custom: false },
      { state: 'lists a preset it cannot resolve', mirror: unresolvable, value: 'all', custom: true },
    ])('should use the cached catalog when the mirror $state (file sets $value)', async ({ mirror, value, custom }) => {
      const { sut, presetService, mocks } = fileSets(value);
      mirror(mocks);

      expect(await sut.getStatus()).toMatchObject({ serving: { custom } });
      const { presets } = await presetService.getPresets({});
      expect(presets.find(({ preset }) => preset === GeocoderPreset.Standard)?.custom).toBe(custom);
    });

    it.each([
      ['the region of the bundled seed', 'test', false],
      ['another region', 'europe', true],
    ])('should compare a file option with the seed without a catalog: %s', async (_, region, custom) => {
      const { sut, presetService, mocks, config } = setup();
      const seed = { ...stamp, selection: { ...wanted, region: 'test' } };
      config.reverseGeocoding.geocoder.customize.region = region;
      for (const service of [sut, presetService]) {
        vi.spyOn(service, 'getResolvedConfig').mockResolvedValue({
          config,
          fields: {
            'reverseGeocoding.geocoder.customize.region': {
              sources: [
                { source: ConfigSource.Default, value: null },
                { source: ConfigSource.Env, value: region },
              ],
            },
          },
        });
      }
      mocks.geocoder.cachedManifest.mockResolvedValue(null);
      mocks.geocoderMirror.target.mockRejectedValue(new Error('fetch failed'));
      mocks.geocoder.seedStamp.mockResolvedValue(seed);
      mocks.geocoder.seedInfo.mockResolvedValue({ stamp: seed, bytes: 261 });
      mocks.geocoder.serving.mockReturnValue({ ...serving, stamp: seed });
      mocks.geocoder.matchesStamp.mockImplementation(
        (choice, { preset, selection }) =>
          choice.preset === preset && (choice.customize.region ?? selection.region) === selection.region,
      );

      expect(await sut.getStatus()).toMatchObject({ serving: { custom } });
      const { presets } = await presetService.getPresets({});
      expect(presets[0]).toMatchObject({ preset: GeocoderPreset.Cities, custom });
    });

    it('should treat an editable option set to the preset value as Custom', async () => {
      const { sut, config } = fileSets(wanted.names);
      config.reverseGeocoding.geocoder.customize.region = wanted.region;
      expect(await sut.getStatus()).toMatchObject({ serving: { custom: true } });
    });
  });

  it('should name a serving dataset of its preset defaults after the preset', async () => {
    const { sut } = setup();
    expect(await sut.getStatus()).toMatchObject({ serving: { custom: false } });
  });

  it.each([
    [true, false],
    [false, true],
  ])('should check a replaced serving dataset against its preset defaults: %s', async (defaults, custom) => {
    const { sut, mocks, config } = setup();
    config.reverseGeocoding.geocoder.preset = GeocoderPreset.Standard;
    mocks.geocoder.matchesStamp.mockImplementation(
      (_choice, _stamp, _manifest, overrides) => overrides !== undefined && defaults,
    );
    expect(await sut.getStatus()).toMatchObject({ serving: { custom } });
    expect(mocks.geocoder.matchesStamp).toHaveBeenCalledWith(
      expect.objectContaining({ preset: stamp.preset }),
      stamp,
      null,
      {},
    );
  });

  it('should keep the publisher name of a serving dataset with a retired preset', async () => {
    const { sut, mocks } = setup();
    mocks.geocoder.serving.mockReturnValue({ ...serving, stamp: { ...stamp, preset: 'smallest' } });
    mocks.geocoder.matchesStamp.mockReturnValue(false);
    expect(await sut.getStatus()).toMatchObject({ serving: { custom: false } });
  });

  it('should report the queued selection even before its manifest has been cached', async () => {
    const { sut, config, mocks } = setup();
    config.reverseGeocoding.geocoder.customize.region = 'europe';
    mocks.geocoder.matchesStamp.mockReturnValue(false);
    mocks.job.isGeocoderInstallPending.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(sut.getStatus()).resolves.toMatchObject({ desiredSelection: null, installQueued: true });
    expect(mocks.job.isGeocoderInstallPending).toHaveBeenCalledWith(Buffer.from('key').toString('hex'));
    await expect(sut.getStatus()).resolves.toMatchObject({ installQueued: false });
  });

  describe('install marker', () => {
    it('should show a saved change as queued', async () => {
      const { sut, config, installs, standard } = withInstallQueue();
      await sut.onSelectionSaved({ oldConfig: config, newConfig: standard });
      vi.mocked(sut.getConfig).mockResolvedValue(standard);
      expect(installs).toHaveLength(1);
      await expect(sut.getStatus()).resolves.toMatchObject({ installQueued: true });
    });

    it('should show a manual install of an unserved selection as queued', async () => {
      const { sut, jobs, standard } = withInstallQueue();
      vi.mocked(sut.getConfig).mockResolvedValue(standard);
      vi.mocked(jobs.getConfig).mockResolvedValue(standard);
      await jobs.create({ name: ManualJobName.GeocoderUpdate });
      await expect(sut.getStatus()).resolves.toMatchObject({ installQueued: true });
    });

    it('should keep a ready dataset ready when a check is queued', async () => {
      const { sut, mocks, jobs, installs } = withInstallQueue();
      await jobs.create({ name: ManualJobName.GeocoderUpdate });
      expect(mocks.job.queue).toHaveBeenCalledExactlyOnceWith({ name: JobName.GeocoderUpdate });
      expect(installs).toEqual([]);
      await expect(sut.getStatus()).resolves.toMatchObject({ installQueued: false });
    });

    it('should keep a ready dataset ready after a restart', async () => {
      const { sut, mocks, config, installs } = withInstallQueue();
      await sut.onBootstrap({ newConfig: config });
      expect(mocks.job.queue).toHaveBeenCalledWith({ name: JobName.GeocoderUpdate });
      expect(installs).toEqual([]);
      await expect(sut.getStatus()).resolves.toMatchObject({ installQueued: false });
    });

    it.each<[string, (config: SystemConfig) => void]>([
      [
        'nightly updates turned on',
        ({ reverseGeocoding }) => {
          reverseGeocoding.geocoder.updates = GeocoderUpdates.Off;
        },
      ],
      [
        'a new mirror',
        ({ reverseGeocoding }) => {
          reverseGeocoding.geocoder.mirrorUrl = 'https://old-mirror.example';
        },
      ],
      [
        'reverse geocoding turned back on',
        ({ reverseGeocoding }) => {
          reverseGeocoding.enabled = false;
        },
      ],
    ])('keeps a ready dataset ready after a save of %s', async (_, before) => {
      const { sut, mocks, config, installs } = withInstallQueue();
      const oldConfig = structuredClone(config);
      before(oldConfig);
      await sut.onSelectionSaved({ oldConfig, newConfig: config });
      expect(mocks.job.queue).toHaveBeenCalledExactlyOnceWith({ name: JobName.GeocoderUpdate });
      expect(installs).toEqual([]);
      await expect(sut.getStatus()).resolves.toMatchObject({ installQueued: false });
    });

    it('should reconcile bootstrap and a saved change with a stable install id', async () => {
      const { sut, mocks, installs, standard } = withInstallQueue();
      const disabled = structuredClone(standard);
      disabled.reverseGeocoding.enabled = false;
      await sut.onBootstrap({ newConfig: standard });
      await sut.onSelectionSaved({ oldConfig: disabled, newConfig: standard });
      expect(installs).toHaveLength(2);
      expect(new Set(installs).size).toBe(1);
      expect(mocks.geocoderMirror.target).not.toHaveBeenCalled();
    });
  });

  it('should leave queueing a saved change to the process that saved it', async () => {
    const { sut, config, mocks } = setup();
    const disabled = structuredClone(config);
    disabled.reverseGeocoding.enabled = false;
    await sut.onConfigUpdate({ oldConfig: disabled, newConfig: config });
    expect(mocks.job.queue).not.toHaveBeenCalledWith(expect.objectContaining({ name: JobName.GeocoderInstall }));
  });

  it.each<[string, (config: SystemConfig) => void]>([
    ['an unchanged selection', () => {}],
    [
      'updates turned off',
      ({ reverseGeocoding }) => {
        reverseGeocoding.geocoder.updates = GeocoderUpdates.Off;
      },
    ],
    [
      'reverse geocoding turned off',
      ({ reverseGeocoding }) => {
        reverseGeocoding.enabled = false;
      },
    ],
  ])('queues no install for %s', async (_, change) => {
    const { sut, config, mocks } = setup();
    const newConfig = structuredClone(config);
    change(newConfig);
    await sut.onSelectionSaved({ oldConfig: config, newConfig });
    expect(mocks.job.queue).not.toHaveBeenCalled();
  });

  it('should keep a run that already reconciles the saved selection', async () => {
    const { sut, config, mocks } = setup();
    const previous = structuredClone(config);
    previous.reverseGeocoding.geocoder.customize.region = 'europe';
    mocks.geocoderMirror.download.mockImplementation(async (_base, _manifest, _files, _dest, signal) => {
      await sut.onConfigUpdate({ oldConfig: previous, newConfig: config });
      signal.throwIfAborted();
    });
    expect(await sut.update({})).toBe(JobStatus.Success);
    expect(mocks.geocoder.publish).toHaveBeenCalled();
  });

  it.each(['current', 'ahead'] as const)('should keep serving a %s generation', async (kind) => {
    const { sut, mocks } = setup();
    mocks.geocoder.plan.mockReturnValue({ kind, disk });
    expect(await sut.update({})).toBe(JobStatus.Success);
    expect(mocks.geocoder.publish).not.toHaveBeenCalled();
    expect(mocks.geocoder.close).not.toHaveBeenCalled();
  });

  describe('the bundled selection', () => {
    const europe = { ...wanted, region: 'europe' };
    const live = {
      ...serving,
      name: 'live-europe',
      path: '/datasets/generations/live-europe',
      source: 'live' as const,
      stamp: { ...stamp, preset: GeocoderPreset.Standard, selection: europe },
    };
    const switchBack = (seedDate: string, served = live) => {
      const context = setup();
      const { mocks } = context;
      const seed = { ...serving, stamp: { ...stamp, buildDate: seedDate } };
      mocks.geocoder.current.mockResolvedValue(served.name);
      mocks.geocoder.generations.mockResolvedValue([served.name]);
      mocks.geocoder.readStamp.mockResolvedValue(served.stamp);
      mocks.geocoder.serving.mockReturnValue(served);
      mocks.geocoder.seedStamp.mockResolvedValue(seed.stamp);
      mocks.geocoder.openSeed.mockImplementation(() => {
        mocks.geocoder.serving.mockReturnValue(seed);
        return Promise.resolve();
      });
      return { ...context, seed };
    };

    it('should serve the bundled seed instead of downloading its selection again', async () => {
      const { sut, mocks, seed } = switchBack(latest.latest);
      mocks.geocoder.plan.mockImplementation((request) =>
        request.local === seed.stamp ? { kind: 'current', disk } : fresh,
      );
      expect(await sut.update({})).toBe(JobStatus.Success);
      expect(mocks.geocoder.openSeed).toHaveBeenCalledWith(expect.objectContaining({ root: '/datasets' }));
      expect(mocks.geocoderMirror.download).not.toHaveBeenCalled();
      expect(mocks.systemMetadata.set).toHaveBeenLastCalledWith(
        key,
        expect.objectContaining({ phase: GeocoderPhase.Ready }),
      );
    });

    it('should serve the seed once a check replaces a rejected cached catalog', async () => {
      const { sut, mocks, config, seed } = switchBack(latest.latest);
      const rejected = { build: { date: '2026-11-01' } } as DatasetManifest;
      let cached = { mirror: config.reverseGeocoding.geocoder.mirrorUrl, manifest: rejected };
      mocks.geocoder.cachedManifest.mockImplementation(() => Promise.resolve(cached));
      mocks.geocoder.cacheManifest.mockImplementation((_root, mirror, value) => {
        cached = { mirror, manifest: value };
        return Promise.resolve();
      });
      mocks.geocoder.matchesStamp.mockImplementation((choice, { preset }, catalog) => {
        if (catalog === rejected) {
          throw new Error('missing field `presets`');
        }
        return choice.preset === preset;
      });
      mocks.geocoder.plan.mockImplementation((request) =>
        request.local === seed.stamp ? { kind: 'current', disk } : fresh,
      );
      expect(await sut.update({})).toBe(JobStatus.Success);
      expect(mocks.geocoderMirror.target).toHaveBeenCalledOnce();
      expect(mocks.geocoder.openSeed).toHaveBeenCalled();
      expect(mocks.geocoderMirror.download).not.toHaveBeenCalled();
      expect(mocks.geocoderMirror.downloadPatch).not.toHaveBeenCalled();
      expect(mocks.event.emit).toHaveBeenCalledExactlyOnceWith('GeocoderDatasetSwapped');
    });

    it('should not notify other workers when the fresh catalog keeps the dataset', async () => {
      const { sut, mocks, seed } = switchBack(latest.latest);
      mocks.geocoder.plan.mockImplementation((request) =>
        request.local === seed.stamp ? { kind: 'current', disk } : fresh,
      );
      expect(await sut.update({})).toBe(JobStatus.Success);
      expect(mocks.geocoder.openSeed).toHaveBeenCalledOnce();
      expect(mocks.geocoder.openLive).not.toHaveBeenCalled();
      expect(mocks.event.emit).not.toHaveBeenCalled();
    });

    it('should patch an older seed forward instead of downloading it again', async () => {
      const { sut, mocks, seed } = switchBack('2026-12-01');
      mocks.geocoder.plan.mockImplementation((request) => (request.local === seed.stamp ? patch : fresh));
      expect(await sut.update({})).toBe(JobStatus.Success);
      expect(mocks.geocoder.prepareBase).toHaveBeenCalledWith(seed.path, '/datasets/staging/base');
      expect(mocks.geocoderMirror.download).not.toHaveBeenCalled();
      expect(mocks.geocoder.publish).toHaveBeenCalledOnce();
    });

    it('should keep a patched-forward live generation of the bundled selection', async () => {
      const patched = { ...live, name: 'live-cities', stamp: { ...stamp, buildDate: latest.latest } };
      const { sut, mocks } = switchBack('2026-12-01', patched);
      mocks.geocoder.plan.mockReturnValue({ kind: 'current', disk });
      expect(await sut.update({})).toBe(JobStatus.Success);
      expect(mocks.geocoder.openSeed).not.toHaveBeenCalled();
      expect(mocks.geocoder.plan).toHaveBeenCalledWith(expect.objectContaining({ local: patched.stamp }), undefined);
    });

    it.each([
      ['tell admins', ImmichWorker.Api, true],
      ['leave admins alone', ImmichWorker.Microservices, false],
    ])('should %s when a swap opens another dataset in the %s worker', async (_, worker, notifies) => {
      const { sut, mocks, config } = switchBack(latest.latest);
      mocks.config.getWorker.mockReturnValue(worker);
      const admins = mockAdmins(mocks.user);
      const mirror = config.reverseGeocoding.geocoder.mirrorUrl;
      const rejected = { build: { date: '2026-11-01' } } as DatasetManifest;
      mocks.geocoder.cachedManifest.mockResolvedValue({ mirror, manifest: rejected });
      mocks.geocoder.matchesStamp.mockImplementation((choice, { preset }, catalog) => {
        if (catalog === rejected) {
          throw new Error('missing field `presets`');
        }
        return choice.preset === preset;
      });
      const standard = structuredClone(config);
      standard.reverseGeocoding.geocoder.preset = GeocoderPreset.Standard;
      await sut.onConfigUpdate({ oldConfig: standard, newConfig: config });
      expect(mocks.geocoder.openSeed).not.toHaveBeenCalled();
      expect(mocks.resource.send).not.toHaveBeenCalled();

      mocks.geocoder.cachedManifest.mockResolvedValue({ mirror, manifest });
      await sut.reload();
      expect(mocks.geocoder.openSeed).toHaveBeenCalledOnce();
      const refresh = { userIds: admins, changed: ['/admin/geocoder/status', '/admin/geocoder/presets'] };
      expect(mocks.resource.send.mock.calls).toEqual(notifies ? [[refresh]] : []);
    });

    it('should not notify admins when a reload keeps the serving dataset', async () => {
      const { sut, mocks, config } = setup();
      mocks.config.getWorker.mockReturnValue(ImmichWorker.Api);
      mockAdmins(mocks.user);
      await sut.onBootstrap({ newConfig: config });
      await sut.reload();
      expect(mocks.resource.send).not.toHaveBeenCalled();
    });

    it('should open the bundled seed in every worker once its selection is saved', async () => {
      const { sut, mocks, config } = switchBack(latest.latest);
      mocks.config.getWorker.mockReturnValue(ImmichWorker.Api);
      const standard = structuredClone(config);
      standard.reverseGeocoding.geocoder.preset = GeocoderPreset.Standard;
      await sut.onConfigUpdate({ oldConfig: standard, newConfig: config });
      expect(mocks.geocoder.openSeed).toHaveBeenCalledOnce();
      expect(mocks.geocoder.openLive).not.toHaveBeenCalled();
    });
  });

  it('should open the seed for jobs received before the worker finishes bootstrap', async () => {
    const { sut, mocks } = setup();
    mocks.geocoder.serving.mockReturnValue(null);
    mocks.geocoder.openSeed.mockImplementation(() => {
      mocks.geocoder.serving.mockReturnValue(serving);
      return Promise.resolve(undefined);
    });
    await sut.update({});
    expect(mocks.geocoder.plan).toHaveBeenCalledWith(expect.objectContaining({ local: stamp }), undefined);
  });

  it('should keep the current generation when publishing with local-only locks', async () => {
    const { sut, mocks } = setup();
    mocks.geocoder.current.mockResolvedValue('current');
    mocks.geocoder.generations.mockResolvedValue(['current', 'previous']);
    mocks.geocoder.disk.mockResolvedValue({ network: true, unsafeLocks: true, availableBytes: 1000 });
    mocks.geocoder.removeGeneration.mockResolvedValue(true);
    await sut.update({});
    expect(mocks.geocoder.removeGeneration).toHaveBeenCalledExactlyOnceWith('/datasets', 'previous');
    expect(mocks.geocoder.publish.mock.calls[0].at(-1)).toEqual(['current']);
    expect(await sut.getStatus()).toMatchObject({ unsafeLocks: true });
  });

  it('should check for an update without auditing on a manual request', async () => {
    const { sut, mocks } = setup();
    mocks.database.isBusy.mockReturnValue(true);
    expect(await sut.update({})).toBe(JobStatus.Success);
    expect(mocks.geocoder.plan).toHaveBeenCalledWith(expect.anything(), undefined);
    expect(mocks.database.isBusy).not.toHaveBeenCalled();
  });

  it('should not touch serving data or the mirror while another writer holds the lock', async () => {
    const { sut, mocks } = setup();
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    mocks.geocoder.withWriter.mockImplementation(async (_root, work) => {
      await held;
      return work();
    });
    const job = sut.update({ nightly: true });
    await vi.waitFor(() => expect(mocks.geocoder.withWriter).toHaveBeenCalled());
    expect(mocks.database.withLock).toHaveBeenCalledWith(DatabaseLock.GeocoderDataset, expect.any(Function));
    expect(mocks.geocoder.plan).not.toHaveBeenCalled();
    expect(mocks.geocoderMirror.target).not.toHaveBeenCalled();
    release();
    await job;
    expect(mocks.geocoder.plan).toHaveBeenCalledWith(expect.anything(), serving.path);
  });

  it.each([
    [1024 ** 3 - 1, 1, true],
    [1024 ** 3, 6, false],
    [1024 ** 3, 7, true],
  ])('should schedule an audit of %i bytes after %i calendar days', async (bytes, days, expected) => {
    const { sut, mocks } = setup();
    mocks.geocoder.serving.mockReturnValue({ ...serving, bytes });
    const start = new Date('2026-12-01T00:00:00Z');
    vi.useFakeTimers();
    try {
      vi.setSystemTime(start.getTime() + days * 86_400_000);
      mocks.systemMetadata.get.mockResolvedValue({ lastAudit: '2026-12-01T00:05:00.000Z' });
      mocks.geocoder.plan.mockImplementation(() => {
        vi.setSystemTime(Date.now() + 300_000);
        return fresh;
      });
      const auditStarted = new Date().toISOString();
      await sut.update({ nightly: true });
      expect(mocks.geocoder.plan).toHaveBeenCalledWith(expect.anything(), expected ? serving.path : undefined);
      if (expected) {
        expect(mocks.systemMetadata.set).toHaveBeenLastCalledWith(
          key,
          expect.objectContaining({ lastAudit: auditStarted }),
        );
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('should persist a failed audit and queue a repair', async () => {
    const { sut, mocks } = setup();
    mocks.geocoder.plan.mockReturnValue({ ...fresh, reason: 'integrity' });
    await sut.update({ nightly: true });
    expect(mocks.systemMetadata.set).toHaveBeenCalledWith(
      key,
      expect.objectContaining({
        phase: GeocoderPhase.Error,
        lastAudit: expect.any(String),
        badGeneration: serving.name,
      }),
    );
    expect(mocks.job.queue).toHaveBeenCalledExactlyOnceWith({
      name: JobName.GeocoderInstall,
      data: { repair: serving.name },
    });
    expect(mocks.geocoder.publish).not.toHaveBeenCalled();
    expect(mocks.geocoder.close).toHaveBeenCalledOnce();
    expect(mocks.geocoder.openSeed).not.toHaveBeenCalled();
    expect(mocks.event.emit).toHaveBeenCalledWith('GeocoderDatasetSwapped');
    mocks.systemMetadata.get.mockResolvedValue({ badGeneration: serving.name });
    mocks.geocoder.plan.mockReturnValue(fresh);
    await sut.install({ repair: serving.name });
    expect(mocks.geocoder.plan).toHaveBeenLastCalledWith(expect.objectContaining({ local: null }), undefined);
    expect(mocks.geocoder.publish).toHaveBeenCalledOnce();
  });

  it('should skip a repair superseded by another publication', async () => {
    const { sut, mocks } = setup();
    expect(await sut.install({ repair: 'retired' })).toBe(JobStatus.Skipped);
    expect(mocks.geocoderMirror.target).not.toHaveBeenCalled();
  });

  it('should report the disk shortfall before creating staging data', async () => {
    const { sut, mocks } = setup();
    mocks.geocoder.disk.mockResolvedValue({ availableBytes: disk.total - 7, network: false });
    mocks.geocoder.plan.mockReturnValue({ ...fresh, disk: { ...disk, shortfall: 7 } });
    await expect(sut.update({})).rejects.toThrow('7 more bytes');
    expect(mocks.geocoder.prepareBase).not.toHaveBeenCalled();
    expect(mocks.geocoderMirror.download).not.toHaveBeenCalled();
    expect(mocks.systemMetadata.set).toHaveBeenLastCalledWith(
      key,
      expect.objectContaining({ shortfall: 7, phase: GeocoderPhase.Error }),
    );
  });

  it('should report a disk shortfall by its figures, not as an error', async () => {
    const { sut, mocks } = setup();
    let state: SystemMetadata[typeof key] | null = null;
    mocks.systemMetadata.get.mockImplementation((name) => Promise.resolve(name === key ? state : null));
    mocks.systemMetadata.set.mockImplementation((_key, value) => {
      state = value as typeof state;
      return Promise.resolve();
    });
    mocks.geocoder.disk.mockResolvedValue({ availableBytes: disk.total - 7, network: false });
    mocks.geocoder.plan.mockReturnValue({ ...fresh, disk: { ...disk, shortfall: 7 } });
    await expect(sut.update({})).rejects.toThrow('7 more bytes');
    const status = await sut.getStatus();
    expect(status).toMatchObject({ phase: GeocoderPhase.Error, requiredBytes: disk.total, shortfall: 7 });
    expect(status.error).toBeUndefined();
  });

  it.each([fresh, patch])('should verify and publish a $kind generation, retaining worker references', async (plan) => {
    const { sut, mocks } = setup();
    mocks.geocoder.plan.mockReturnValue(plan);
    expect(await sut.update({})).toBe(JobStatus.Success);
    expect(mocks.geocoder.verify).toHaveBeenCalledOnce();
    expect(mocks.geocoder.buildSearch).toHaveBeenCalledOnce();
    expect(mocks.geocoder.publish).toHaveBeenCalledExactlyOnceWith(
      '/datasets',
      '/datasets/staging/generation',
      expect.objectContaining({ buildDate: latest.latest, selection: wanted }),
      manifest,
      plan.kind === 'fresh',
      ['lagging-worker'],
    );
    expect(mocks.event.emit).toHaveBeenCalledWith('GeocoderDatasetSwapped');
    expect(mocks.job.queue).toHaveBeenCalledWith({ name: JobName.GeocoderCleanup });
    expect(mocks.geocoder.apply).toHaveBeenCalledTimes(plan.kind === 'patch' ? 1 : 0);
  });

  it('should fetch only the evidence requested by successive native decisions', async () => {
    const { sut, mocks, config } = setup();
    const previous = stamp.buildDate;
    const target = { ...manifest, build: { ...manifest.build, previous } };
    mocks.geocoder.serving.mockReturnValue({ ...serving, stamp: { ...stamp, buildDate: '2026-12-01' } });
    mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: target });
    mocks.geocoder.planUpdate
      .mockReturnValueOnce({ ...fresh, reason: 'checksum' })
      .mockReturnValueOnce({ ...fresh, reason: 'patch' })
      .mockReturnValueOnce({ ...fresh, reason: 'chain' });
    mocks.geocoderMirror.readText.mockResolvedValueOnce('checksums').mockResolvedValueOnce(JSON.stringify(manifest));
    mocks.geocoderMirror.size.mockResolvedValue(17);
    mocks.geocoder.resolve.mockReturnValue({
      files: { x: { source: 'test/data/x', size: 12, sha256: '' } },
      objects: [],
    });
    mocks.geocoder.plan.mockReturnValue({ kind: 'current', disk });
    await sut.update({ nightly: true });
    const mirror = config.reverseGeocoding.geocoder.mirrorUrl;
    expect(mocks.geocoderMirror.readText.mock.calls.map(([url, path]) => [url, path])).toEqual([
      [mirror, `builds/${latest.latest}/checksums.sha256`],
      [mirror, `builds/${previous}/configurations.json`],
    ]);
    expect(mocks.geocoderMirror.size).toHaveBeenCalledExactlyOnceWith(
      mirror,
      `builds/${latest.latest}/test/data/patch.gcpatch`,
      expect.any(AbortSignal),
    );
    expect(mocks.geocoder.plan).toHaveBeenCalledWith(
      expect.objectContaining({
        builds: {
          [latest.latest]: { manifest: target, checksums: 'checksums', patchSizes: { 'test/data/patch.gcpatch': 17 } },
          [previous]: { manifest },
        },
      }),
      serving.path,
    );
  });

  it.each([false, true])('should report compressed download progress with customization %s', async (custom) => {
    const { sut, mocks, config } = setup();
    if (custom) {
      config.reverseGeocoding.geocoder.customize.region = 'europe';
    }
    vi.useFakeTimers();
    mocks.geocoderMirror.download.mockImplementation(async (_base, _manifest, _files, _dir, _signal, progress) => {
      progress(21);
      await vi.advanceTimersByTimeAsync(3000);
      const download = {
        preset: GeocoderPreset.Cities,
        custom,
        percent: 50,
        downloadedBytes: 21,
        totalBytes: 42,
        remainingSeconds: 3,
      };
      expect(mocks.systemMetadata.set).toHaveBeenCalledWith(
        SystemMetadataKey.GeocoderState,
        expect.objectContaining({ download }),
      );
      mocks.systemMetadata.get.mockResolvedValueOnce({
        phase: GeocoderPhase.Downloading,
        heartbeatAt: Date.now(),
        download,
      });
      const status = await sut.getStatus();
      expect(status.download).toEqual(download);
    });
    await sut.update({});
    vi.useRealTimers();
    const finished = await sut.getStatus();
    expect(finished.download).toBeUndefined();
  });

  it('should publish byte progress and retire it before assembly', async () => {
    const { sut, mocks } = setup();
    mocks.geocoder.plan.mockReturnValue({ ...fresh, bytes: 10_000 });
    vi.useFakeTimers();
    const samples = () =>
      mocks.systemMetadata.set.mock.calls.map(([, state]) => state).filter((state) => 'phase' in state);
    try {
      mocks.geocoderMirror.download.mockImplementation(async (_base, _manifest, _files, _dir, _signal, report) => {
        report(13);
        await vi.advanceTimersByTimeAsync(5000);
        expect(samples().at(-1)).toMatchObject({
          phase: GeocoderPhase.Downloading,
          heartbeatAt: expect.any(Number),
          download: { downloadedBytes: 13, percent: 0, remainingSeconds: expect.any(Number) },
        });
        const first = samples().at(-1);
        await vi.advanceTimersByTimeAsync(5000);
        expect(samples().at(-1)).not.toEqual(first);
      });
      mocks.geocoder.assemble.mockImplementation(() => {
        expect(samples().at(-1)).toMatchObject({ phase: GeocoderPhase.Verifying, download: undefined });
        return Promise.resolve();
      });
      await sut.update({});
    } finally {
      vi.useRealTimers();
    }
  });

  it('should expire a transfer after the worker stops writing heartbeats', async () => {
    const { sut, mocks } = setup();
    mocks.systemMetadata.get.mockResolvedValueOnce({
      phase: GeocoderPhase.Downloading,
      heartbeatAt: Date.now() - 60_000,
      download: { preset: GeocoderPreset.Cities, custom: false, percent: 17 },
    });
    const status = await sut.getStatus();
    expect(status.download).toBeUndefined();
    expect(status.phase).not.toBe(GeocoderPhase.Downloading);
  });

  it('should cancel only the active transfer for the requested check', async () => {
    const { sut, mocks } = setup();
    mocks.geocoderMirror.download.mockImplementation(async (_base, _manifest, _files, _dir, signal) => {
      const state = mocks.systemMetadata.set.mock.calls
        .map(([, state]) => state)
        .findLast((state) => 'lastCheck' in state && state.phase === GeocoderPhase.Downloading);
      assert.ok(state && 'lastCheck' in state && state.lastCheck);
      sut.onDownloadCancel('2020-01-01T00:00:00.000Z');
      expect(signal.aborted).toBe(false);
      await sut.cancelDownload({ lastCheck: state.lastCheck });
      expect(signal.aborted).toBe(true);
      signal.throwIfAborted();
    });
    expect(await sut.update({})).toBe(JobStatus.Skipped);
    expect(mocks.websocket.serverSend).toHaveBeenCalledWith('GeocoderDownloadCancel', expect.any(String));
    expect(mocks.geocoder.publish).not.toHaveBeenCalled();
  });

  it('should apply each hop in date order and verify it before discarding its base', async () => {
    const { sut, mocks } = setup();
    const first = '2026-12-02';
    const earlier = { ...manifest, build: { ...manifest.build, date: first } };
    mocks.geocoderMirror.target.mockResolvedValue({
      latest,
      manifest: { ...manifest, build: { ...manifest.build, previous: first } },
    });
    mocks.geocoder.serving.mockReturnValue({ ...serving, stamp: { ...stamp, buildDate: '2026-12-01' } });
    mocks.geocoder.planUpdate.mockReturnValueOnce({ ...fresh, reason: 'chain' });
    mocks.geocoderMirror.readText.mockResolvedValue(JSON.stringify(earlier));
    mocks.geocoder.plan.mockReturnValue({
      ...patch,
      dates: [first, latest.latest],
      patches: [{ ...patch.patches[0], date: first }, ...patch.patches],
    });
    await sut.update({});
    expect(mocks.geocoder.apply.mock.calls.map(([base]) => base)).toEqual([
      '/datasets/staging/base/test/admin',
      '/datasets/staging/2026-12-02/test/admin',
    ]);
    expect(mocks.geocoder.resolve.mock.calls.map(([build]) => build.build.date)).toEqual([first, latest.latest]);
    expect(mocks.geocoder.verify.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.geocoder.remove.mock.invocationCallOrder[0],
    );
    expect(mocks.geocoder.buildSearch).toHaveBeenCalledOnce();
  });

  it.each([
    'cacheManifest',
    'resetStaging',
    'disk',
    'canLink',
    'readText',
    'remove',
    'target',
    'size',
    'download',
    'downloadPatch',
    'prepareBase',
    'apply',
    'assemble',
    'verify',
    'buildSearch',
    'leasedGenerations',
    'publish',
    'plan',
  ] as const)('should record a failed %s and keep the previous generation', async (step) => {
    const { sut, mocks } = setup();
    mocks.geocoder.plan.mockReturnValue(step === 'download' ? fresh : patch);
    if (step === 'readText' || step === 'size') {
      mocks.geocoder.planUpdate.mockReturnValue({ ...fresh, reason: step === 'size' ? 'patch' : 'checksum' });
      mocks.geocoder.resolve.mockReturnValue({
        files: { x: { source: 'dir/x', size: 1, sha256: 'abc' } },
        objects: [],
      });
    }
    if (
      step === 'target' ||
      step === 'readText' ||
      step === 'size' ||
      step === 'downloadPatch' ||
      step === 'download'
    ) {
      mocks.geocoderMirror[step].mockRejectedValue(new Error(step));
    } else {
      mocks.geocoder[step].mockRejectedValue(new Error(step));
    }
    await expect(sut.update({ nightly: true })).rejects.toThrow(step);
    expect(mocks.systemMetadata.set).toHaveBeenLastCalledWith(
      key,
      expect.objectContaining({ error: `Error: ${step}`, phase: GeocoderPhase.Error }),
    );
    expect(mocks.event.emit).not.toHaveBeenCalled();
  });

  it('should abort an active transfer when reverse geocoding is turned off', async () => {
    const { sut, mocks, config } = setup();
    const disabled = structuredClone(config);
    disabled.reverseGeocoding.enabled = false;
    mocks.geocoderMirror.download.mockImplementation(async (_base, _manifest, _files, _dest, signal) => {
      await sut.onConfigUpdate({ oldConfig: config, newConfig: disabled });
      signal.throwIfAborted();
    });
    expect(await sut.update({})).toBe(JobStatus.Skipped);
    expect(mocks.geocoder.publish).not.toHaveBeenCalled();
    expect(mocks.geocoder.resetStaging).toHaveBeenCalledTimes(2);
    expect(mocks.systemMetadata.set).toHaveBeenLastCalledWith(
      key,
      expect.objectContaining({ phase: GeocoderPhase.Ready, error: undefined }),
    );
  });

  it('should keep the integrity error visible when a repair is interrupted', async () => {
    const { sut, config, mocks } = setup();
    mocks.systemMetadata.get.mockResolvedValue({
      badGeneration: 'damaged',
      phase: GeocoderPhase.Error,
      error: 'integrity',
    });
    mocks.geocoder.current.mockResolvedValue('damaged');
    const disabled = structuredClone(config);
    disabled.reverseGeocoding.enabled = false;
    mocks.geocoderMirror.download.mockImplementation(async (_base, _manifest, _files, _dest, signal) => {
      await sut.onConfigUpdate({ oldConfig: config, newConfig: disabled });
      signal.throwIfAborted();
    });
    expect(await sut.install({ repair: 'damaged' })).toBe(JobStatus.Skipped);
    expect(mocks.systemMetadata.set).toHaveBeenLastCalledWith(
      key,
      expect.objectContaining({
        phase: GeocoderPhase.Error,
        badGeneration: 'damaged',
        error: 'integrity',
      }),
    );
  });

  it('should recheck persisted config before replacing the pointer', async () => {
    const { sut, mocks, config } = setup();
    const changed = structuredClone(config);
    changed.reverseGeocoding.geocoder.preset = GeocoderPreset.Streets;
    mocks.geocoder.buildSearch.mockImplementation(() => {
      vi.mocked(sut.getConfig).mockResolvedValue(changed);
      return Promise.resolve();
    });
    expect(await sut.update({})).toBe(JobStatus.Skipped);
    expect(mocks.geocoder.publish).not.toHaveBeenCalled();
  });

  it.each([true, false])('should schedule another delayed cleanup when pending is %s', async (pending) => {
    const { sut, mocks } = setup();
    mocks.geocoder.generations.mockResolvedValue(pending ? ['orphan'] : []);
    await sut.cleanup();
    expect(mocks.job.queue).toHaveBeenCalledTimes(pending ? 1 : 0);
  });

  describe('seed place search', () => {
    it('should queue the seed index build before the dataset check on first start', async () => {
      const { sut, config, mocks } = seedSetup();
      await sut.onBootstrap({ newConfig: config });
      expect(mocks.job.queue.mock.calls.map(([{ name }]) => name)).toEqual([
        JobName.GeocoderSeedSearch,
        JobName.GeocoderCleanup,
        JobName.GeocoderUpdate,
      ]);
    });

    it('should queue the seed index build with updates off', async () => {
      const { sut, config, mocks } = seedSetup();
      config.reverseGeocoding.geocoder.updates = GeocoderUpdates.Off;
      await sut.onBootstrap({ newConfig: config });
      expect(mocks.job.queue.mock.calls.map(([{ name }]) => name)).toEqual([
        JobName.GeocoderSeedSearch,
        JobName.GeocoderCleanup,
      ]);
    });

    it.each([
      [
        'the API worker',
        (mocks: ReturnType<typeof setup>['mocks']) => mocks.config.getWorker.mockReturnValue(ImmichWorker.Api),
      ],
      [
        'a seed that searches',
        (mocks: ReturnType<typeof setup>['mocks']) => mocks.geocoder.hasPlaceSearch.mockReturnValue(true),
      ],
      [
        'a live generation',
        (mocks: ReturnType<typeof setup>['mocks']) => mocks.geocoder.serving.mockReturnValue(seedLive),
      ],
    ])('should queue no seed index build on %s', async (_, arrange) => {
      const { sut, config, mocks } = seedSetup();
      arrange(mocks);
      await sut.onBootstrap({ newConfig: config });
      expect(mocks.job.queue).not.toHaveBeenCalledWith({ name: JobName.GeocoderSeedSearch });
    });

    it('should retry a failed seed index build at start-up only', async () => {
      const { sut, config, mocks } = seedSetup();
      mocks.systemMetadata.get.mockResolvedValue({
        seedSearch: { name: serving.name, state: GeocoderPlaceSearch.Error, error: 'disk full' },
      });
      await sut.onBootstrap({ newConfig: config });
      expect(mocks.job.queue).toHaveBeenCalledWith({ name: JobName.GeocoderSeedSearch });
      mocks.job.queue.mockClear();
      await sut.reload();
      expect(mocks.job.queue).not.toHaveBeenCalled();
      mocks.systemMetadata.get.mockResolvedValue({
        seedSearch: { name: 'bundled-2026-11-01', state: GeocoderPlaceSearch.Error, error: 'disk full' },
      });
      await sut.reload();
      expect(mocks.job.queue).toHaveBeenCalledExactlyOnceWith({ name: JobName.GeocoderSeedSearch });
    });

    it('should build the seed index under the dataset lock and tell every worker', async () => {
      const { sut, config, mocks } = seedSetup();
      await sut.onBootstrap({ newConfig: config });
      mocks.geocoder.buildSeedSearch.mockImplementation(() => {
        expect(savedSeedSearch(mocks)).toEqual([{ name: serving.name, state: GeocoderPlaceSearch.Building }]);
        return Promise.resolve(true);
      });
      expect(await sut.buildSeedSearch()).toBe(JobStatus.Success);
      expect(mocks.database.withLock).toHaveBeenCalledWith(DatabaseLock.GeocoderDataset, expect.any(Function));
      expect(mocks.geocoder.disk).toHaveBeenCalledWith('/datasets');
      expect(savedSeedSearch(mocks)).toEqual([
        { name: serving.name, state: GeocoderPlaceSearch.Building },
        { name: serving.name, state: GeocoderPlaceSearch.Ready },
      ]);
      expect(mocks.event.emit).toHaveBeenCalledExactlyOnceWith('GeocoderSearchReady');
    });

    it('should record the shortfall instead of building without the free space', async () => {
      const { sut, config, mocks } = seedSetup();
      await sut.onBootstrap({ newConfig: config });
      const { searchBytes, searchScratch } = { searchBytes: 391, searchScratch: 610 };
      mocks.geocoder.searchBudget.mockReturnValue({ searchBytes, searchScratch });
      mocks.geocoder.cachedManifest.mockResolvedValue({
        mirror: config.reverseGeocoding.geocoder.mirrorUrl,
        manifest: { ...manifest, build: { ...manifest.build, date: stamp.buildDate } },
      });
      mocks.geocoder.disk.mockResolvedValue({ availableBytes: searchBytes, network: false });
      expect(await sut.buildSeedSearch()).toBe(JobStatus.Failed);
      expect(mocks.geocoder.buildSeedSearch).not.toHaveBeenCalled();
      expect(savedSeedSearch(mocks)).toEqual([
        {
          name: serving.name,
          state: GeocoderPlaceSearch.Error,
          error: `Building the place search index needs ${searchScratch} more bytes`,
          shortfall: searchScratch,
        },
      ]);
      expect(mocks.event.emit).not.toHaveBeenCalled();
    });

    it('should size an older seed from its own build catalog on the mirror', async () => {
      const { sut, config, mocks } = seedSetup();
      await sut.onBootstrap({ newConfig: config });
      const { searchBytes, searchScratch } = { searchBytes: 391, searchScratch: 610 };
      const seedCatalog = { ...manifest, build: { ...manifest.build, date: stamp.buildDate } };
      mocks.geocoder.cachedManifest.mockResolvedValue({ mirror: config.reverseGeocoding.geocoder.mirrorUrl, manifest });
      mocks.geocoderMirror.readText.mockResolvedValue(JSON.stringify(seedCatalog));
      mocks.geocoder.searchBudget.mockReturnValue({ searchBytes, searchScratch });
      mocks.geocoder.disk.mockResolvedValue({ availableBytes: searchBytes, network: false });
      expect(await sut.buildSeedSearch()).toBe(JobStatus.Failed);
      expect(mocks.geocoderMirror.readText).toHaveBeenCalledWith(
        config.reverseGeocoding.geocoder.mirrorUrl,
        `builds/${stamp.buildDate}/configurations.json`,
        expect.any(AbortSignal),
      );
      expect(mocks.geocoder.searchBudget).toHaveBeenCalledExactlyOnceWith(seedCatalog, stamp.selection);
      expect(savedSeedSearch(mocks)).toEqual([
        expect.objectContaining({ state: GeocoderPlaceSearch.Error, shortfall: searchScratch }),
      ]);
      expect(mocks.geocoder.buildSeedSearch).not.toHaveBeenCalled();
    });

    it('should build without a free space check when the mirror cannot be reached', async () => {
      const { sut, config, mocks } = seedSetup();
      await sut.onBootstrap({ newConfig: config });
      mocks.geocoder.cachedManifest.mockResolvedValue({ mirror: config.reverseGeocoding.geocoder.mirrorUrl, manifest });
      mocks.geocoderMirror.readText.mockRejectedValue(new Error('fetch failed'));
      mocks.geocoder.disk.mockResolvedValue({ availableBytes: 0, network: false });
      expect(await sut.buildSeedSearch()).toBe(JobStatus.Success);
      expect(mocks.geocoder.searchBudget).not.toHaveBeenCalled();
      expect(mocks.geocoder.buildSeedSearch).toHaveBeenCalledOnce();
    });

    it('should ask no mirror for the seed sizes while updates are off', async () => {
      const { sut, config, mocks } = seedSetup();
      config.reverseGeocoding.geocoder.updates = GeocoderUpdates.Off;
      await sut.onBootstrap({ newConfig: config });
      mocks.geocoder.cachedManifest.mockResolvedValue({ mirror: config.reverseGeocoding.geocoder.mirrorUrl, manifest });
      mocks.geocoder.disk.mockResolvedValue({ availableBytes: 0, network: false });
      expect(await sut.buildSeedSearch()).toBe(JobStatus.Success);
      expect(mocks.geocoderMirror.readText).not.toHaveBeenCalled();
      expect(mocks.geocoder.buildSeedSearch).toHaveBeenCalledOnce();
    });

    it('should record a failed seed index build', async () => {
      const { sut, config, mocks } = seedSetup();
      await sut.onBootstrap({ newConfig: config });
      mocks.geocoder.buildSeedSearch.mockRejectedValue(new Error('sort failed'));
      await expect(sut.buildSeedSearch()).rejects.toThrow('sort failed');
      expect(savedSeedSearch(mocks).at(-1)).toEqual({
        name: serving.name,
        state: GeocoderPlaceSearch.Error,
        error: 'sort failed',
      });
    });

    it.each([
      [
        'a live generation serves',
        (mocks: ReturnType<typeof setup>['mocks']) => mocks.geocoder.serving.mockReturnValue(seedLive),
      ],
      [
        'the seed already searches',
        (mocks: ReturnType<typeof setup>['mocks']) => mocks.geocoder.hasPlaceSearch.mockReturnValue(true),
      ],
    ])('should skip the seed index build when %s', async (_, arrange) => {
      const { sut, config, mocks } = seedSetup();
      await sut.onBootstrap({ newConfig: config });
      arrange(mocks);
      expect(await sut.buildSeedSearch()).toBe(JobStatus.Skipped);
      expect(mocks.geocoder.buildSeedSearch).not.toHaveBeenCalled();
    });

    it('should reopen the seed index when another worker built it', async () => {
      const { sut, config, mocks } = seedSetup();
      mocks.config.getWorker.mockReturnValue(ImmichWorker.Api);
      await sut.onBootstrap({ newConfig: config });
      await sut.reopenSeedSearch();
      expect(mocks.geocoder.reopenSeedSearch).toHaveBeenCalledOnce();
    });

    it('should report the seed index state in the status', async () => {
      const { sut, mocks } = seedSetup();
      expect(await sut.getStatus()).toMatchObject({ placeSearch: GeocoderPlaceSearch.Unavailable });
      mocks.systemMetadata.get.mockResolvedValue({
        seedSearch: { name: serving.name, state: GeocoderPlaceSearch.Building },
      });
      expect(await sut.getStatus()).toMatchObject({ placeSearch: GeocoderPlaceSearch.Building });
      mocks.systemMetadata.get.mockResolvedValue({
        seedSearch: { name: serving.name, state: GeocoderPlaceSearch.Error, error: 'sort failed' },
      });
      const failed = await sut.getStatus();
      expect(failed).toMatchObject({ placeSearch: GeocoderPlaceSearch.Error, placeSearchError: 'sort failed' });
      expect(failed.error).toBeUndefined();
      mocks.systemMetadata.get.mockResolvedValue({
        seedSearch: { name: 'bundled-2026-11-01', state: GeocoderPlaceSearch.Building },
      });
      expect(await sut.getStatus()).toMatchObject({ placeSearch: GeocoderPlaceSearch.Unavailable });
      mocks.geocoder.hasPlaceSearch.mockReturnValue(true);
      const ready = await sut.getStatus();
      expect(ready.placeSearch).toBe(GeocoderPlaceSearch.Ready);
      expect(ready.error).toBeUndefined();
    });

    describe('clean-up', () => {
      it('should remove the seed index once live has served past the delay', async () => {
        const { sut, mocks } = sweepSetup(GEOCODER_CLEANUP_DELAY + 1000);
        await sut.cleanup();
        expect(mocks.geocoder.indexBytes).toHaveBeenCalledWith('/datasets/seed-search');
        expect(mocks.geocoder.remove).toHaveBeenCalledWith('/datasets/seed-search');
        expect(mocks.job.queue).not.toHaveBeenCalled();
      });

      it('should keep the seed index until the live generation has served past the delay', async () => {
        const { sut, mocks } = sweepSetup(1000);
        await sut.cleanup();
        expect(mocks.geocoder.remove).not.toHaveBeenCalledWith('/datasets/seed-search');
        expect(mocks.job.queue).toHaveBeenCalledExactlyOnceWith({ name: JobName.GeocoderCleanup });
      });

      it('should keep the seed index on a network filesystem', async () => {
        const { sut, mocks } = sweepSetup(GEOCODER_CLEANUP_DELAY + 1000, true);
        await sut.cleanup();
        expect(mocks.geocoder.remove).not.toHaveBeenCalledWith('/datasets/seed-search');
      });

      it('should tell admins to refresh the space figures once it removes the seed index', async () => {
        const { sut, mocks } = sweepSetup(GEOCODER_CLEANUP_DELAY + 1000);
        const admins = mockAdmins(mocks.user);
        await sut.cleanup();
        expect(mocks.resource.send).toHaveBeenCalledExactlyOnceWith({
          userIds: admins,
          changed: ['/admin/geocoder/presets'],
        });
      });

      it('should refresh the space figures after removing a retired generation', async () => {
        const { sut, mocks } = removesRetired();
        const admins = mockAdmins(mocks.user);
        await sut.cleanup();
        expect(mocks.geocoder.removeGeneration).toHaveBeenCalledExactlyOnceWith('/datasets', 'previous');
        expect(mocks.resource.send).toHaveBeenCalledExactlyOnceWith({
          userIds: admins,
          changed: ['/admin/geocoder/presets'],
        });
      });

      it('should retry an install that failed for space after a removal', async () => {
        const { sut, mocks, config } = removesRetired();
        config.reverseGeocoding.geocoder.preset = GeocoderPreset.Max;
        const admins = mockAdmins(mocks.user);
        mocks.systemMetadata.get.mockResolvedValue(failedForSpace);
        await sut.cleanup();
        expect(mocks.job.queue).toHaveBeenCalledExactlyOnceWith({
          name: JobName.GeocoderInstall,
          data: { selectionKey: expect.any(String) },
        });
        expect(mocks.resource.send).toHaveBeenCalledExactlyOnceWith({
          userIds: admins,
          changed: ['/admin/geocoder/presets', '/admin/geocoder/status'],
        });
      });

      it.each([
        ['the last update did not fail for space', GeocoderUpdates.Mirror, { phase: GeocoderPhase.Ready }],
        ['nightly updates are off', GeocoderUpdates.Off, failedForSpace],
      ])('should free space without retrying an update when %s', async (_, updates, state) => {
        const { sut, mocks, config } = removesRetired();
        config.reverseGeocoding.geocoder.updates = updates;
        mocks.systemMetadata.get.mockResolvedValue(state);
        await sut.cleanup();
        expect(mocks.geocoder.removeGeneration).toHaveBeenCalledOnce();
        expect(mocks.job.queue).not.toHaveBeenCalled();
      });

      it.each([
        ['the seed index serves too briefly', () => sweepSetup(1000)],
        [
          'a retired generation is still recent',
          () => {
            const context = setup();
            context.mocks.geocoder.current.mockResolvedValue('current');
            context.mocks.geocoder.generations.mockResolvedValue(['current', 'previous']);
            context.mocks.geocoder.retiredAt.mockResolvedValue(Date.now());
            return context;
          },
        ],
      ])('should leave the space figures alone when nothing is removed because %s', async (_, arrange) => {
        const { sut, mocks } = arrange();
        mockAdmins(mocks.user);
        await sut.cleanup();
        expect(mocks.geocoder.removeGeneration).not.toHaveBeenCalled();
        expect(mocks.resource.send).not.toHaveBeenCalled();
      });

      it('should keep the seed index while the bundled dataset serves', async () => {
        const { sut, mocks } = sweepSetup(GEOCODER_CLEANUP_DELAY + 1000);
        mocks.geocoder.serving.mockReturnValue(serving);
        await sut.cleanup();
        expect(mocks.geocoder.remove).not.toHaveBeenCalledWith('/datasets/seed-search');
      });
    });
  });

  describe('geocoder presets', () => {
    const seedStamp = { ...stamp, buildDate: '2026-11-30' };
    const catalog = {
      build: { date: latest.latest, version: 32, patch_version: 32 },
      presets: Object.values(GeocoderPreset).map((id) => ({ id, audience: 'immich', selections: wanted })),
      axes: {
        region: { values: { europe: { label: 'Europe', order: 2 }, planet: { label: 'Planet', order: 1 } } },
        mode: { values: { admin: { label: 'Admin only', order: 1 } } },
        quality: { values: { simplified: { order: 1, precision_m: 37.5 } } },
        poi_tier: { values: { none: { label: 'None', order: 1 }, everything: { label: 'Everything', order: 2 } } },
        water: { values: { none: { label: 'None' } } },
        names: { values: { en: { label: 'English' } } },
      },
      components: {},
      files: {},
    } as unknown as DatasetManifest;

    const presetSetup = () => {
      const context = setup();
      context.mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: catalog });
      context.config.reverseGeocoding.geocoder.updates = GeocoderUpdates.Off;
      context.mocks.geocoderMirror.patchHop.mockResolvedValue(null);
      context.mocks.geocoder.seedInfo.mockResolvedValue({ stamp: seedStamp, bytes: 261 });
      context.mocks.geocoder.cachedManifest.mockResolvedValue(null);
      return context;
    };

    it('should offer the bundled preset with its size and date without a catalog', async () => {
      const { presetService, mocks } = presetSetup();
      const result = await presetService.getPresets({});
      expect(result).toMatchObject({ catalogDate: null, seedDate: '2026-11-30' });
      expect(result.axes.region).toEqual([]);
      expect(result.constraints).toEqual([]);
      expect(result.presets.map(({ preset }) => preset)).toEqual(Object.values(GeocoderPreset));
      expect(result.presets[0]).toEqual({
        preset: GeocoderPreset.Cities,
        available: true,
        bundled: true,
        selection: {
          region: 'planet',
          mode: 'admin-minimal',
          quality: 'simplified',
          poiTier: 'none',
          water: 'none',
          names: 'en',
        },
        downloadBytes: null,
        nightlyBytes: null,
        updateSeconds: null,
        diskBytes: 261,
        updateBytes: null,
        updateBytesPending: false,
        custom: false,
      });
      expect(result.presets[1]).toMatchObject({ preset: GeocoderPreset.Standard, available: false, bundled: false });
      expect(mocks.geocoder.matchesStamp).toHaveBeenCalledWith(
        expect.objectContaining({ preset: GeocoderPreset.Cities }),
        seedStamp,
        null,
      );
      expect(mocks.geocoder.planUpdate).not.toHaveBeenCalled();
      expect(mocks.geocoder.seedInfo).toHaveBeenCalledExactlyOnceWith('/build/geocoder/cities', '/datasets', null);
      expect(mocks.geocoder.seedStamp).not.toHaveBeenCalled();
    });

    it('should use the seed when the mirror omits Cities and respect local overrides', async () => {
      const { presetService, mocks } = presetSetup();
      mocks.geocoderMirror.target.mockResolvedValue({
        latest,
        manifest: { ...catalog, presets: catalog.presets.filter(({ id }) => id !== 'cities') },
      });
      mocks.geocoder.matchesStamp.mockImplementation(
        (config, stamp, manifest) => !manifest && config.preset === stamp.preset && !config.customize.region,
      );
      const options = { updates: GeocoderUpdates.Mirror };
      const normal = await presetService.getPresets(options);
      expect(normal.presets[0]).toMatchObject({
        available: true,
        bundled: true,
        diskBytes: 261,
      });
      const europe = await presetService.getPresets({ ...options, region: 'europe' });
      expect(europe.presets[0].bundled).toBe(false);
    });

    it('should share nightly metadata by mirror and build and skip it for Custom', async () => {
      const { presetService, mocks, config } = presetSetup();
      mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: catalog });
      const opts = { updates: GeocoderUpdates.Mirror };
      await presetService.getPresets({ ...opts, region: 'europe' });
      expect(mocks.geocoderMirror.patchHop).not.toHaveBeenCalled();
      await Promise.all([presetService.getPresets(opts), presetService.getPresets(opts)]);
      await presetService.getPresets(opts);
      expect(mocks.geocoderMirror.patchHop).toHaveBeenCalledTimes(1);
      config.reverseGeocoding.geocoder.mirrorUrl = 'https://other.test/';
      await presetService.getPresets(opts);
      expect(mocks.geocoderMirror.patchHop).toHaveBeenCalledTimes(2);
      const date = '2026-12-04';
      mocks.geocoderMirror.target.mockResolvedValue({
        latest: { ...latest, latest: date },
        manifest: { ...catalog, build: { ...catalog.build, date } },
      });
      await presetService.getPresets(opts);
      expect(mocks.geocoderMirror.patchHop).toHaveBeenCalledTimes(3);
    });

    it('should skip nightly metadata for selection-only reads without overrides', async () => {
      const { presetService, mocks } = presetSetup();
      await presetService.getPresets({ updates: GeocoderUpdates.Mirror, includeNightly: false });
      expect(mocks.geocoderMirror.patchHop).not.toHaveBeenCalled();
    });

    it('should read the legacy count independently of the mirror', async () => {
      const { presetService, mocks } = presetSetup();
      mocks.assetJob.countLegacyGeocodedPhotos.mockResolvedValue({ count: 7 });
      await expect(presetService.getLegacyCount()).resolves.toEqual({ count: 7 });
      expect(mocks.geocoderMirror.target).not.toHaveBeenCalled();
    });

    it.each(['missing', 'failed', 'stalled'])(
      'should retain completed figures and retry only a %s nightly size',
      async (failure) => {
        const { presetService, mocks } = presetSetup();
        mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: catalog });
        mocks.geocoder.resolveSelection.mockImplementation((_, config) => ({ ...wanted, region: config.preset }));
        mocks.geocoder.resolve.mockImplementation((_, selection) => ({
          objects: [],
          files: { data: { source: selection.region + '/data', sha256: 'hash', size: 1 } },
        }));
        let published = false;
        const size = vi.fn(async (path: string) => {
          if (!published && path.startsWith('max/')) {
            if (failure === 'failed') {
              throw new Error('503');
            }
            if (failure === 'stalled') {
              return new Promise<number>(() => {});
            }
            return;
          }
          return 17;
        });
        mocks.geocoderMirror.patchHop.mockResolvedValue({ previousManifest: catalog, checksums: 'sum', size });
        mocks.geocoder.planUpdate.mockImplementation(({ local }) => (local ? patch : fresh));
        const options = { updates: GeocoderUpdates.Mirror };
        const figures = async () => {
          const { presets } = await presetService.getPresets(options);
          return presets.map((card) => card.nightlyBytes);
        };
        expect(await figures()).toEqual([patch.bytes, patch.bytes, patch.bytes, null]);
        published = true;
        vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
        expect(await figures()).toEqual([patch.bytes, patch.bytes, patch.bytes, patch.bytes]);
        expect(size.mock.calls.map(([path]) => path).filter((path) => path.startsWith('cities/'))).toHaveLength(1);
      },
    );

    it('should retry a missing nightly size at once on an explicit check', async () => {
      const { presetService, mocks } = presetSetup();
      mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: catalog });
      mocks.geocoder.resolveSelection.mockImplementation((_, config) => ({ ...wanted, region: config.preset }));
      mocks.geocoder.resolve.mockImplementation((_, selection) => ({
        objects: [],
        files: { data: { source: selection.region + '/data', sha256: 'hash', size: 1 } },
      }));
      let published = false;
      const size = vi.fn((path: string) => Promise.resolve(published || !path.startsWith('max/') ? 17 : undefined));
      mocks.geocoderMirror.patchHop.mockResolvedValue({ previousManifest: catalog, checksums: 'sum', size });
      mocks.geocoder.planUpdate.mockImplementation(({ local }) => (local ? patch : fresh));
      const figures = async (refreshNightly?: boolean) => {
        const { presets } = await presetService.getPresets({ updates: GeocoderUpdates.Mirror, refreshNightly });
        return presets.map((card) => card.nightlyBytes);
      };
      expect(await figures()).toEqual([patch.bytes, patch.bytes, patch.bytes, null]);
      published = true;
      expect(await figures()).toEqual([patch.bytes, patch.bytes, patch.bytes, null]);
      expect(await figures(true)).toEqual([patch.bytes, patch.bytes, patch.bytes, patch.bytes]);
      expect(size.mock.calls.map(([path]) => path).filter((path) => path.startsWith('cities/'))).toHaveLength(1);
    });

    it('should leave a nightly size missing without search sizes', async () => {
      const { presetService, mocks } = presetSetup();
      mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: catalog });
      mocks.geocoder.resolveSelection.mockImplementation((_, config) => ({ ...wanted, region: config.preset }));
      mocks.geocoder.searchBudget.mockImplementation((_, selection) =>
        selection.region === GeocoderPreset.Max ? null : { searchBytes: 32, searchScratch: 78 },
      );
      mocks.geocoder.resolve.mockImplementation((_, selection) => ({
        objects: [],
        files: { data: { source: selection.region + '/data', sha256: 'hash', size: 1 } },
      }));
      mocks.geocoderMirror.patchHop.mockResolvedValue({
        previousManifest: catalog,
        checksums: 'sum',
        size: vi.fn().mockResolvedValue(17),
      });
      mocks.geocoder.planUpdate.mockImplementation(({ local }) => (local ? patch : fresh));
      const { presets } = await presetService.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(presets.map((card) => card.nightlyBytes)).toEqual([patch.bytes, patch.bytes, patch.bytes, null]);
      expect(mocks.geocoder.planUpdate).not.toHaveBeenCalledWith(
        expect.objectContaining({ wanted: expect.objectContaining({ region: GeocoderPreset.Max }) }),
      );
    });

    it('should return sizes when checksums stall beyond the optional nightly deadline', async () => {
      const { presetService, mocks } = presetSetup();
      mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: catalog });
      const stalled = Promise.withResolvers<null>();
      mocks.geocoderMirror.patchHop.mockReturnValueOnce(stalled.promise);
      const result = await presetService.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(result.presets[1]).toMatchObject({ available: true, downloadBytes: fresh.bytes, nightlyBytes: null });
      expect(result.freeBytes).toBe(1000);
    }, 3000);

    it('should plan with the search sizes for the resolved Custom selection', async () => {
      const { presetService, mocks } = presetSetup();
      const selection = { ...wanted, region: 'europe', names: 'all' };
      mocks.geocoder.resolveSelection.mockReturnValue(selection);
      mocks.geocoder.searchBudget.mockReturnValue({ searchBytes: 801, searchScratch: 1923 });
      await presetService.getPresets({ updates: GeocoderUpdates.Mirror, region: 'europe', names: 'all' });
      expect(mocks.geocoder.searchBudget).toHaveBeenCalledWith(catalog, selection);
      expect(mocks.geocoder.planUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ wanted: selection, searchBytes: 801, searchScratch: 1923 }),
      );
    });

    it('should refuse a download without search sizes but keep the seed figures', async () => {
      const { presetService, mocks } = presetSetup();
      mocks.geocoder.searchBudget.mockReturnValue(null);
      mocks.geocoder.resolve.mockReturnValue({
        files: {},
        objects: [{ path: 'packed', bytes: 456, files: [], unit: true }],
      });
      const { catalogDate, presets } = await presetService.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(catalogDate).toBe(latest.latest);
      expect(presets[0]).toMatchObject({ available: true, downloadBytes: 456, diskBytes: 261, updateBytes: null });
      expect(presets[0].error).toBeUndefined();
      expect(presets[1]).toMatchObject({
        available: true,
        selection: expect.objectContaining({ region: 'planet' }),
        downloadBytes: 456,
        diskBytes: null,
        updateBytes: null,
        error: GEOCODER_SEARCH_SIZES_MISSING,
      });
      expect(mocks.geocoder.planUpdate).not.toHaveBeenCalled();
    });

    it('should include assembly copies in previewed free space requirements', async () => {
      const { presetService, mocks } = presetSetup();
      mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: catalog });
      mocks.geocoder.canLink.mockResolvedValue(false);
      mocks.geocoder.resolve.mockReturnValue({
        files: { a: { source: 'data/a', size: 91, sha256: 'a' } },
        objects: [],
      });
      mocks.geocoder.disk.mockResolvedValue({ availableBytes: fresh.disk.total + 10, network: false });
      const result = await presetService.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(result.presets[1].updateBytes).toBe(fresh.disk.total + 91);
    });

    it('should read the mirror for an online choice and map its estimates and counts', async () => {
      const { presetService, mocks } = presetSetup();
      const enriched: DatasetManifest = {
        ...catalog,
        presets: [
          {
            id: 'cities',
            audience: 'immich',
            selections: wanted,
            recommended_memory_bytes: 2048,
            update_estimates: { ssd_seconds: [13, 13], hdd_seconds: [22, 34] },
          },
        ],
        axes: { ...catalog.axes, water: { values: { major: { label: 'Lakes', count: 713 } } } },
      };
      mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: enriched });
      mocks.assetJob.countLegacyGeocodedPhotos.mockResolvedValue({ count: 7 });
      const result = await presetService.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(result).toMatchObject({
        freeBytes: 1000,
        axes: { water: [{ value: 'major', count: 713 }] },
      });
      expect(result.presets[0].recommendedMemoryBytes).toBe(2048);
      expect(result.presets[1].recommendedMemoryBytes).toBeUndefined();
      expect(result.presets[0].updateSeconds).toEqual({ ssd: [13, 13], hdd: [22, 34] });
      expect(result.presets[1].updateSeconds).toBeNull();
    });

    it('should keep the seed figures when the mirror and volume checks fail', async () => {
      const { presetService, mocks } = presetSetup();
      mocks.geocoderMirror.target.mockRejectedValue(new Error('offline'));
      mocks.geocoder.disk.mockRejectedValue(new Error('unmounted'));
      const result = await presetService.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(result).toMatchObject({ freeBytes: null, catalogDate: null });
      expect(result.presets[0]).toMatchObject({ available: true, diskBytes: 261 });
      expect(mocks.assetJob.countLegacyGeocodedPhotos).not.toHaveBeenCalled();
    });

    it('should size each preset as a fresh install of the cached catalog', async () => {
      const { presetService, mocks, config } = presetSetup();
      mocks.geocoder.cachedManifest.mockResolvedValue({
        mirror: config.reverseGeocoding.geocoder.mirrorUrl,
        manifest: catalog,
      });
      mocks.geocoder.planUpdate.mockReturnValue({ ...fresh, bytes: 94, disk: { ...disk, staging: 143, total: 400 } });
      const result = await presetService.getPresets({});
      expect(result.catalogDate).toBe(latest.latest);
      expect(result.presets[1]).toMatchObject({
        preset: GeocoderPreset.Standard,
        available: true,
        bundled: false,
        downloadBytes: 94,
        diskBytes: 143,
        updateBytes: 400,
      });
      expect(mocks.geocoder.planUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          latest: { latest: latest.latest, oldest_patches: latest.latest, build_version: 32, patch_version: 32 },
          builds: { [latest.latest]: { manifest: catalog } },
          local: null,
          wanted,
        }),
      );
    });

    it('should measure the serving selection and estimate every other one', async () => {
      const { presetService, mocks, config } = presetSetup();
      mocks.geocoder.cachedManifest.mockResolvedValue({
        mirror: config.reverseGeocoding.geocoder.mirrorUrl,
        manifest: catalog,
      });
      mocks.geocoder.serving.mockReturnValue({
        ...serving,
        name: 'live-europe',
        path: '/datasets/generations/live-europe',
        source: 'live',
        bytes: 288_188_111,
        stamp: { ...stamp, preset: GeocoderPreset.Standard, selection: { ...wanted, region: 'europe' } },
      });
      mocks.geocoder.matchesStamp.mockImplementation(
        (choice, { preset, selection }) =>
          choice.preset === preset && (choice.customize.region ?? 'planet') === selection.region,
      );
      mocks.geocoder.planUpdate.mockReturnValue({ ...fresh, disk: { ...disk, staging: 143 } });

      const europe = await presetService.getPresets({ region: 'europe' });
      expect(europe.presets.map(({ diskBytes }) => diskBytes)).toEqual([143, 288_188_111, 143, 143]);
      const world = await presetService.getPresets({});
      expect(world.presets.map(({ diskBytes }) => diskBytes)).toEqual([261, 143, 143, 143]);
    });

    it.each([
      { linked: true, copied: 0, dataset: 'at the latest build', buildDate: latest.latest, from: '2026-12-02' },
      { linked: false, copied: 19, dataset: 'at the latest build', buildDate: latest.latest, from: '2026-12-02' },
      { linked: true, copied: 0, dataset: 'a build behind', buildDate: '2026-12-02', from: '2026-12-02' },
      { linked: false, copied: 19, dataset: 'a build behind', buildDate: '2026-12-01', from: '2026-12-01' },
    ])(
      'should size the updates of a serving dataset $dataset (hard links $linked)',
      async ({ linked, copied, buildDate, from }) => {
        const { presetService, mocks } = presetSetup();
        const online = { ...catalog, build: { ...catalog.build, previous: '2026-12-02' } } as DatasetManifest;
        mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: online });
        const generation = {
          ...serving,
          name: 'live-standard',
          path: '/datasets/generations/live-standard',
          source: 'live' as const,
          stamp: { ...stamp, buildDate, preset: GeocoderPreset.Standard },
        };
        mocks.geocoder.serving.mockReturnValue(generation);
        mocks.geocoder.canLink.mockResolvedValue(linked);
        mocks.geocoder.resolve.mockReturnValue({
          files: { a: { source: 'data/a', size: 91, sha256: 'a' } },
          objects: [],
        });
        mocks.geocoder.planUpdate.mockImplementation(({ local }) =>
          local ? { ...patch, disk: { ...disk, total: 500 } } : { ...fresh, disk: { ...disk, total: 300 } },
        );

        const { presets } = await presetService.getPresets({ updates: GeocoderUpdates.Mirror });

        const assembly = linked ? 0 : 91;
        expect(presets.map(({ updateBytes }) => updateBytes)).toEqual([
          300 + assembly,
          500 + assembly,
          300 + assembly,
          300 + assembly,
        ]);
        expect(mocks.geocoder.planUpdate).toHaveBeenCalledWith(
          expect.objectContaining({ local: { ...generation.stamp, buildDate: from }, baseCopyBytes: copied }),
        );
        expect(mocks.geocoder.canLink).toHaveBeenCalledWith(
          '/datasets',
          '/datasets/generations/live-standard/.generation.json',
        );
      },
    );

    const servingStandard = (mocks: ReturnType<typeof presetSetup>['mocks'], buildDate = '2026-12-02') => {
      const online = { ...catalog, build: { ...catalog.build, previous: '2026-12-02' } } as DatasetManifest;
      mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: online });
      const generation = {
        ...serving,
        name: 'live-standard',
        path: '/datasets/generations/live-standard',
        source: 'live' as const,
        stamp: { ...stamp, buildDate, preset: GeocoderPreset.Standard },
      };
      mocks.geocoder.serving.mockReturnValue(generation);
      mocks.geocoder.planUpdate.mockImplementation(({ local }) =>
        local ? { ...patch, disk: { ...disk, total: 500 } } : { ...fresh, disk: { ...disk, total: 300 } },
      );
      return generation;
    };

    it('should size updates of a dataset marked bad as a fresh install', async () => {
      const { presetService, mocks } = presetSetup();
      const generation = servingStandard(mocks);
      mocks.systemMetadata.get.mockResolvedValue({ badGeneration: generation.name });
      mocks.geocoder.current.mockResolvedValue(generation.name);
      const { presets } = await presetService.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(presets[1].updateBytes).toBe(300);
      expect(mocks.geocoder.planUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ local: generation.stamp }));
    });

    it('should size updates of a dataset that failed to open as a fresh install', async () => {
      const { sut, presetService, mocks, config } = presetSetup();
      const generation = servingStandard(mocks);
      mocks.geocoder.current.mockRejectedValue(new Error('pointer unreadable'));
      await sut.onBootstrap({ newConfig: config });
      const { presets } = await presetService.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(presets[1].updateBytes).toBe(300);
      expect(mocks.geocoder.planUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ local: generation.stamp }));
    });

    it('should leave out only the update figure when the pointer cannot be read', async () => {
      const { presetService, mocks } = presetSetup();
      const generation = servingStandard(mocks);
      mocks.systemMetadata.get.mockResolvedValue({ badGeneration: generation.name });
      mocks.geocoder.current.mockRejectedValue(new Error('EACCES: permission denied'));
      const result = await presetService.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(result.catalogDate).toBe(latest.latest);
      expect(result.presets.map(({ available, error }) => [available, error])).toEqual(
        Object.values(GeocoderPreset).map(() => [true, undefined]),
      );
      expect(result.presets[1]).toMatchObject({
        updateBytes: null,
        updateBytesPending: false,
        selection: expect.any(Object),
      });
      expect(mocks.logger.debug).toHaveBeenCalledWith(expect.stringContaining('EACCES'));
    });

    const chainBehind = (mocks: ReturnType<typeof presetSetup>['mocks']) => {
      servingStandard(mocks, '2026-12-01');
      mocks.geocoder.planUpdate.mockImplementation(({ local, builds }) => {
        if (!local) {
          return { ...fresh, disk: { ...disk, total: 300 } };
        }
        return builds['2026-12-02']
          ? { ...patch, disk: { ...disk, total: 500 } }
          : { ...fresh, reason: 'chain', disk: { ...disk, total: 300 } };
      });
    };

    it('should walk the serving patch chain once for repeated requests', async () => {
      const { presetService, mocks } = presetSetup();
      chainBehind(mocks);
      mocks.geocoderMirror.readText.mockResolvedValue(JSON.stringify({ build: { date: '2026-12-02' } }));
      const first = await presetService.getPresets({ updates: GeocoderUpdates.Mirror });
      const second = await presetService.getPresets({ updates: GeocoderUpdates.Mirror });
      expect([first.presets[1].updateBytes, second.presets[1].updateBytes]).toEqual([500, 500]);
      expect(mocks.geocoderMirror.readText).toHaveBeenCalledExactlyOnceWith(
        expect.any(String),
        'builds/2026-12-02/configurations.json',
        expect.any(AbortSignal),
      );
    });

    it('should ask again while the serving patch chain stalls past the deadline', async () => {
      const { presetService, mocks } = presetSetup();
      chainBehind(mocks);
      const chain = Promise.withResolvers<string>();
      mocks.geocoderMirror.readText.mockReturnValue(chain.promise);
      const stalled = await presetService.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(stalled.presets.map(({ updateBytes, updateBytesPending }) => [updateBytes, updateBytesPending])).toEqual([
        [300, false],
        [null, true],
        [300, false],
        [300, false],
      ]);
      chain.resolve(JSON.stringify({ build: { date: '2026-12-02' } }));
      const sized = await presetService.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(sized.presets[1]).toMatchObject({ updateBytes: 500, updateBytesPending: false });
    }, 3000);

    it('should log a failed patch chain and give no serving figure', async () => {
      const { presetService, mocks } = presetSetup();
      chainBehind(mocks);
      mocks.geocoderMirror.readText.mockRejectedValue(new Error('mirror down'));
      const { presets } = await presetService.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(presets[1]).toMatchObject({ updateBytes: null, updateBytesPending: false });
      expect(mocks.logger.debug).toHaveBeenCalledWith(expect.stringContaining('mirror down'));
    });

    it.each([
      { check: 'finds the dataset current', kind: 'current' as const },
      { check: 'installs the dataset', kind: 'fresh' as const },
    ])('should read the update figure kept by a check that $check', async ({ kind }) => {
      const { sut, presetService, mocks, config } = presetSetup();
      Object.assign(config.reverseGeocoding.geocoder, {
        preset: GeocoderPreset.Standard,
        updates: GeocoderUpdates.Mirror,
      });
      const online = { ...catalog, build: { ...catalog.build, previous: '2026-12-02' } } as DatasetManifest;
      mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: online });
      mocks.geocoder.serving.mockReturnValue({
        ...serving,
        name: 'live-standard',
        path: '/datasets/generations/live-standard',
        source: 'live',
        stamp: { ...stamp, buildDate: latest.latest, preset: GeocoderPreset.Standard },
      });
      mocks.geocoder.planUpdate.mockImplementation(({ local, builds }) => {
        if (!local) {
          return { ...fresh, disk: { ...disk, total: 300 } };
        }
        return builds[latest.latest].checksums
          ? { ...patch, disk: { ...disk, total: 500 } }
          : { ...fresh, reason: 'checksum', disk: { ...disk, total: 300 } };
      });
      mocks.geocoder.plan.mockReturnValue(kind === 'current' ? { kind, disk } : fresh);
      mocks.geocoderMirror.readText.mockResolvedValue('checksums');
      let state: SystemMetadata[typeof key] | null = null;
      mocks.systemMetadata.get.mockImplementation(() => Promise.resolve(state));
      mocks.systemMetadata.set.mockImplementation((_key, value) => {
        state = value as typeof state;
        return Promise.resolve();
      });

      expect(await sut.update({})).toBe(JobStatus.Success);
      const walks = mocks.geocoderMirror.readText.mock.calls.length;
      const { presets } = await presetService.getPresets({ updates: GeocoderUpdates.Mirror });

      expect(state).toMatchObject({ phase: GeocoderPhase.Ready, servingUpdate: { bytes: 500 } });
      expect(presets[1]).toMatchObject({ updateBytes: 500, updateBytesPending: false });
      expect(mocks.geocoderMirror.readText).toHaveBeenCalledTimes(walks);
    });

    it('should keep the fresh install figure without an update plan', async () => {
      const { presetService, mocks } = presetSetup();
      mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: catalog });
      mocks.geocoder.serving.mockReturnValue({
        ...serving,
        source: 'live',
        stamp: { ...stamp, buildDate: latest.latest, preset: GeocoderPreset.Standard },
      });
      mocks.geocoder.planUpdate.mockImplementation(({ local }) =>
        local ? { kind: 'current', disk } : { ...fresh, disk: { ...disk, total: 300 } },
      );
      const { presets } = await presetService.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(presets[1].updateBytes).toBe(300);
    });

    it('should list the catalog values in order without the hosted search POI tier', async () => {
      const { presetService, mocks, config } = presetSetup();
      mocks.geocoder.cachedManifest.mockResolvedValue({
        mirror: config.reverseGeocoding.geocoder.mirrorUrl,
        manifest: catalog,
      });
      const { axes } = await presetService.getPresets({});
      expect(axes.region).toEqual([
        { value: 'planet', label: 'Planet' },
        { value: 'europe', label: 'Europe' },
      ]);
      expect(axes.poiTier).toEqual([{ value: 'none', label: 'None' }]);
      expect(axes.quality).toEqual([{ value: 'simplified', label: 'simplified', precisionMeters: 37.5 }]);
    });

    it('should pass the feature count of each region with a catalog value', async () => {
      const { presetService, mocks, config } = presetSetup();
      const counted = structuredClone(catalog);
      counted.axes.poi_tier.values = {
        major: { label: 'Major', count: 900, count_by_region: { planet: 900, europe: 300 } },
      } as never;
      mocks.geocoder.cachedManifest.mockResolvedValue({
        mirror: config.reverseGeocoding.geocoder.mirrorUrl,
        manifest: counted,
      });
      const { axes } = await presetService.getPresets({});
      expect(axes.poiTier).toEqual([
        { value: 'major', label: 'Major', count: 900, countByRegion: { planet: 900, europe: 300 } },
      ]);
    });

    it('should list no values for an axis the catalog does not publish', async () => {
      const { presetService, mocks, config } = presetSetup();
      const { names: _, ...axes } = catalog.axes;
      mocks.geocoder.cachedManifest.mockResolvedValue({
        mirror: config.reverseGeocoding.geocoder.mirrorUrl,
        manifest: { ...catalog, axes } as DatasetManifest,
      });
      const result = await presetService.getPresets({});
      expect(result.axes.names).toEqual([]);
      expect(result.axes.region).toHaveLength(2);
      expect(result.presets).toHaveLength(Object.values(GeocoderPreset).length);
    });

    it('should map the catalog constraints to Immich option names', async () => {
      const { presetService, mocks, config } = presetSetup();
      mocks.geocoder.cachedManifest.mockResolvedValue({
        mirror: config.reverseGeocoding.geocoder.mirrorUrl,
        manifest: {
          ...catalog,
          constraints: [
            {
              id: 'landmarks-needs-admin-minimal',
              message: 'The landmarks tier is the smallest mode its own',
              when: { poi_tier: 'landmarks' },
              requires: { mode: 'admin-minimal' },
            },
            {
              id: 'all-exact-water-needs-exact',
              message: 'Exact shores go with exact boundaries',
              when: { water: 'all-exact' },
              requires: { quality: 'exact' },
            },
          ],
        },
      });
      const { constraints } = await presetService.getPresets({});
      expect(constraints).toEqual([
        { when: { poiTier: 'landmarks' }, requires: { mode: 'admin-minimal' } },
        { when: { water: 'all-exact' }, requires: { quality: 'exact' } },
      ]);
    });

    it('should mark a preset the catalog does not publish for Immich as unavailable', async () => {
      const { presetService, mocks, config } = presetSetup();
      mocks.geocoder.cachedManifest.mockResolvedValue({
        mirror: config.reverseGeocoding.geocoder.mirrorUrl,
        manifest: {
          ...catalog,
          presets: catalog.presets.map((preset) => (preset.id === 'max' ? { ...preset, audience: 'host' } : preset)),
        },
      });
      const { presets } = await presetService.getPresets({});
      expect(presets.at(-1)).toEqual(expect.objectContaining({ preset: GeocoderPreset.Max, available: false }));
      expect(presets.at(-1)).not.toHaveProperty('error');
    });

    it('should report a catalog that does not plan a fresh install', async () => {
      const { presetService, mocks, config } = presetSetup();
      mocks.geocoder.cachedManifest.mockResolvedValue({
        mirror: config.reverseGeocoding.geocoder.mirrorUrl,
        manifest: catalog,
      });
      mocks.geocoder.planUpdate.mockReturnValue({ kind: 'current', disk });
      const result = await presetService.getPresets({});
      expect(result.catalogDate).toBeNull();
      expect(result.presets[0]).toMatchObject({ available: true, diskBytes: 261, selection: expect.any(Object) });
      expect(result.presets.slice(1).every((card) => !card.available)).toBe(true);
    });

    it.each([
      {
        reason: 'landmarks-needs-admin-minimal: The landmarks tier is the smallest mode its own',
        error: GEOCODER_SELECTION_UNPUBLISHED,
      },
      { reason: 'unknown region: mars', error: 'unknown region: mars' },
    ])('should apply the Customise overrides and report $reason as $error', async ({ reason, error }) => {
      const { presetService, mocks, config } = presetSetup();
      const constraint = {
        id: 'landmarks-needs-admin-minimal',
        message: 'The landmarks tier is the smallest mode its own',
        when: { poi_tier: 'landmarks' },
        requires: { mode: 'admin-minimal' },
      };
      mocks.geocoder.cachedManifest.mockResolvedValue({
        mirror: config.reverseGeocoding.geocoder.mirrorUrl,
        manifest: { ...catalog, constraints: [constraint] },
      });
      mocks.geocoder.resolveSelection.mockImplementation((_manifest, { customize }) => {
        if (customize.poiTier === 'landmarks') {
          throw new Error(reason);
        }
        return wanted;
      });
      const { presets } = await presetService.getPresets({ poiTier: 'landmarks' });
      expect(presets[0]).toMatchObject({
        preset: GeocoderPreset.Cities,
        available: true,
        selection: null,
        downloadBytes: null,
        error,
      });
      expect(mocks.geocoder.resolveSelection).toHaveBeenCalledWith(
        expect.objectContaining({ constraints: [constraint] }),
        expect.objectContaining({
          preset: GeocoderPreset.Cities,
          customize: { region: null, mode: null, quality: null, poiTier: 'landmarks', water: null, names: null },
        }),
      );
    });
  });

  describe('re-geocode requests', () => {
    const requestId = '5f6c1b7e-3b0a-4c39-9a3e-0f7d6b8a1c2d';
    const customize = defaults.reverseGeocoding.geocoder.customize;
    const target = { preset: GeocoderPreset.Cities, selection: selectionFingerprint(wanted) };
    const requestKey = SystemMetadataKey.GeocodeRequest;
    const saved = { requestId, preset: GeocoderPreset.Cities, customize, requestedAt: '2026-12-03T10:00:00.000Z' };

    const withMetadata = (mocks: ReturnType<typeof setup>['mocks'], ...requests: (typeof saved | null)[]) => {
      const values = [...requests];
      mocks.systemMetadata.get.mockImplementation((metadataKey) =>
        Promise.resolve(metadataKey === requestKey ? ((values.length > 1 ? values.shift() : values[0]) ?? null) : null),
      );
    };

    it('should reject a request while reverse geocoding is off', async () => {
      const { sut, mocks, config } = setup();
      config.reverseGeocoding.enabled = false;
      await expect(sut.createGeocodeRequest({ requestId, preset: GeocoderPreset.Cities, customize })).rejects.toThrow(
        BadRequestException,
      );
      expect(mocks.systemMetadata.set).not.toHaveBeenCalled();
      expect(mocks.job.queue).not.toHaveBeenCalled();
    });

    it('should reject a request for a selection that is not saved', async () => {
      const { sut, mocks } = setup();
      await expect(sut.createGeocodeRequest({ requestId, preset: GeocoderPreset.Standard, customize })).rejects.toThrow(
        'Save this dataset selection',
      );
      await expect(
        sut.createGeocodeRequest({
          requestId,
          preset: GeocoderPreset.Cities,
          customize: { ...customize, region: 'europe' },
        }),
      ).rejects.toThrow(BadRequestException);
      expect(mocks.systemMetadata.set).not.toHaveBeenCalled();
    });

    it('should start at once when the saved selection is serving', async () => {
      const { sut, mocks } = setup();
      mockAdmins(mocks.user);
      withMetadata(mocks, saved);
      await expect(sut.createGeocodeRequest({ requestId, preset: GeocoderPreset.Cities, customize })).resolves.toEqual({
        requestId,
        queued: true,
      });
      expect(mocks.systemMetadata.set).toHaveBeenCalledWith(requestKey, {
        requestId,
        preset: GeocoderPreset.Cities,
        customize,
        requestedAt: expect.any(String),
      });
      expect(mocks.job.queue).toHaveBeenCalledExactlyOnceWith({
        name: JobName.AssetGeocodeQueueAll,
        data: { requestId, target, force: true, legacyOnly: true },
      });
      expect(mocks.systemMetadata.deleteMatching).toHaveBeenCalledWith(requestKey, { requestId });
      expect(mocks.resource.send).toHaveBeenCalledWith({
        userIds: expect.any(Array),
        changed: ['/admin/geocoder/status', `/queues/${QueueName.Geocoding}`, '/jobs'],
      });
    });

    it('should remember the request while the saved selection installs', async () => {
      const { sut, mocks, config } = setup();
      mockAdmins(mocks.user);
      config.reverseGeocoding.geocoder.preset = GeocoderPreset.Standard;
      withMetadata(mocks, { ...saved, preset: GeocoderPreset.Standard });
      await expect(
        sut.createGeocodeRequest({ requestId, preset: GeocoderPreset.Standard, customize }),
      ).resolves.toEqual({
        requestId,
        queued: false,
      });
      expect(mocks.job.queue).not.toHaveBeenCalled();
      expect(mocks.systemMetadata.deleteMatching).not.toHaveBeenCalled();
    });

    it('should start a remembered request once the dataset opens', async () => {
      const { sut, mocks, config } = setup();
      withMetadata(mocks, saved);
      await sut.onBootstrap({ newConfig: config });
      expect(mocks.job.queue).toHaveBeenCalledWith({
        name: JobName.AssetGeocodeQueueAll,
        data: { requestId, target, force: true, legacyOnly: true },
      });
      expect(mocks.systemMetadata.deleteMatching).toHaveBeenCalledWith(requestKey, { requestId });
    });

    it('should leave a remembered request to the microservices worker', async () => {
      const { sut, mocks, config } = setup();
      mocks.config.getWorker.mockReturnValue(ImmichWorker.Api);
      withMetadata(mocks, saved);
      await sut.onBootstrap({ newConfig: config });
      await sut.reload();
      expect(mocks.job.queue).not.toHaveBeenCalledWith(expect.objectContaining({ name: JobName.AssetGeocodeQueueAll }));
    });

    it.each([
      {
        name: 'another preset is saved',
        request: { ...saved, preset: GeocoderPreset.Streets },
        reverseGeocoding: true,
      },
      {
        name: 'other overrides are saved',
        request: { ...saved, customize: { ...customize, region: 'europe' } },
        reverseGeocoding: true,
      },
      { name: 'reverse geocoding is off', request: saved, reverseGeocoding: false },
    ])('should drop a remembered request when $name', async ({ request, reverseGeocoding }) => {
      const { sut, mocks, config } = setup();
      config.reverseGeocoding.enabled = reverseGeocoding;
      withMetadata(mocks, request);
      await sut.onBootstrap({ newConfig: config });
      expect(mocks.job.queue).not.toHaveBeenCalledWith(expect.objectContaining({ name: JobName.AssetGeocodeQueueAll }));
      expect(mocks.systemMetadata.deleteMatching).toHaveBeenCalledWith(requestKey, { requestId });
    });

    it('should drop a remembered request when reverse geocoding is turned off', async () => {
      const { sut, mocks, config } = setup();
      withMetadata(mocks, saved);
      const newConfig = structuredClone(config);
      newConfig.reverseGeocoding.enabled = false;

      await sut.onConfigUpdate({ oldConfig: config, newConfig });

      expect(mocks.systemMetadata.deleteMatching).toHaveBeenCalledWith(requestKey, { requestId });
      expect(mocks.job.queue).not.toHaveBeenCalledWith(expect.objectContaining({ name: JobName.AssetGeocodeQueueAll }));
    });

    it('should leave dropping a request to the microservices worker', async () => {
      const { sut, mocks, config } = setup();
      mocks.config.getWorker.mockReturnValue(ImmichWorker.Api);
      withMetadata(mocks, saved);
      config.reverseGeocoding.enabled = false;

      await sut.onBootstrap({ newConfig: config });

      expect(mocks.systemMetadata.deleteMatching).not.toHaveBeenCalled();
    });

    it('should close the dataset when the request to drop cannot be read', async () => {
      const { sut, mocks, config } = setup();
      mocks.systemMetadata.get.mockRejectedValue(new Error('database offline'));
      config.reverseGeocoding.enabled = false;

      await sut.onBootstrap({ newConfig: config });

      expect(mocks.logger.warn).toHaveBeenCalledWith(expect.stringContaining('database offline'));
      expect(mocks.geocoder.close).toHaveBeenCalled();
    });

    it('should clear only the request it started, keeping one recorded since', async () => {
      const { sut, mocks, config } = setup();
      withMetadata(mocks, saved);
      await sut.onBootstrap({ newConfig: config });
      expect(mocks.job.queue).toHaveBeenCalledWith(expect.objectContaining({ name: JobName.AssetGeocodeQueueAll }));
      expect(mocks.systemMetadata.deleteMatching).toHaveBeenCalledExactlyOnceWith(requestKey, { requestId });
      expect(mocks.systemMetadata.delete).not.toHaveBeenCalled();
    });

    it('should log and continue when a remembered request cannot be read', async () => {
      const { sut, mocks, config } = setup();
      mocks.systemMetadata.get.mockImplementation((metadataKey) =>
        metadataKey === requestKey ? Promise.reject(new Error('database offline')) : Promise.resolve(null),
      );
      await sut.onBootstrap({ newConfig: config });
      expect(mocks.logger.warn).toHaveBeenCalledWith(expect.stringContaining('database offline'));
      expect(mocks.geocoder.current).toHaveBeenCalled();
    });

    it('should report the waiting request and the serving credits in the status', async () => {
      const { sut, mocks, config } = setup();
      withMetadata(mocks, { ...saved, preset: GeocoderPreset.Standard });
      mocks.geocoder.credits.mockReturnValue([
        { id: 'osm', text: '© OpenStreetMap contributors', url: 'https://osm.org/copyright', licence: 'ODbL 1.0' },
      ]);
      config.reverseGeocoding.geocoder.preset = GeocoderPreset.Standard;
      expect(await sut.getStatus()).toMatchObject({
        credits: [{ id: 'osm', licence: 'ODbL 1.0', notices: [] }],
        geocodeRequest: { requestId, preset: GeocoderPreset.Standard, requestedAt: saved.requestedAt },
      });
    });
  });
});
