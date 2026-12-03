import { GeocoderUpdates } from 'src/enum.js';
import type { Kysely } from 'kysely';
import { defaults } from 'src/dtos/config.dto.js';
import { GeocoderPhase, SystemMetadataKey } from 'src/enum.js';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { DatabaseRepository } from 'src/repositories/database.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { GeocoderMirrorRepository, type DatasetManifest } from 'src/repositories/geocoder-mirror.repository.js';
import { GeocoderRepository } from 'src/repositories/geocoder.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { SystemMetadataRepository } from 'src/repositories/system-metadata.repository.js';
import type { DB } from 'src/schema/index.js';
import { GeocoderService } from 'src/services/geocoder.service.js';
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
  geocoder.reload.mockResolvedValue(undefined);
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
  expect(geocoder.reload).toHaveBeenCalledWith(expect.anything(), undefined, badGeneration);

  const { sut: reader, ctx: readerCtx } = createService();
  vi.spyOn(reader, 'getConfig').mockResolvedValue(config);
  const disk = readerCtx.getMock(GeocoderRepository);
  disk.serving.mockReturnValue(seed);
  disk.matchesStamp.mockReturnValue(true);
  disk.disk.mockResolvedValue({ availableBytes: 0, network: false });
  disk.cachedManifest.mockResolvedValue(null);
  disk.seedSelection.mockResolvedValue(null);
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
  geocoder.retained.mockResolvedValue([]);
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
