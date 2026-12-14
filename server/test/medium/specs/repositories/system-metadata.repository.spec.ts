import { Kysely } from 'kysely';
import { defaults } from 'src/dtos/config.dto.js';
import { GeocoderPreset, SystemMetadataKey } from 'src/enum.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { SystemMetadataRepository } from 'src/repositories/system-metadata.repository.js';
import { DB } from 'src/schema/index.js';
import { BaseService } from 'src/services/base.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { newUuid } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

const setup = () => {
  const { ctx } = newMediumService(BaseService, {
    database: defaultDatabase,
    real: [],
    mock: [LoggingRepository],
  });
  return { sut: ctx.get(SystemMetadataRepository) };
};

const newRequest = () => ({
  requestId: newUuid(),
  preset: GeocoderPreset.Cities,
  customize: defaults.reverseGeocoding.geocoder.customize,
  requestedAt: '2026-12-03T10:00:00.000Z',
});

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe(SystemMetadataRepository.name, () => {
  describe('deleteMatching', () => {
    it('should delete the value when it matches', async () => {
      const { sut } = setup();
      const request = newRequest();
      await sut.set(SystemMetadataKey.GeocodeRequest, request);

      await sut.deleteMatching(SystemMetadataKey.GeocodeRequest, { requestId: request.requestId });

      await expect(sut.get(SystemMetadataKey.GeocodeRequest)).resolves.toBeNull();
    });

    it('should keep a value saved since the one it was asked to delete', async () => {
      const { sut } = setup();
      const started = newRequest();
      const newer = newRequest();
      await sut.set(SystemMetadataKey.GeocodeRequest, newer);

      await sut.deleteMatching(SystemMetadataKey.GeocodeRequest, { requestId: started.requestId });

      await expect(sut.get(SystemMetadataKey.GeocodeRequest)).resolves.toEqual(newer);
    });
  });
});
