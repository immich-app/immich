import { geocoder } from '@immich/native-core';
import { fork, type ChildProcess } from 'node:child_process';
import { link, mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { GEOCODER_LINK_PROBE_STALE_AGE } from 'src/constants.js';
import { defaults } from 'src/dtos/config.dto.js';
import type { DatasetManifest } from 'src/repositories/geocoder-mirror.repository.js';
import { GeocoderRepository } from 'src/repositories/geocoder.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { ProcessRepository } from 'src/repositories/process.repository.js';
import { GeocoderService } from 'src/services/geocoder.service.js';
import { newTestService } from 'test/utils.js';

vi.mock(import('node:fs/promises'), async (importOriginal) => {
  const fs = await importOriginal();
  return { ...fs, link: vi.fn(fs.link), writeFile: vi.fn(fs.writeFile) };
});

vi.mock(import('@immich/native-core'), async (importOriginal) => {
  const addon = await importOriginal();
  return { ...addon, geocoder: { ...addon.geocoder, open: vi.fn() } };
});

const placeReader = (searchEngine: geocoder.DatasetInfo['searchEngine']) => {
  const handle = {
    reverse: vi.fn().mockResolvedValue({ city: 'Paris' }),
    info: vi.fn().mockReturnValue({ searchEngine }),
    openPlaceSearch: vi.fn().mockResolvedValue('current'),
    searchPlaces: vi.fn().mockResolvedValue('[]'),
    close: vi.fn().mockResolvedValue(undefined),
  };
  vi.mocked(geocoder.open).mockResolvedValueOnce(handle as unknown as geocoder.Geocoder);
  return handle;
};

const probes = async (folder: string) => {
  const entries = await readdir(folder);
  return entries.filter((entry) => entry.startsWith('.link-probe')).toSorted();
};

describe(GeocoderRepository.name, () => {
  let service: GeocoderService;
  let root: string;
  let processes: ProcessRepository;
  let logger: LoggingRepository;
  let datasets: GeocoderRepository;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'geocoder-'));
    processes = new ProcessRepository();
    logger = LoggingRepository.create();
    datasets = new GeocoderRepository(processes, logger);
    service = newTestService(GeocoderService, { geocoder: datasets }).sut;
  });

  afterEach(async () => {
    await datasets.close();
    await rm(root, { recursive: true, force: true });
  });

  it('judges a link probe by the local time in its name, not by a file server clock that runs behind', async () => {
    const now = Date.now();
    const old = now - GEOCODER_LINK_PROBE_STALE_AGE - 1000;
    const [stale, staleSource, running] = [
      `.link-probe-${old}-a`,
      `.link-probe-${old}-a.source`,
      `.link-probe-${now}-b.source`,
    ];
    for (const name of [stale, staleSource, running]) {
      await writeFile(join(root, name), '');
    }
    const skewed = new Date(old);
    await utimes(join(root, running), skewed, skewed);
    await datasets.init(root);
    expect(await probes(root)).toEqual([running]);
  });

  it('names each link probe after the local time it starts', async () => {
    vi.mocked(writeFile).mockClear();
    const before = Date.now();
    await expect(datasets.canLink(root)).resolves.toBe(true);
    const [written] = vi.mocked(writeFile).mock.calls.map(([path]) => basename(String(path)));
    const started = Number(/^\.link-probe-(\d+)-/.exec(written)?.[1]);
    expect(started).toBeGreaterThanOrEqual(before);
    expect(started).toBeLessThanOrEqual(Date.now());
  });

  it('still links a probe when the dataset folder is swept between its two steps', async () => {
    const original = vi.mocked(writeFile).getMockImplementation()!;
    vi.mocked(writeFile).mockImplementationOnce(async (...args) => {
      await original(...args);
      await datasets.init(root);
    });
    await expect(datasets.canLink(root)).resolves.toBe(true);
    expect(await probes(root)).toEqual([]);
  });

  it('answers for a dataset folder that does not exist yet as for an empty one, without creating it', async () => {
    const empty = join(root, 'empty');
    await mkdir(empty);
    const missing = join(root, 'volume', 'datasets');
    vi.mocked(writeFile).mockClear();
    vi.mocked(link).mockClear();
    await expect(datasets.canLink(missing)).resolves.toBe(await datasets.canLink(empty));
    await expect(datasets.canLink(missing)).resolves.toBe(true);
    await expect(readdir(join(root, 'volume'))).rejects.toThrow('ENOENT');
    const written = [
      ...vi.mocked(writeFile).mock.calls.map(([path]) => String(path)),
      ...vi.mocked(link).mock.calls.map(([, path]) => String(path)),
    ];
    expect(written.every((path) => [root, empty].includes(dirname(path)))).toBe(true);
    expect(await probes(root)).toEqual([]);
  });

  it('sweeps stale link probes from the parent folders once the dataset folder exists', async () => {
    const volume = join(root, 'volume', 'datasets');
    const stale = `.link-probe-${Date.now() - GEOCODER_LINK_PROBE_STALE_AGE - 1000}-a.source`;
    const running = `.link-probe-${Date.now()}-b.source`;
    for (const name of [stale, running]) {
      await writeFile(join(root, name), '');
    }
    await datasets.init(volume);
    expect(await probes(root)).toEqual([running]);
  });

  const placeSearchOptions = { lang: 'en-GB', lat: 0, lon: -108, zoom: 0 };
  const seed = () => join(root, 'seed');
  const paths = () => ({ root, seed: seed() });
  const seedSearch = () => join(root, 'seed-search');

  const writeSeed = async () => {
    await mkdir(seed());
    await writeFile(
      join(seed(), '.generation.json'),
      JSON.stringify({
        buildDate: '2026-12-02',
        buildVersion: 1,
        patchVersion: 1,
        preset: 'cities',
        selection: { region: 'test' },
        files: {},
      }),
    );
  };

  it.each(['v2', 'v3'] as const)('passes supported options to the %s search engine', async (engine) => {
    await writeSeed();
    const handle = placeReader(engine);
    await datasets.openSeed(paths());

    await expect(datasets.searchPlaces('Fixture', placeSearchOptions)).resolves.toEqual([]);
    expect(datasets.hasPlaceSearch()).toBe(true);
    expect(handle.openPlaceSearch).toHaveBeenCalledExactlyOnceWith({ build: 'never', indexDir: seedSearch() });
    expect(handle.searchPlaces).toHaveBeenCalledExactlyOnceWith(
      'Fixture',
      20,
      engine === 'v3' ? placeSearchOptions : undefined,
    );
  });

  it('reads the seed stamp and its disk size from one stamp file', async () => {
    await mkdir(seed());
    const stamp = { buildDate: '2026-12-02', buildVersion: 1, patchVersion: 1, preset: 'cities', selection: {} };
    const files = { 'admin_cells.bin': { size: 200 }, 'search/core.ent': { size: 1 } };
    await writeFile(join(seed(), '.generation.json'), JSON.stringify({ ...stamp, files }));

    await expect(datasets.seedInfo(seed(), root)).resolves.toEqual({ stamp: { ...stamp, files }, bytes: 201 });
    await expect(datasets.seedInfo(join(root, 'missing'), root)).resolves.toBeNull();
  });

  it.each(['bundled', 'live'])(
    'answers reverse lookups while the %s search footprint is being measured',
    async (source) => {
      await writeSeed();
      await datasets.init(root);
      const live = join(root, 'generations', 'latest');
      await mkdir(live);
      await writeFile(join(live, '.generation.json'), await readFile(join(seed(), '.generation.json')));
      placeReader('v3');
      const measurement = Promise.withResolvers<number | null>();
      const measure = vi.spyOn(datasets, 'indexBytes').mockReturnValue(measurement.promise);
      const opening = source === 'bundled' ? datasets.openSeed(paths()) : datasets.openLive(root, 'latest');
      let opened = false;
      void opening.then(() => {
        opened = true;
      });
      try {
        await vi.waitFor(() => expect(measure).toHaveBeenCalled());
        await vi.waitFor(() => expect(opened).toBe(true));
        await expect(datasets.reverse(48, 2)).resolves.toMatchObject({ answer: { city: 'Paris' } });
      } finally {
        measurement.resolve(null);
        await opening;
      }
    },
  );

  it('serves reverse lookups and stamped seed figures when the external index cannot be measured', async () => {
    await writeSeed();
    const file = join(seed(), '.generation.json');
    const stamp = JSON.parse(await readFile(file, 'utf8'));
    stamp.files = { 'admin.bin': { size: 125 }, 'search/places.fst': { size: 56 } };
    await writeFile(file, JSON.stringify(stamp));
    const denied = Object.assign(new Error('Permission denied'), { code: 'EACCES' });
    vi.spyOn(datasets, 'indexBytes').mockImplementation((dir) =>
      dir === seedSearch() ? Promise.reject(denied) : Promise.resolve(null),
    );
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const handle = placeReader('v3');
    handle.openPlaceSearch.mockRejectedValue(denied);
    await datasets.openSeed(paths());
    await expect(datasets.reverse(48, 2)).resolves.toMatchObject({ answer: { city: 'Paris' } });
    expect(datasets.serving()?.bytes).toBe(181);
    await expect(datasets.seedInfo(seed(), root)).resolves.toMatchObject({ bytes: 181 });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(seedSearch()));
  });

  it.each([true, false])(
    'reports the same full footprint for the seed and its serving reader (shipped index %s)',
    async (shipped) => {
      await writeSeed();
      const stampPath = join(seed(), '.generation.json');
      const stamp = JSON.parse(await readFile(stampPath, 'utf8'));
      stamp.files = { 'admin.bin': { size: 125 }, ...(shipped && { 'search/places.fst': { size: 56 } }) };
      await writeFile(stampPath, JSON.stringify(stamp));
      const dir = shipped ? join(seed(), 'search') : seedSearch();
      await mkdir(dir);
      await writeFile(join(dir, 'places.fst'), Buffer.alloc(56));
      placeReader('v3');
      await datasets.openSeed(paths());
      await vi.waitFor(() => expect(datasets.serving()).toMatchObject({ bytes: 181, dataBytes: 125 }));
      const info = await datasets.seedInfo(seed(), root);
      expect(info?.bytes).toBe(181);
    },
  );

  it('uses the writable index if the shipped index cannot open', async () => {
    await writeSeed();
    await mkdir(join(seed(), 'search'));
    await mkdir(seedSearch());
    await writeFile(join(seedSearch(), 'places.fst'), Buffer.alloc(56));
    const handle = placeReader('v3');
    handle.openPlaceSearch.mockRejectedValueOnce(new Error('incomplete index'));
    vi.spyOn(logger, 'warn').mockImplementation(() => {});
    await datasets.openSeed(paths());
    expect(handle.openPlaceSearch).toHaveBeenLastCalledWith({ build: 'never', indexDir: seedSearch() });
    const info = await datasets.seedInfo(seed(), root);
    expect(info?.bytes).toBe(56);
  });

  it('uses published search file sizes before the seed index is built', async () => {
    await writeSeed();
    const manifest = { search_index: { dir: 'search', files: ['places.fst'] } } as DatasetManifest;
    vi.spyOn(datasets, 'resolve').mockReturnValue({
      files: { 'search/places.fst': { source: 'test/search/places.fst', size: 56, sha256: 'hash' } },
      objects: [],
    });
    const info = await datasets.seedInfo(seed(), root, manifest);
    expect(info?.bytes).toBe(56);
  });

  it('lists the credits of the serving dataset', async () => {
    await writeSeed();
    const handle = placeReader('v2');
    const credits = [
      { id: 'osm', text: '© OpenStreetMap contributors', url: 'https://osm.org/copyright', licence: 'ODbL' },
    ];
    Object.assign(handle, { credits: vi.fn().mockReturnValue(credits) });

    expect(datasets.credits()).toEqual([]);
    await datasets.openSeed(paths());

    expect(datasets.credits()).toEqual(credits);
  });

  it('reports unavailable search before a reader is ready', async () => {
    await expect(datasets.searchPlaces('Fixture', placeSearchOptions)).resolves.toBeNull();
    expect(datasets.hasPlaceSearch()).toBe(false);
  });

  it.each([
    { engine: 'v2', reason: 'search: No such file or directory (os error 2)' },
    { engine: 'mixed', reason: 'The installed regions ship different place search engines' },
  ] as const)('finds no places if opening the $engine index fails', async ({ engine, reason }) => {
    await writeSeed();
    await datasets.init(root);
    await mkdir(join(root, 'generations', 'latest'));
    await writeFile(
      join(root, 'generations', 'latest', '.generation.json'),
      await readFile(join(seed(), '.generation.json')),
    );
    const handle = placeReader(engine);
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    handle.openPlaceSearch.mockRejectedValue(new Error(reason));
    await datasets.openLive(root, 'latest');

    expect(datasets.serving()?.name).toBe('latest');
    await expect(datasets.searchPlaces('Fixture', placeSearchOptions)).resolves.toEqual([]);
    expect(datasets.hasPlaceSearch()).toBe(false);
    expect(handle.searchPlaces).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(reason));
  });

  it('serves the seed before its place search index opens, and logs a missing index at debug level', async () => {
    await writeSeed();
    const handle = placeReader('v3');
    const search = Promise.withResolvers<string>();
    handle.openPlaceSearch.mockReturnValueOnce(search.promise);
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const debug = vi.spyOn(logger, 'debug').mockImplementation(() => {});
    const opening = datasets.openSeed(paths());
    await vi.waitFor(() => expect(handle.openPlaceSearch).toHaveBeenCalledOnce());
    expect(datasets.serving()?.name).toBe('bundled-2026-12-02');
    expect(datasets.hasPlaceSearch()).toBe(false);
    search.reject(new Error('missing search index'));
    await opening;
    expect(datasets.hasPlaceSearch()).toBe(false);
    expect(debug).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('missing search index'));
    expect(warn).not.toHaveBeenCalled();
  });

  it('builds the seed index at background priority into the seed-search directory', async () => {
    await writeSeed();
    const handle = placeReader('v3');
    handle.openPlaceSearch.mockRejectedValueOnce(new Error('missing search index'));
    vi.spyOn(logger, 'debug').mockImplementation(() => {});
    await expect(datasets.buildSeedSearch()).resolves.toBe(false);
    await datasets.openSeed(paths());
    expect(datasets.hasPlaceSearch()).toBe(false);

    await expect(datasets.buildSeedSearch()).resolves.toBe(true);
    expect(handle.openPlaceSearch).toHaveBeenLastCalledWith({
      build: 'ifStale',
      indexDir: seedSearch(),
      background: true,
    });
    expect(datasets.hasPlaceSearch()).toBe(true);
    await expect(datasets.buildSeedSearch()).resolves.toBe(true);
    expect(handle.openPlaceSearch).toHaveBeenCalledTimes(2);
  });

  it('leaves a reader that replaced the seed during its index build alone', async () => {
    await writeSeed();
    const bundled = placeReader('v3');
    bundled.openPlaceSearch.mockRejectedValueOnce(new Error('missing search index'));
    vi.spyOn(logger, 'debug').mockImplementation(() => {});
    await datasets.openSeed(paths());
    const build = Promise.withResolvers<string>();
    bundled.openPlaceSearch.mockReturnValueOnce(build.promise);
    const building = datasets.buildSeedSearch();

    await datasets.init(root);
    await mkdir(join(root, 'generations', 'latest'));
    await writeFile(
      join(root, 'generations', 'latest', '.generation.json'),
      await readFile(join(seed(), '.generation.json')),
    );
    const live = placeReader('v3');
    live.openPlaceSearch.mockRejectedValueOnce(new Error('no index'));
    vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const swap = datasets.openLive(root, 'latest');
    await vi.waitFor(() => expect(datasets.serving()?.name).toBe('latest'));
    build.resolve('built');
    await building;
    await swap;
    expect(datasets.hasPlaceSearch()).toBe(false);
  });

  it('builds no seed index for a live generation', async () => {
    await writeSeed();
    await datasets.init(root);
    await mkdir(join(root, 'generations', 'latest'));
    await writeFile(
      join(root, 'generations', 'latest', '.generation.json'),
      await readFile(join(seed(), '.generation.json')),
    );
    const live = placeReader('v3');
    live.openPlaceSearch.mockRejectedValueOnce(new Error('no index'));
    vi.spyOn(logger, 'warn').mockImplementation(() => {});
    await datasets.openLive(root, 'latest');
    await expect(datasets.buildSeedSearch()).resolves.toBe(false);
    await datasets.reopenSeedSearch();
    expect(live.openPlaceSearch).toHaveBeenCalledOnce();
  });

  it('reopens the seed index after another worker built it, without waiting on a running build', async () => {
    await writeSeed();
    const handle = placeReader('v3');
    vi.spyOn(logger, 'debug').mockImplementation(() => {});
    handle.openPlaceSearch.mockRejectedValueOnce(new Error('missing search index'));
    await datasets.openSeed(paths());
    handle.openPlaceSearch.mockRejectedValueOnce(new Error(`search index is being built at ${seedSearch()}`));
    await datasets.reopenSeedSearch();
    expect(datasets.hasPlaceSearch()).toBe(false);

    await datasets.reopenSeedSearch();
    expect(handle.openPlaceSearch).toHaveBeenLastCalledWith({ build: 'never', indexDir: seedSearch() });
    expect(datasets.hasPlaceSearch()).toBe(true);
    await datasets.reopenSeedSearch();
    expect(handle.openPlaceSearch).toHaveBeenCalledTimes(3);
  });

  it('sizes an index directory and reads when the current generation was published', async () => {
    await expect(datasets.indexBytes(seedSearch())).resolves.toBeNull();
    await mkdir(join(seedSearch(), 'planet'), { recursive: true });
    await writeFile(join(seedSearch(), 'search_meta.json'), '{}');
    await writeFile(join(seedSearch(), 'planet', 'core.ent'), 'abcd');
    await expect(datasets.indexBytes(seedSearch())).resolves.toBe(6);
    await writeFile(join(root, 'current'), 'latest');
    await utimes(join(root, 'current'), 1000, 1000);
    await expect(datasets.currentSince(root)).resolves.toBe(1_000_000);
  });

  it('searches the new reader while the previous reader closes', async () => {
    await writeSeed();
    const bundled = placeReader('v2');
    const closed = Promise.withResolvers<void>();
    await datasets.openSeed(paths());
    await datasets.init(root);
    await mkdir(join(root, 'generations', 'updated'));
    await writeFile(
      join(root, 'generations', 'updated', '.generation.json'),
      await readFile(join(seed(), '.generation.json')),
    );
    const live = placeReader('v3');
    live.searchPlaces.mockResolvedValue('[{"name":"Fixture Junction"}]');

    const closing = Promise.withResolvers<void>();
    bundled.close.mockImplementationOnce(() => {
      closing.resolve();
      return closed.promise;
    });
    const swap = datasets.openLive(root, 'updated');
    await closing.promise;
    try {
      await expect(datasets.searchPlaces('Fixture', placeSearchOptions)).resolves.toEqual([
        { name: 'Fixture Junction' },
      ]);
      expect(live.searchPlaces).toHaveBeenCalledExactlyOnceWith('Fixture', 20, placeSearchOptions);
    } finally {
      closed.resolve();
      await swap;
    }
  });

  it('prefers live, can serve the selected seed offline and reopens the pointer when the mirror returns', async () => {
    const live = join(root, 'generations', 'latest');
    const seed = join(root, 'seed');
    const selection = {
      region: 'planet',
      mode: 'admin-minimal',
      quality: 'simplified',
      poi_tier: 'none',
      water: 'none',
      names: 'en',
    };
    const stamp = { buildDate: '2026-12-01', buildVersion: 1, patchVersion: 1, preset: 'cities', selection, files: {} };
    const close = vi.fn().mockResolvedValue(undefined);
    vi.mocked(geocoder.open).mockResolvedValue({
      close,
      reverse: vi.fn().mockResolvedValue({ city: 'Paris' }),
      info: vi.fn().mockReturnValue({ searchEngine: 'v2' }),
      openPlaceSearch: vi.fn().mockResolvedValue('current'),
    } as unknown as geocoder.Geocoder);
    await datasets.init(root);
    await mkdir(seed);
    await mkdir(live);
    await writeFile(join(seed, '.generation.json'), JSON.stringify(stamp));
    await writeFile(
      join(live, '.generation.json'),
      JSON.stringify({ ...stamp, selection: { ...selection, mode: 'full' } }),
    );
    await writeFile(join(root, 'current'), 'latest');
    await service['reloadReader']({ root, seed });
    expect(datasets.serving()?.path).toBe(live);
    await service['reloadReader']({ root, seed }, { config: defaults.reverseGeocoding.geocoder, selection });
    expect(datasets.serving()?.path).toBe(seed);
    await service['reloadReader']({ root, seed }, { config: defaults.reverseGeocoding.geocoder, selection });
    expect(close).toHaveBeenCalledOnce();
    await service['reloadReader']({ root, seed });
    expect(datasets.serving()?.path).toBe(live);
    await rm(join(root, 'current'));
    expect(await service['reloadReader']({ root, seed })).toContain('missing');
    expect(await service['sweepRetired'](root)).toEqual({ pending: true, freed: false });
    await expect(readFile(join(live, '.generation.json'))).resolves.toBeDefined();
    await writeFile(join(root, 'current'), 'latest');
    await service['reloadReader']({ root, seed });
    await writeFile(join(root, 'current'), '../interrupted');
    expect(await service['reloadReader']({ root, seed })).toContain('Invalid current');
    expect(datasets.serving()?.path).toBe(live);
    await writeFile(join(root, 'current'), 'latest');
    await service['reloadReader']({ root, seed }, undefined, 'latest');
    expect(datasets.serving()?.path).toBe(seed);
    await service['reloadReader']({ root, seed });
    expect(datasets.serving()?.path).toBe(seed);
    await datasets.close();
    await rm(join(seed, '.generation.json'));
    await expect(service['reloadReader']({ root, seed })).rejects.toThrow();
    expect(datasets.serving()).toBeNull();
    await mkdir(join(root, 'generations', 'repaired'));
    await writeFile(join(root, 'generations', 'repaired', '.generation.json'), JSON.stringify(stamp));
    await writeFile(join(root, 'current'), 'repaired');
    await service['reloadReader']({ root, seed });
    expect(datasets.serving()?.name).toBe('repaired');
  });

  it('preserves an unleased generation after the pointer is lost, even past the grace period', async () => {
    await datasets.init(root);
    await mkdir(join(root, 'generations', 'restored'));
    const marker = join(root, 'retired', 'restored');
    await writeFile(marker, 'recoverable');
    await utimes(marker, new Date(0), new Date(0));
    expect(await service['sweepRetired'](root)).toEqual({ pending: true, freed: false });
    await expect(readFile(marker, 'utf8')).resolves.toBe('recoverable');
  });

  it('bounds generations between publications on an unsafe mount', async () => {
    await datasets.init(root);
    vi.spyOn(datasets, 'disk').mockResolvedValue({ availableBytes: 1000, network: true, unsafeLocks: true });
    const dir = join(root, 'generations');
    for (const name of ['one', 'two', 'three', 'four']) {
      await service['retainedForPublish'](root, true);
      await mkdir(join(dir, name));
      await writeFile(join(root, 'current'), name);
      const generations = await readdir(dir);
      expect(generations.length).toBeLessThanOrEqual(2);
    }
    const remaining = await readdir(dir);
    expect(remaining.sort()).toEqual(['four', 'three']);
  });

  it('defers publication on an unsafe mount when a reader still uses the previous generation', async () => {
    await datasets.init(root);
    for (const name of ['old', 'current']) {
      await mkdir(join(root, 'generations', name));
    }
    await expect(service['retainedForPublish'](root, true)).rejects.toThrow('missing current');
    await writeFile(join(root, 'current'), 'current');
    const lease = await datasets['lock'](join(root, 'readers', 'old'), '-s');
    try {
      await expect(service['retainedForPublish'](root, true)).rejects.toThrow('still holds old');
      expect(await datasets.generations(root)).toHaveLength(2);
    } finally {
      await lease!.close();
    }
    expect(await service['retainedForPublish'](root, true)).toEqual(['current']);
    expect(await datasets.generations(root)).toEqual(['current']);
  });

  it('keeps the actual predecessor when an older generation has no retirement marker', async () => {
    await datasets.init(root);
    vi.spyOn(datasets, 'disk').mockResolvedValue({ availableBytes: 0, network: true, unsafeLocks: true });
    for (const name of ['old', 'previous', 'current']) {
      await mkdir(join(root, 'generations', name));
    }
    await writeFile(join(root, 'current'), 'current');
    await writeFile(join(root, 'retired', 'previous'), '');
    await utimes(join(root, 'retired', 'previous'), 2, 2);
    await utimes(join(root, 'generations', 'old'), 1, 1);
    await service['sweepRetired'](root);
    const remaining = await datasets.generations(root);
    expect(remaining.sort()).toEqual(['current', 'previous']);
  });

  it('treats a truncated manifest cache as a miss', async () => {
    await datasets.init(root);
    await writeFile(join(root, 'mirror-cache', 'manifest.json'), '{');
    expect(await datasets.cachedManifest(root)).toBeNull();
  });

  it('parses the cached manifest once per written version', async () => {
    await datasets.init(root);
    const manifest = { build: { date: '2026-12-02' }, components: {}, files: {} } as DatasetManifest;
    await datasets.cacheManifest(root, 'https://mirror', manifest);
    const first = await datasets.cachedManifest(root);
    expect(first).toEqual({ mirror: 'https://mirror', manifest });
    expect(await datasets.cachedManifest(root)).toBe(first);
    const next = { ...manifest, build: { date: '2026-12-03' } } as DatasetManifest;
    await datasets.cacheManifest(root, 'https://mirror', next);
    expect(await datasets.cachedManifest(root)).toEqual({ mirror: 'https://mirror', manifest: next });
  });

  it('kills and reaps an aborted patch child before releasing the dataset lock', async () => {
    const scratch = join(root, 'scratch');
    const script = join(root, 'patch.cjs');
    await writeFile(script, "process.send(process.env.TMPDIR); process.on('message', () => {});");
    const { promise: started, resolve } = Promise.withResolvers<ChildProcess>();
    vi.spyOn(processes, 'fork').mockImplementation((_module, args, options) => {
      const child = fork(script, args, options);
      child.once('message', () => resolve(child));
      return child;
    });
    const cancel = new AbortController();
    const result = datasets.withWriter(root, () => datasets.apply('base', 'patch', 'out', scratch, cancel.signal));
    const child = await started;
    expect(processes.fork).toHaveBeenCalledWith(
      expect.stringMatching(/workers\/geocoder-patch\.js$/),
      ['base', 'patch', 'out', scratch],
      expect.objectContaining({ env: expect.objectContaining({ TMPDIR: scratch }) }),
    );
    const nextWriter = datasets.withWriter(root, () => Promise.resolve(child.signalCode));
    cancel.abort();
    await expect(result).rejects.toThrow();
    expect(await nextWriter).toBe('SIGKILL');
  });

  it('keeps current and recently retired data and sweeps abandoned work', async () => {
    await datasets.withWriter(root, async () => {
      for (const name of ['current', 'recent', 'old']) {
        await mkdir(join(root, 'generations', name));
      }
      await writeFile(join(root, 'scratch', 'interrupted'), 'partial');
      await writeFile(join(root, 'current'), 'current\n');
      await writeFile(join(root, 'retired', 'old'), '');
      await utimes(join(root, 'retired', 'old'), new Date(0), new Date(0));
      const disk = vi
        .spyOn(datasets, 'disk')
        .mockResolvedValue({ availableBytes: 0, network: true, unsafeLocks: true });
      expect(await service['sweepRetired'](root)).toEqual({ pending: false, freed: true });
      const remaining = await datasets.generations(root);
      expect(remaining.sort()).toEqual(['current', 'recent']);
      disk.mockRestore();
      expect(await service['sweepRetired'](root)).toEqual({ pending: true, freed: false });
      expect(await datasets.leasedGenerations(root)).toEqual([]);
      await expect(readFile(join(root, 'retired', 'recent'))).resolves.toHaveLength(0);
      await expect(readFile(join(root, 'retired', 'old'))).rejects.toThrow('ENOENT');
      await expect(readFile(join(root, 'scratch', 'interrupted'))).rejects.toThrow('ENOENT');
      expect(await readFile(join(root, 'current'), 'utf8')).toBe('current\n');
    });
  });
});
