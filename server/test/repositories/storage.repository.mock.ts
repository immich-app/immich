import { ChokidarOptions } from 'chokidar';
import { Mocked, vitest } from 'vitest';
import { StorageCore } from 'src/cores/storage.core.js';
import { StorageRepository, WatchEvents } from 'src/repositories/storage.repository.js';
import type { RepositoryInterface } from 'src/types.js';

interface MockWatcherOptions {
  items?: Array<{ event: 'change' | 'add' | 'unlink' | 'error'; value: string }>;
  close?: () => Promise<void>;
}

export const makeMockWatcher =
  ({ items, close }: MockWatcherOptions) =>
  (paths: string[], options: ChokidarOptions, events: Partial<WatchEvents>) => {
    events.onReady?.();
    for (const item of items ?? []) {
      switch (item.event) {
        case 'add': {
          events.onAdd?.(item.value);
          break;
        }
        case 'change': {
          events.onChange?.(item.value);
          break;
        }
        case 'unlink': {
          events.onUnlink?.(item.value);
          break;
        }
        case 'error': {
          events.onError?.(new Error(item.value));
          break;
        }
      }
    }

    if (close) {
      return () => close();
    }

    // eslint-disable-next-line unicorn/consistent-function-scoping
    return () => Promise.resolve();
  };

export const newStorageRepositoryMock = (): Mocked<RepositoryInterface<StorageRepository>> => {
  StorageCore.reset();
  StorageCore.setMediaLocation('/data');

  return {
    createZipStream: vitest.fn(),
    createPlainReadStream: vitest.fn(),
    createReadStream: vitest.fn(),
    createGzip: vitest.fn(),
    createGunzip: vitest.fn(),
    readFile: vitest.fn(),
    readJsonFile: vitest.fn() as Mocked<StorageRepository>['readJsonFile'],
    readdirWithTypes: vitest.fn(),
    createFile: vitest.fn(),
    createWriteStream: vitest.fn(),
    createOrOverwriteFile: vitest.fn(),
    existsSync: vitest.fn(),
    overwriteFile: vitest.fn(),
    open: vitest.fn().mockImplementation((file: string) => Promise.resolve({ path: file, [Symbol.dispose]: () => {} })),
    edit: vitest.fn().mockImplementation((file: string, edit: (path: string) => Promise<void>) => edit(file)),
    unlink: vitest.fn(),
    unlinkDir: vitest.fn().mockResolvedValue(true),
    removeEmptyDirs: vitest.fn(),
    checkFileExists: vitest.fn(),
    mkdirSync: vitest.fn(),
    checkDiskUsage: vitest.fn(),
    readdir: vitest.fn(),
    realpath: vitest.fn().mockImplementation((filepath: string) => Promise.resolve(filepath)),
    stat: vitest.fn(),
    createMatcher: vitest.fn().mockImplementation(StorageRepository.prototype.createMatcher),
    walk: vitest.fn().mockImplementation(async function* () {}),
    walkOrdered: vitest.fn().mockImplementation(async function* () {}),
    rename: vitest.fn(),
    copyFile: vitest.fn(),
    utimes: vitest.fn(),
    watch: vitest.fn().mockImplementation(makeMockWatcher({})),
    watchDir: vitest.fn().mockImplementation(() => ({ close: vitest.fn(), on: vitest.fn() })),
  };
};
