import type { Kysely } from 'kysely';
import { defaults } from 'src/dtos/config.dto.js';
import { SystemMetadataKey } from 'src/enum.js';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { DatabaseRepository } from 'src/repositories/database.repository.js';
import { GeocoderMirrorRepository } from 'src/repositories/geocoder-mirror.repository.js';
import { GeocoderRepository } from 'src/repositories/geocoder.repository.js';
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

it('preserves an audit failure across readers and clears it after a successful install', async () => {
  const writer = new SystemMetadataRepository(database);
  const reader = new SystemMetadataRepository(database);
  const key = SystemMetadataKey.GeocoderState;
  const failure = {
    lastCheck: new Date().toISOString(),
    phase: 'error' as const,
    error: 'integrity',
    badGeneration: 'retired',
  };
  expect(await reader.get(key)).toBeNull();
  await writer.set(key, failure);
  expect(await reader.get(key)).toEqual(failure);
  const ready = { phase: 'ready' as const, lastCheck: failure.lastCheck };
  await writer.set(key, ready);
  expect(await reader.get(key)).toEqual(ready);
});

it('persists a failed update from the worker for a separate status reader', async () => {
  const createService = () => {
    const service = newMediumService(GeocoderService, {
      database,
      real: [LoggingRepository, SystemMetadataRepository, DatabaseRepository],
      mock: [GeocoderRepository, GeocoderMirrorRepository, ConfigRepository],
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
  vi.spyOn(worker, 'getConfig').mockResolvedValue(config);
  const geocoder = ctx.getMock(GeocoderRepository);
  geocoder.withWriter.mockImplementation((_root, work) => work());
  geocoder.reload.mockResolvedValue(undefined);
  geocoder.serving.mockReturnValue(null);
  ctx.getMock(GeocoderMirrorRepository).target.mockRejectedValue(new Error('mirror offline'));
  await expect(worker.update({})).rejects.toThrow('mirror offline');

  const { sut: reader, ctx: readerCtx } = createService();
  vi.spyOn(reader, 'getConfig').mockResolvedValue(config);
  const disk = readerCtx.getMock(GeocoderRepository);
  disk.serving.mockReturnValue(null);
  disk.disk.mockResolvedValue({ availableBytes: 0, network: false });
  disk.cachedSelection.mockResolvedValue(null);
  disk.seedSelection.mockResolvedValue(null);
  expect(await reader.getStatus()).toMatchObject({
    lastCheck: expect.any(String),
    phase: 'error',
    error: 'Error: mirror offline',
    serving: null,
  });
});
