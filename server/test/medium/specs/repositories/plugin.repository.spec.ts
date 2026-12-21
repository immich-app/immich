import { Kysely } from 'kysely';
import { WorkflowType } from 'src/enum.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { PluginRepository } from 'src/repositories/plugin.repository.js';
import { DB } from 'src/schema/index.js';
import { BaseService } from 'src/services/base.service.js';
import { newMediumService } from 'test/medium.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

const setup = () => {
  const { ctx } = newMediumService(BaseService, {
    database: defaultDatabase,
    real: [],
    mock: [LoggingRepository],
  });
  return { ctx, sut: ctx.get(PluginRepository) };
};

const newPlugin = (version: string) => ({
  enabled: true,
  name: 'test-plugin',
  title: 'Test Plugin',
  description: 'A test plugin',
  author: 'Test Author',
  version,
  templates: [],
  wasmBytes: Buffer.from(`wasm-${version}`),
  sha256hash: Buffer.from(`hash-${version}`),
});

const newMethod = (name: string) => ({
  name,
  title: name,
  description: name,
  types: [WorkflowType.AssetV1],
  schema: { type: 'object' as const, properties: {} },
});

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

afterEach(async () => {
  await defaultDatabase.deleteFrom('plugin').execute();
});

describe(PluginRepository.name, () => {
  describe('upsert', () => {
    it('should upgrade a plugin to a new version in place', async () => {
      const { sut } = setup();
      const original = await sut.upsert(newPlugin('1.0.0'), [newMethod('kept'), newMethod('removed')]);

      const upgraded = await sut.upsert(newPlugin('1.0.1'), [newMethod('kept'), newMethod('added')]);

      expect(upgraded.id).toBe(original.id);
      await expect(sut.getByName('test-plugin')).resolves.toMatchObject({ id: original.id, version: '1.0.1' });
      expect(upgraded.methods.map(({ name }) => name).toSorted()).toEqual(['added', 'kept']);
      expect(upgraded.methods.find(({ name }) => name === 'kept')?.id).toBe(
        original.methods.find(({ name }) => name === 'kept')?.id,
      );
    });
  });
});
