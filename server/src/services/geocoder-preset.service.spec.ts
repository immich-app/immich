import { GEOCODER_SEARCH_SIZES_MISSING, GEOCODER_SELECTION_UNPUBLISHED } from 'src/constants.js';
import { defaults } from 'src/dtos/config.dto.js';
import {
  GeocoderPhase,
  GeocoderPreset,
  GeocoderUpdates,
  ImmichWorker,
  JobStatus,
  SystemMetadataKey,
} from 'src/enum.js';
import type { DatasetManifest } from 'src/repositories/geocoder-mirror.repository.js';
import { GeocoderPresetService } from 'src/services/geocoder-preset.service.js';
import { GeocoderService } from 'src/services/geocoder.service.js';
import type { SystemMetadata } from 'src/types.js';
import { geocoderDatasetStub } from 'test/fixtures/geocoder.stub.js';
import { mockEnvData } from 'test/repositories/config.repository.mock.js';
import { newTestService, type ServiceOverrides } from 'test/utils.js';

const { wanted, latest, stamp, serving, disk, patch, fresh } = geocoderDatasetStub;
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

const services: GeocoderService[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) {
    await service.onShutdown();
  }
});

const setup = () => {
  const { sut: geocoderService, mocks } = newTestService(GeocoderService);
  const { sut } = newTestService(GeocoderPresetService, mocks as unknown as ServiceOverrides);
  services.push(geocoderService);
  const config = structuredClone(defaults);
  config.reverseGeocoding.geocoder.updates = GeocoderUpdates.Off;
  mocks.systemMetadata.set.mockResolvedValue(undefined);
  mocks.database.isBusy.mockReturnValue(false);
  for (const service of [geocoderService, sut]) {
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
  mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: catalog });
  mocks.geocoderMirror.patchHop.mockResolvedValue(null);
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
  mocks.geocoder.seedInfo.mockResolvedValue({ stamp: seedStamp, bytes: 261 });
  mocks.geocoder.cachedManifest.mockResolvedValue(null);
  return { sut, geocoderService, mocks, config };
};

