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

it('retains a quarantined generation across a failed repair and a separate status reader', async () => {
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
  const badGeneration = 'damaged';
  await new SystemMetadataRepository(database).set(SystemMetadataKey.GeocoderState, { badGeneration, phase: 'error' });
  geocoder.current.mockResolvedValue(badGeneration);
  await expect(worker.install({ repair: badGeneration })).rejects.toThrow('mirror offline');
  expect(geocoder.reload).toHaveBeenCalledWith(expect.anything(), undefined, badGeneration);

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
    badGeneration,
    serving: null,
  });
});
