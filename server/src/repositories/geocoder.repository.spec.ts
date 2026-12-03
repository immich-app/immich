import { geocoder } from '@immich/native-core';
import { fork, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GeocoderRepository } from 'src/repositories/geocoder.repository.js';
import { ProcessRepository } from 'src/repositories/process.repository.js';

vi.mock(import('@immich/native-core'), async (importOriginal) => {
  const addon = await importOriginal();
  return { ...addon, geocoder: { ...addon.geocoder, open: vi.fn() } };
});

describe(GeocoderRepository.name, () => {
  let root: string;
  let processes: ProcessRepository;
  let datasets: GeocoderRepository;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'geocoder-'));
    processes = new ProcessRepository();
    datasets = new GeocoderRepository(processes);
  });

  afterEach(async () => {
    await datasets.close();
    await rm(root, { recursive: true, force: true });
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
    await datasets.reload({ root, seed });
    expect(datasets.serving()?.path).toBe(live);
    await datasets.reload({ root, seed }, selection);
    expect(datasets.serving()?.path).toBe(seed);
    await datasets.reload({ root, seed }, selection);
    expect(close).toHaveBeenCalledOnce();
    await datasets.reload({ root, seed });
    expect(datasets.serving()?.path).toBe(live);
    await rm(join(root, 'current'));
    expect(await datasets.reload({ root, seed })).toContain('missing');
    expect(await datasets.cleanup(root)).toBe(true);
    await expect(readFile(join(live, '.generation.json'))).resolves.toBeDefined();
    await writeFile(join(root, 'current'), 'latest');
    await datasets.reload({ root, seed });
    await writeFile(join(root, 'current'), '../interrupted');
    expect(await datasets.reload({ root, seed })).toContain('Invalid current');
    expect(datasets.serving()?.path).toBe(live);
    await writeFile(join(root, 'current'), 'latest');
    await datasets.reload({ root, seed }, undefined, 'latest');
    expect(datasets.serving()?.path).toBe(seed);
    await datasets.reload({ root, seed });
    expect(datasets.serving()?.path).toBe(seed);
    await datasets.close();
    await rm(join(seed, '.generation.json'));
    await expect(datasets.reload({ root, seed })).rejects.toThrow();
    expect(datasets.serving()).toBeNull();
    await mkdir(join(root, 'generations', 'repaired'));
    await writeFile(join(root, 'generations', 'repaired', '.generation.json'), JSON.stringify(stamp));
    await writeFile(join(root, 'current'), 'repaired');
    await datasets.reload({ root, seed });
    expect(datasets.serving()?.name).toBe('repaired');
  });

  it('preserves an unleased generation after the pointer is lost, even past the grace period', async () => {
    await datasets.init(root);
    await mkdir(join(root, 'generations', 'restored'));
    const marker = join(root, 'retired', 'restored');
    await writeFile(marker, 'recoverable');
    await utimes(marker, new Date(0), new Date(0));
    expect(await datasets.cleanup(root)).toBe(true);
    await expect(readFile(marker, 'utf8')).resolves.toBe('recoverable');
  });

  it('treats a truncated manifest cache as a miss', async () => {
    await datasets.init(root);
    await writeFile(join(root, 'mirror-cache', 'manifest.json'), '{');
    expect(await datasets.cachedManifest(root)).toBeNull();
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
      expect(await datasets.cleanup(root)).toBe(false);
      expect(await datasets.retained(root)).toContain('old');
      disk.mockRestore();
      expect(await datasets.cleanup(root)).toBe(true);
      expect(await datasets.retained(root)).toEqual([]);
      await expect(readFile(join(root, 'retired', 'recent'))).resolves.toHaveLength(0);
      await expect(readFile(join(root, 'retired', 'old'))).rejects.toThrow('ENOENT');
      await expect(readFile(join(root, 'scratch', 'interrupted'))).rejects.toThrow('ENOENT');
      expect(await readFile(join(root, 'current'), 'utf8')).toBe('current\n');
    });
  });
});