const servingStandard = (mocks: ReturnType<typeof setup>['mocks'], buildDate = '2026-12-02') => {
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

const chainBehind = (mocks: ReturnType<typeof setup>['mocks']) => {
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

describe(GeocoderPresetService.name, () => {
  describe('getLegacyCount', () => {
    it('should read the legacy count independently of the mirror', async () => {
      const { sut, mocks } = setup();
      mocks.assetJob.countLegacyGeocodedPhotos.mockResolvedValue({ count: 7 });
      await expect(sut.getLegacyCount()).resolves.toEqual({ count: 7 });
      expect(mocks.geocoderMirror.target).not.toHaveBeenCalled();
    });
  });

  describe('getPresets', () => {
    it('should offer the bundled preset with its size and date without a catalog', async () => {
      const { sut, mocks } = setup();
      const result = await sut.getPresets({});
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
      const { sut, mocks } = setup();
      mocks.geocoderMirror.target.mockResolvedValue({
        latest,
        manifest: { ...catalog, presets: catalog.presets.filter(({ id }) => id !== 'cities') },
      });
      mocks.geocoder.matchesStamp.mockImplementation(
        (config, stamp, manifest) => !manifest && config.preset === stamp.preset && !config.customize.region,
      );
      const options = { updates: GeocoderUpdates.Mirror };
      const normal = await sut.getPresets(options);
      expect(normal.presets[0]).toMatchObject({
        available: true,
        bundled: true,
        diskBytes: 261,
      });
      const europe = await sut.getPresets({ ...options, region: 'europe' });
      expect(europe.presets[0].bundled).toBe(false);
    });

    it('should share nightly metadata by mirror and build and skip it for Custom', async () => {
      const { sut, mocks, config } = setup();
      mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: catalog });
      const opts = { updates: GeocoderUpdates.Mirror };
      await sut.getPresets({ ...opts, region: 'europe' });
      expect(mocks.geocoderMirror.patchHop).not.toHaveBeenCalled();
      await Promise.all([sut.getPresets(opts), sut.getPresets(opts)]);
      await sut.getPresets(opts);
      expect(mocks.geocoderMirror.patchHop).toHaveBeenCalledTimes(1);
      config.reverseGeocoding.geocoder.mirrorUrl = 'https://other.test/';
      await sut.getPresets(opts);
      expect(mocks.geocoderMirror.patchHop).toHaveBeenCalledTimes(2);
      const date = '2026-12-04';
      mocks.geocoderMirror.target.mockResolvedValue({
        latest: { ...latest, latest: date },
        manifest: { ...catalog, build: { ...catalog.build, date } },
      });
      await sut.getPresets(opts);
      expect(mocks.geocoderMirror.patchHop).toHaveBeenCalledTimes(3);
    });

    it('should skip nightly metadata for selection-only reads without overrides', async () => {
      const { sut, mocks } = setup();
      await sut.getPresets({ updates: GeocoderUpdates.Mirror, includeNightly: false });
      expect(mocks.geocoderMirror.patchHop).not.toHaveBeenCalled();
    });

    it.each(['missing', 'failed', 'stalled'])(
      'should retain completed figures and retry only a %s nightly size',
      async (failure) => {
        const { sut, mocks } = setup();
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
          const { presets } = await sut.getPresets(options);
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
      const { sut, mocks } = setup();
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
        const { presets } = await sut.getPresets({ updates: GeocoderUpdates.Mirror, refreshNightly });
        return presets.map((card) => card.nightlyBytes);
      };
      expect(await figures()).toEqual([patch.bytes, patch.bytes, patch.bytes, null]);
      published = true;
      expect(await figures()).toEqual([patch.bytes, patch.bytes, patch.bytes, null]);
      expect(await figures(true)).toEqual([patch.bytes, patch.bytes, patch.bytes, patch.bytes]);
      expect(size.mock.calls.map(([path]) => path).filter((path) => path.startsWith('cities/'))).toHaveLength(1);
    });

    it('should leave a nightly size missing without search sizes', async () => {
      const { sut, mocks } = setup();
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
      const { presets } = await sut.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(presets.map((card) => card.nightlyBytes)).toEqual([patch.bytes, patch.bytes, patch.bytes, null]);
      expect(mocks.geocoder.planUpdate).not.toHaveBeenCalledWith(
        expect.objectContaining({ wanted: expect.objectContaining({ region: GeocoderPreset.Max }) }),
      );
    });

    it('should return sizes when checksums stall beyond the optional nightly deadline', async () => {
      const { sut, mocks } = setup();
      mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: catalog });
      const stalled = Promise.withResolvers<null>();
      mocks.geocoderMirror.patchHop.mockReturnValueOnce(stalled.promise);
      const result = await sut.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(result.presets[1]).toMatchObject({ available: true, downloadBytes: fresh.bytes, nightlyBytes: null });
      expect(result.freeBytes).toBe(1000);
    }, 3000);

    it('should plan with the search sizes for the resolved Custom selection', async () => {
      const { sut, mocks } = setup();
      const selection = { ...wanted, region: 'europe', names: 'all' };
      mocks.geocoder.resolveSelection.mockReturnValue(selection);
      mocks.geocoder.searchBudget.mockReturnValue({ searchBytes: 801, searchScratch: 1923 });
      await sut.getPresets({ updates: GeocoderUpdates.Mirror, region: 'europe', names: 'all' });
      expect(mocks.geocoder.searchBudget).toHaveBeenCalledWith(catalog, selection);
      expect(mocks.geocoder.planUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ wanted: selection, searchBytes: 801, searchScratch: 1923 }),
      );
    });

    it('should refuse a download without search sizes but keep the seed figures', async () => {
      const { sut, mocks } = setup();
      mocks.geocoder.searchBudget.mockReturnValue(null);
      mocks.geocoder.resolve.mockReturnValue({
        files: {},
        objects: [{ path: 'packed', bytes: 456, files: [], unit: true }],
      });
      const { catalogDate, presets } = await sut.getPresets({ updates: GeocoderUpdates.Mirror });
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
      const { sut, mocks } = setup();
      mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: catalog });
      mocks.geocoder.canLink.mockResolvedValue(false);
      mocks.geocoder.resolve.mockReturnValue({
        files: { a: { source: 'data/a', size: 91, sha256: 'a' } },
        objects: [],
      });
      mocks.geocoder.disk.mockResolvedValue({ availableBytes: fresh.disk.total + 10, network: false });
      const result = await sut.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(result.presets[1].updateBytes).toBe(fresh.disk.total + 91);
    });

    it('should read the mirror for an online choice and map its estimates and counts', async () => {
      const { sut, mocks } = setup();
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
      const result = await sut.getPresets({ updates: GeocoderUpdates.Mirror });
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
      const { sut, mocks } = setup();
      mocks.geocoderMirror.target.mockRejectedValue(new Error('offline'));
      mocks.geocoder.disk.mockRejectedValue(new Error('unmounted'));
      const result = await sut.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(result).toMatchObject({ freeBytes: null, catalogDate: null });
      expect(result.presets[0]).toMatchObject({ available: true, diskBytes: 261 });
      expect(mocks.assetJob.countLegacyGeocodedPhotos).not.toHaveBeenCalled();
    });

    it('should size each preset as a fresh install of the cached catalog', async () => {
      const { sut, mocks, config } = setup();
      mocks.geocoder.cachedManifest.mockResolvedValue({
        mirror: config.reverseGeocoding.geocoder.mirrorUrl,
        manifest: catalog,
      });
      mocks.geocoder.planUpdate.mockReturnValue({ ...fresh, bytes: 94, disk: { ...disk, staging: 143, total: 400 } });
      const result = await sut.getPresets({});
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
      const { sut, mocks, config } = setup();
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

      const europe = await sut.getPresets({ region: 'europe' });
      expect(europe.presets.map(({ diskBytes }) => diskBytes)).toEqual([143, 288_188_111, 143, 143]);
      const world = await sut.getPresets({});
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
        const { sut, mocks } = setup();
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

        const { presets } = await sut.getPresets({ updates: GeocoderUpdates.Mirror });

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

    it('should size updates of a dataset marked bad as a fresh install', async () => {
      const { sut, mocks } = setup();
      const generation = servingStandard(mocks);
      mocks.systemMetadata.get.mockResolvedValue({ badGeneration: generation.name });
      mocks.geocoder.current.mockResolvedValue(generation.name);
      const { presets } = await sut.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(presets[1].updateBytes).toBe(300);
      expect(mocks.geocoder.planUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ local: generation.stamp }));
    });

    it('should size updates of a dataset that failed to open as a fresh install', async () => {
      const { geocoderService, sut, mocks, config } = setup();
      const generation = servingStandard(mocks);
      mocks.geocoder.current.mockRejectedValue(new Error('pointer unreadable'));
      await geocoderService.onBootstrap({ newConfig: config });
      const { presets } = await sut.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(presets[1].updateBytes).toBe(300);
      expect(mocks.geocoder.planUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ local: generation.stamp }));
    });

    it('should leave out only the update figure when the pointer cannot be read', async () => {
      const { sut, mocks } = setup();
      const generation = servingStandard(mocks);
      mocks.systemMetadata.get.mockResolvedValue({ badGeneration: generation.name });
      mocks.geocoder.current.mockRejectedValue(new Error('EACCES: permission denied'));
      const result = await sut.getPresets({ updates: GeocoderUpdates.Mirror });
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

    it('should walk the serving patch chain once for repeated requests', async () => {
      const { sut, mocks } = setup();
      chainBehind(mocks);
      mocks.geocoderMirror.readText.mockResolvedValue(JSON.stringify({ build: { date: '2026-12-02' } }));
      const first = await sut.getPresets({ updates: GeocoderUpdates.Mirror });
      const second = await sut.getPresets({ updates: GeocoderUpdates.Mirror });
      expect([first.presets[1].updateBytes, second.presets[1].updateBytes]).toEqual([500, 500]);
      expect(mocks.geocoderMirror.readText).toHaveBeenCalledExactlyOnceWith(
        expect.any(String),
        'builds/2026-12-02/configurations.json',
        expect.any(AbortSignal),
      );
    });

    it('should ask again while the serving patch chain stalls past the deadline', async () => {
      const { sut, mocks } = setup();
      chainBehind(mocks);
      const chain = Promise.withResolvers<string>();
      mocks.geocoderMirror.readText.mockReturnValue(chain.promise);
      const stalled = await sut.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(stalled.presets.map(({ updateBytes, updateBytesPending }) => [updateBytes, updateBytesPending])).toEqual([
        [300, false],
        [null, true],
        [300, false],
        [300, false],
      ]);
      chain.resolve(JSON.stringify({ build: { date: '2026-12-02' } }));
      const sized = await sut.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(sized.presets[1]).toMatchObject({ updateBytes: 500, updateBytesPending: false });
    }, 3000);

    it('should log a failed patch chain and give no serving figure', async () => {
      const { sut, mocks } = setup();
      chainBehind(mocks);
      mocks.geocoderMirror.readText.mockRejectedValue(new Error('mirror down'));
      const { presets } = await sut.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(presets[1]).toMatchObject({ updateBytes: null, updateBytesPending: false });
      expect(mocks.logger.debug).toHaveBeenCalledWith(expect.stringContaining('mirror down'));
    });

    it.each([
      { check: 'finds the dataset current', kind: 'current' as const },
      { check: 'installs the dataset', kind: 'fresh' as const },
    ])('should read the update figure kept by a check that $check', async ({ kind }) => {
      const { geocoderService, sut, mocks, config } = setup();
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
      let state: SystemMetadata[SystemMetadataKey.GeocoderState] | null = null;
      mocks.systemMetadata.get.mockImplementation(() => Promise.resolve(state));
      mocks.systemMetadata.set.mockImplementation((_key, value) => {
        state = value as typeof state;
        return Promise.resolve();
      });

      expect(await geocoderService.update({})).toBe(JobStatus.Success);
      const walks = mocks.geocoderMirror.readText.mock.calls.length;
      const { presets } = await sut.getPresets({ updates: GeocoderUpdates.Mirror });

      expect(state).toMatchObject({ phase: GeocoderPhase.Ready, servingUpdate: { bytes: 500 } });
      expect(presets[1]).toMatchObject({ updateBytes: 500, updateBytesPending: false });
      expect(mocks.geocoderMirror.readText).toHaveBeenCalledTimes(walks);
    });

    it('should keep the fresh install figure without an update plan', async () => {
      const { sut, mocks } = setup();
      mocks.geocoderMirror.target.mockResolvedValue({ latest, manifest: catalog });
      mocks.geocoder.serving.mockReturnValue({
        ...serving,
        source: 'live',
        stamp: { ...stamp, buildDate: latest.latest, preset: GeocoderPreset.Standard },
      });
      mocks.geocoder.planUpdate.mockImplementation(({ local }) =>
        local ? { kind: 'current', disk } : { ...fresh, disk: { ...disk, total: 300 } },
      );
      const { presets } = await sut.getPresets({ updates: GeocoderUpdates.Mirror });
      expect(presets[1].updateBytes).toBe(300);
    });

    it('should list the catalog values in order without the hosted search POI tier', async () => {
      const { sut, mocks, config } = setup();
      mocks.geocoder.cachedManifest.mockResolvedValue({
        mirror: config.reverseGeocoding.geocoder.mirrorUrl,
        manifest: catalog,
      });
      const { axes } = await sut.getPresets({});
      expect(axes.region).toEqual([
        { value: 'planet', label: 'Planet' },
        { value: 'europe', label: 'Europe' },
      ]);
      expect(axes.poiTier).toEqual([{ value: 'none', label: 'None' }]);
      expect(axes.quality).toEqual([{ value: 'simplified', label: 'simplified', precisionMeters: 37.5 }]);
    });

    it('should pass the feature count of each region with a catalog value', async () => {
      const { sut, mocks, config } = setup();
      const counted = structuredClone(catalog);
      counted.axes.poi_tier.values = {
        major: { label: 'Major', count: 900, count_by_region: { planet: 900, europe: 300 } },
      } as never;
      mocks.geocoder.cachedManifest.mockResolvedValue({
        mirror: config.reverseGeocoding.geocoder.mirrorUrl,
        manifest: counted,
      });
      const { axes } = await sut.getPresets({});
      expect(axes.poiTier).toEqual([
        { value: 'major', label: 'Major', count: 900, countByRegion: { planet: 900, europe: 300 } },
      ]);
    });

    it('should list no values for an axis the catalog does not publish', async () => {
      const { sut, mocks, config } = setup();
      const { names: _, ...axes } = catalog.axes;
      mocks.geocoder.cachedManifest.mockResolvedValue({
        mirror: config.reverseGeocoding.geocoder.mirrorUrl,
        manifest: { ...catalog, axes } as DatasetManifest,
      });
      const result = await sut.getPresets({});
      expect(result.axes.names).toEqual([]);
      expect(result.axes.region).toHaveLength(2);
      expect(result.presets).toHaveLength(Object.values(GeocoderPreset).length);
    });

    it('should map the catalog constraints to Immich option names', async () => {
      const { sut, mocks, config } = setup();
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
      const { constraints } = await sut.getPresets({});
      expect(constraints).toEqual([
        { when: { poiTier: 'landmarks' }, requires: { mode: 'admin-minimal' } },
        { when: { water: 'all-exact' }, requires: { quality: 'exact' } },
      ]);
    });

    it('should mark a preset the catalog does not publish for Immich as unavailable', async () => {
      const { sut, mocks, config } = setup();
      mocks.geocoder.cachedManifest.mockResolvedValue({
        mirror: config.reverseGeocoding.geocoder.mirrorUrl,
        manifest: {
          ...catalog,
          presets: catalog.presets.map((preset) => (preset.id === 'max' ? { ...preset, audience: 'host' } : preset)),
        },
      });
      const { presets } = await sut.getPresets({});
      expect(presets.at(-1)).toEqual(expect.objectContaining({ preset: GeocoderPreset.Max, available: false }));
      expect(presets.at(-1)).not.toHaveProperty('error');
    });

    it('should report a catalog that does not plan a fresh install', async () => {
      const { sut, mocks, config } = setup();
      mocks.geocoder.cachedManifest.mockResolvedValue({
        mirror: config.reverseGeocoding.geocoder.mirrorUrl,
        manifest: catalog,
      });
      mocks.geocoder.planUpdate.mockReturnValue({ kind: 'current', disk });
      const result = await sut.getPresets({});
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
      const { sut, mocks, config } = setup();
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
      const { presets } = await sut.getPresets({ poiTier: 'landmarks' });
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
});
