import { EXTENSION_NAMES } from 'src/constants.js';
import { DatabaseExtension, DatabaseLock, VectorIndex } from 'src/enum.js';
import { DatabaseService } from 'src/services/database.service.js';
import type { VectorExtension } from 'src/types.js';
import { envData, mockEnvData } from 'test/repositories/config.repository.mock.js';
import { ServiceMocks, newTestService } from 'test/utils.js';

describe(DatabaseService.name, () => {
  let sut: DatabaseService;
  let mocks: ServiceMocks;

  let extensionRange: string;
  let versionBelowRange: string;
  let minVersionInRange: string;
  let updateInRange: string;
  let versionAboveRange: string;

  beforeEach(() => {
    ({ sut, mocks } = newTestService(DatabaseService));

    extensionRange = '0.2.x';
    mocks.database.getVectorExtension.mockResolvedValue(DatabaseExtension.VectorChord);
    mocks.database.getExtensionVersionRange.mockReturnValue(extensionRange);
    mocks.database.getSchemaDrift.mockResolvedValue({
      items: [],
      asSql: () => [],
      asHuman: () => [],
    });

    versionBelowRange = '0.1.0';
    minVersionInRange = '0.2.0';
    updateInRange = '0.2.1';
    versionAboveRange = '0.3.0';
    mocks.database.getExtensionVersions.mockResolvedValue([
      {
        name: DatabaseExtension.VectorChord,
        installedVersion: null,
        availableVersion: minVersionInRange,
      },
    ]);
  });

  it('should work', () => {
    expect(sut).toBeDefined();
  });

  describe('onBootstrap', () => {
    it('should throw an error if PostgreSQL version is below minimum supported version', async () => {
      mocks.database.getPostgresVersion.mockResolvedValueOnce('13.10.0');

      await expect(sut.onBootstrap()).rejects.toThrow('Invalid PostgreSQL version. Found 13.10.0');

      expect(mocks.database.getPostgresVersion).toHaveBeenCalledTimes(1);
    });

    describe.each(<Array<{ extension: VectorExtension; extensionName: string }>>[
      { extension: DatabaseExtension.Vector, extensionName: EXTENSION_NAMES[DatabaseExtension.Vector] },
      { extension: DatabaseExtension.VectorChord, extensionName: EXTENSION_NAMES[DatabaseExtension.VectorChord] },
    ])('should work with $extensionName', ({ extension, extensionName }) => {
      beforeEach(() => {
        mocks.database.getExtensionVersions.mockResolvedValue([
          {
            name: extension,
            installedVersion: minVersionInRange,
            availableVersion: minVersionInRange,
          },
        ]);
        mocks.database.getVectorExtension.mockResolvedValue(extension);
        mocks.config.getEnv.mockReturnValue(
          mockEnvData({ database: { ...envData.database, vectorExtension: extension } }),
        );
      });

      it(`should start up successfully with ${extension}`, async () => {
        mocks.database.getPostgresVersion.mockResolvedValue('14.0.0');
        mocks.database.getExtensionVersions.mockResolvedValue([
          {
            name: extension,
            installedVersion: null,
            availableVersion: minVersionInRange,
          },
        ]);

        await expect(sut.onBootstrap()).resolves.toBeUndefined();

        expect(mocks.database.getPostgresVersion).toHaveBeenCalled();
        expect(mocks.database.createExtension).toHaveBeenCalledWith(extension);
        expect(mocks.database.createExtension).toHaveBeenCalledTimes(1);
        expect(mocks.database.getExtensionVersions).toHaveBeenCalled();
        expect(mocks.database.runMigrations).toHaveBeenCalledTimes(1);
        expect(mocks.logger.fatal).not.toHaveBeenCalled();
      });

      it(`should throw an error if the ${extension} extension is not installed`, async () => {
        mocks.database.getExtensionVersions.mockResolvedValue([]);
        const message = `The ${extensionName} extension is not available in this Postgres instance.
    If using a container image, ensure the image has the extension installed.`;
        await expect(sut.onBootstrap()).rejects.toThrow(message);

        expect(mocks.database.createExtension).not.toHaveBeenCalled();
        expect(mocks.database.runMigrations).not.toHaveBeenCalled();
      });

      it(`should throw an error if the ${extension} extension version is below minimum supported version`, async () => {
        mocks.database.getExtensionVersions.mockResolvedValue([
          {
            name: extension,
            installedVersion: versionBelowRange,
            availableVersion: versionBelowRange,
          },
        ]);

        await expect(sut.onBootstrap()).rejects.toThrow(
          `The ${extensionName} extension version is ${versionBelowRange}, but Immich only supports ${extensionRange}`,
        );

        expect(mocks.database.runMigrations).not.toHaveBeenCalled();
      });

      it(`should throw an error if ${extension} extension version is a nightly`, async () => {
        mocks.database.getExtensionVersions.mockResolvedValue([
          {
            name: extension,
            installedVersion: '0.0.0',
            availableVersion: '0.0.0',
          },
        ]);

        await expect(sut.onBootstrap()).rejects.toThrow(
          `The ${extensionName} extension version is 0.0.0, which means it is a nightly release.`,
        );

        expect(mocks.database.createExtension).not.toHaveBeenCalled();
        expect(mocks.database.updateVectorExtension).not.toHaveBeenCalled();
        expect(mocks.database.runMigrations).not.toHaveBeenCalled();
      });

      it(`should do in-range update for ${extension} extension`, async () => {
        mocks.database.getExtensionVersions.mockResolvedValue([
          {
            name: extension,
            availableVersion: updateInRange,
            installedVersion: minVersionInRange,
          },
        ]);

        await expect(sut.onBootstrap()).resolves.toBeUndefined();

        expect(mocks.database.updateVectorExtension).toHaveBeenCalledWith(extension, updateInRange);
        expect(mocks.database.updateVectorExtension).toHaveBeenCalledTimes(1);
        expect(mocks.database.getExtensionVersions).toHaveBeenCalled();
        expect(mocks.database.runMigrations).toHaveBeenCalledTimes(1);
        expect(mocks.logger.fatal).not.toHaveBeenCalled();
      });

      it(`should not upgrade ${extension} if same version`, async () => {
        mocks.database.getExtensionVersions.mockResolvedValue([
          {
            name: extension,
            availableVersion: minVersionInRange,
            installedVersion: minVersionInRange,
          },
        ]);

        await expect(sut.onBootstrap()).resolves.toBeUndefined();

        expect(mocks.database.updateVectorExtension).not.toHaveBeenCalled();
        expect(mocks.database.runMigrations).toHaveBeenCalledTimes(1);
        expect(mocks.logger.fatal).not.toHaveBeenCalled();
      });

      it(`should throw error if ${extension} available version is below range`, async () => {
        mocks.database.getExtensionVersions.mockResolvedValue([
          {
            name: extension,
            availableVersion: versionBelowRange,
            installedVersion: null,
          },
        ]);

        await expect(sut.onBootstrap()).rejects.toThrow();

        expect(mocks.database.createExtension).not.toHaveBeenCalled();
        expect(mocks.database.updateVectorExtension).not.toHaveBeenCalled();
        expect(mocks.database.runMigrations).not.toHaveBeenCalled();
        expect(mocks.logger.fatal).not.toHaveBeenCalled();
      });

      it(`should throw error if ${extension} available version is above range`, async () => {
        mocks.database.getExtensionVersions.mockResolvedValue([
          {
            name: extension,
            availableVersion: versionAboveRange,
            installedVersion: minVersionInRange,
          },
        ]);

        await expect(sut.onBootstrap()).rejects.toThrow();

        expect(mocks.database.createExtension).not.toHaveBeenCalled();
        expect(mocks.database.updateVectorExtension).not.toHaveBeenCalled();
        expect(mocks.database.runMigrations).not.toHaveBeenCalled();
        expect(mocks.logger.fatal).not.toHaveBeenCalled();
      });

      it('should throw error if available version is below installed version', async () => {
        mocks.database.getExtensionVersions.mockResolvedValue([
          {
            name: extension,
            availableVersion: minVersionInRange,
            installedVersion: updateInRange,
          },
        ]);

        await expect(sut.onBootstrap()).rejects.toThrow(
          `The database currently has ${extensionName} ${updateInRange} activated, but the Postgres instance only has ${minVersionInRange} available.`,
        );

        expect(mocks.database.updateVectorExtension).not.toHaveBeenCalled();
        expect(mocks.database.runMigrations).not.toHaveBeenCalled();
        expect(mocks.logger.fatal).not.toHaveBeenCalled();
      });

      it('should throw error if installed version is not in version range', async () => {
        mocks.database.getExtensionVersions.mockResolvedValue([
          {
            name: extension,
            availableVersion: minVersionInRange,
            installedVersion: versionAboveRange,
          },
        ]);

        await expect(sut.onBootstrap()).rejects.toThrow(
          `The ${extensionName} extension version is ${versionAboveRange}, but Immich only supports`,
        );

        expect(mocks.database.updateVectorExtension).not.toHaveBeenCalled();
        expect(mocks.database.runMigrations).not.toHaveBeenCalled();
        expect(mocks.logger.fatal).not.toHaveBeenCalled();
      });

      it(`should raise error if ${extension} extension upgrade failed`, async () => {
        mocks.database.getExtensionVersions.mockResolvedValue([
          {
            name: extension,
            availableVersion: updateInRange,
            installedVersion: minVersionInRange,
          },
        ]);
        mocks.database.updateVectorExtension.mockRejectedValue(new Error('Failed to update extension'));

        await expect(sut.onBootstrap()).rejects.toThrow('Failed to update extension');

        expect(mocks.logger.warn.mock.calls).toEqual(
          expect.arrayContaining([
            expect.arrayContaining([
              expect.stringContaining(`The ${extensionName} extension can be updated to ${updateInRange}.`),
            ]),
          ]),
        );
        expect(mocks.logger.fatal).not.toHaveBeenCalled();
        expect(mocks.database.updateVectorExtension).toHaveBeenCalledWith(extension, updateInRange);
        expect(mocks.database.runMigrations).not.toHaveBeenCalled();
      });

      it(`should reindex ${extension} indices if needed`, async () => {
        await expect(sut.onBootstrap()).resolves.toBeUndefined();

        expect(mocks.database.reindexVectorsIfNeeded).toHaveBeenCalledExactlyOnceWith([
          VectorIndex.Clip,
          VectorIndex.Face,
        ]);
        expect(mocks.database.reindexVectorsIfNeeded).toHaveBeenCalledTimes(1);
        expect(mocks.database.runMigrations).toHaveBeenCalledTimes(1);
        expect(mocks.logger.fatal).not.toHaveBeenCalled();
      });

      it(`should throw an error if reindexing fails`, async () => {
        mocks.database.reindexVectorsIfNeeded.mockRejectedValue(new Error('Error reindexing'));

        await expect(sut.onBootstrap()).rejects.toBeDefined();

        expect(mocks.database.reindexVectorsIfNeeded).toHaveBeenCalledExactlyOnceWith([
          VectorIndex.Clip,
          VectorIndex.Face,
        ]);
        expect(mocks.database.runMigrations).not.toHaveBeenCalled();
        expect(mocks.logger.fatal).not.toHaveBeenCalled();
        expect(mocks.logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('Could not run vector reindexing checks.'),
        );
      });
    });

    it('should skip migrations if DB_SKIP_MIGRATIONS=true', async () => {
      mocks.config.getEnv.mockReturnValue(mockEnvData({ database: { ...envData.database, skipMigrations: true } }));

      await expect(sut.onBootstrap()).resolves.toBeUndefined();

      expect(mocks.database.runMigrations).not.toHaveBeenCalled();
    });

    it('should check for schema drift only while holding the geodata import lock', async () => {
      const heldLocks = new Set<DatabaseLock>();
      let locksDuringDriftCheck = new Set<DatabaseLock>();
      mocks.database.withLock.mockImplementation(async (lock, fn) => {
        heldLocks.add(lock);
        try {
          return await fn();
        } finally {
          heldLocks.delete(lock);
        }
      });
      mocks.database.getSchemaDrift.mockImplementation(() => {
        locksDuringDriftCheck = new Set(heldLocks);
        return Promise.resolve({ items: [], asSql: () => [], asHuman: () => [] });
      });

      await sut.onBootstrap();

      expect(locksDuringDriftCheck).toContain(DatabaseLock.GeodataImport);
    });

    it(`should throw error if extension could not be created`, async () => {
      mocks.database.createExtension.mockRejectedValue(new Error('Failed to create extension'));

      await expect(sut.onBootstrap()).rejects.toThrow('Failed to create extension');

      expect(mocks.logger.fatal).toHaveBeenCalledTimes(1);
      expect(mocks.logger.fatal.mock.calls[0][0]).toContain('CREATE EXTENSION IF NOT EXISTS vchord CASCADE');
      expect(mocks.database.createExtension).toHaveBeenCalledTimes(1);
      expect(mocks.database.updateVectorExtension).not.toHaveBeenCalled();
      expect(mocks.database.runMigrations).not.toHaveBeenCalled();
    });

    it(`should drop unused extension`, async () => {
      mocks.config.getEnv.mockReturnValue(
        mockEnvData({ database: { ...envData.database, vectorExtension: DatabaseExtension.Vector } }),
      );
      mocks.database.getVectorExtension.mockResolvedValue(DatabaseExtension.Vector);
      mocks.database.getExtensionVersions.mockResolvedValue([
        {
          name: DatabaseExtension.Vector,
          installedVersion: minVersionInRange,
          availableVersion: minVersionInRange,
        },
        {
          name: DatabaseExtension.VectorChord,
          installedVersion: minVersionInRange,
          availableVersion: minVersionInRange,
        },
      ]);

      await expect(sut.onBootstrap()).resolves.toBeUndefined();

      expect(mocks.database.dropExtension).toHaveBeenCalledExactlyOnceWith(DatabaseExtension.VectorChord);
    });

    it(`should warn if unused extension could not be dropped`, async () => {
      mocks.config.getEnv.mockReturnValue(
        mockEnvData({ database: { ...envData.database, vectorExtension: DatabaseExtension.Vector } }),
      );
      mocks.database.getVectorExtension.mockResolvedValue(DatabaseExtension.Vector);
      mocks.database.getExtensionVersions.mockResolvedValue([
        {
          name: DatabaseExtension.Vector,
          installedVersion: minVersionInRange,
          availableVersion: minVersionInRange,
        },
        {
          name: DatabaseExtension.VectorChord,
          installedVersion: minVersionInRange,
          availableVersion: minVersionInRange,
        },
      ]);
      mocks.database.dropExtension.mockRejectedValue(new Error('Failed to drop extension'));

      await expect(sut.onBootstrap()).resolves.toBeUndefined();

      expect(mocks.database.dropExtension).toHaveBeenCalledExactlyOnceWith(DatabaseExtension.VectorChord);
      expect(mocks.logger.warn).toHaveBeenCalledTimes(1);
      expect(mocks.logger.warn.mock.calls[0][0]).toContain('DROP EXTENSION vchord');
    });

    it(`should not try to drop pgvector when using vectorchord`, async () => {
      mocks.database.getExtensionVersions.mockResolvedValue([
        {
          name: DatabaseExtension.Vector,
          installedVersion: minVersionInRange,
          availableVersion: minVersionInRange,
        },
        {
          name: DatabaseExtension.VectorChord,
          installedVersion: minVersionInRange,
          availableVersion: minVersionInRange,
        },
      ]);
      mocks.database.dropExtension.mockRejectedValue(new Error('Failed to drop extension'));

      await expect(sut.onBootstrap()).resolves.toBeUndefined();

      expect(mocks.database.dropExtension).not.toHaveBeenCalled();
    });
  });
});
