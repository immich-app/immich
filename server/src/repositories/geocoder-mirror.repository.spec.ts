import type { geocoder } from '@immich/native-core';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { zstdCompressSync } from 'node:zlib';
import { defaults } from 'src/dtos/config.dto.js';
import { GeocoderPreset } from 'src/enum.js';
import { GeocoderMirrorRepository, type DatasetManifest } from 'src/repositories/geocoder-mirror.repository.js';
import { GeocoderRepository } from 'src/repositories/geocoder.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { ProcessRepository } from 'src/repositories/process.repository.js';
import { GeocoderPresetService } from 'src/services/geocoder-preset.service.js';
import { assemblyCopyBytes, loadGeocoderChain } from 'src/utils/geocoder-dataset.js';
import { mockEnvData } from 'test/repositories/config.repository.mock.js';
import { newTestService } from 'test/utils.js';

const wanted = { region: 'test', mode: 'admin', quality: 'exact', poi_tier: 'none', water: 'none', names: 'en' };
const source = 'test/admin/places.bin';
const delta = 'test/admin/patch.gcpatch';
const hash = 'ab'.repeat(32);
const first = '2026-12-01';
const second = '2026-12-02';
const latest = '2026-12-03';
const GiB = 1024 ** 3;

describe(GeocoderMirrorRepository.name, () => {
  let root: string;
  let base: string;
  const mirror = new GeocoderMirrorRepository();
  const datasets = new GeocoderRepository(new ProcessRepository(), LoggingRepository.create());
  const signal = new AbortController().signal;
  const put = async (path: string, content: string | Buffer) => {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  };
  const manifest = (date: string, previous: string): DatasetManifest => ({
    build: { date, previous, version: 2, patch_version: 3 },
    axes: Object.fromEntries(
      Object.entries(wanted).map(([key, value]) => [key, { values: { [value]: {} } }]),
    ) as DatasetManifest['axes'],
    presets: [{ id: 'cities', audience: ['host', 'immich'], selections: wanted }],
    components: {
      'mode.admin': { files: [source] },
      'quality.exact': {},
      'poi_tier.none': {},
      'water.none': {},
      'names.en': {},
    },
    files: { [source]: { sha256: hash, size_raw: 5 * GiB, size_zst: 100 } },
    patch_raw_sizes: { [delta]: 500 },
    patch_scratch_sizes: { [delta]: 1000 },
    search_budgets: { 'test/admin/exact/none/en': { search_bytes: 0, search_scratch: 0 } },
  });
  const request = async (): Promise<geocoder.PlanRequest> => {
    const config = structuredClone(defaults.reverseGeocoding.geocoder);
    config.mirrorUrl = base;
    const target = await mirror.target(config.mirrorUrl, signal);
    return {
      latest: target.latest,
      wanted: datasets.resolveSelection(target.manifest, config),
      builds: { [latest]: { manifest: target.manifest } },
      local: { selection: wanted, preset: GeocoderPreset.Cities, buildDate: first, patchVersion: 3, buildVersion: 2 },
      searchBytes: 0,
      searchScratch: 0,
      availableBytes: 128 * GiB,
      baseCopyBytes: 5 * GiB,
    };
  };
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'geocoder-mirror-'));
    base = pathToFileURL(root).href;
    await put(
      'builds/latest.json',
      JSON.stringify({ latest, oldest_patches: first, build_version: 2, patch_version: 3 }),
    );
    for (const [date, previous] of [
      [latest, second],
      [second, first],
    ]) {
      await put(`builds/${date}/configurations.json`, JSON.stringify(manifest(date, previous)));
      await put(`builds/${date}/checksums.sha256`, `${hash}  ./${delta}\n`);
      await put(`builds/${date}/${delta}`, date);
    }
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await rm(root, { recursive: true, force: true });
  });

  it('should report compressed bytes while installing a transport object', async () => {
    const catalog = manifest(latest, second);
    const files = datasets.resolve(catalog, wanted, true);
    const content = Buffer.from('fixture data');
    const compressed = zstdCompressSync(content);
    const [object] = files.objects;
    await put(`builds/${latest}/${object.path}`, compressed);
    const received: number[] = [];
    const destination = join(root, 'install');
    await mirror.download(base, catalog, files, destination, signal, (bytes) => {
      received.push(bytes);
    });
    expect(received.at(-1)).toBe(compressed.length);
    expect(await readFile(join(destination, object.files[0]))).toEqual(content);
  });

  it.each([true, false])(
    'should size a single update from the previous build when its patch exists: %s',
    async (present) => {
      const { sut, mocks } = newTestService(GeocoderPresetService, { geocoderMirror: mirror, geocoder: datasets });
      const config = structuredClone(defaults);
      config.reverseGeocoding.geocoder.mirrorUrl = base;
      vi.spyOn(sut, 'getConfig').mockResolvedValue(config);
      mocks.config.getEnv.mockReturnValue(
        mockEnvData({ storage: { geocoderLocation: root, ignoreMountCheckErrors: false } }),
      );
      if (!present) {
        await rm(join(root, 'builds', latest, delta));
      }
      const result = await sut.getPresets({});
      expect(result.presets[0]).toMatchObject({ nightlyBytes: present ? latest.length : null, downloadBytes: 100 });
    },
  );

  it.each(['expired', 'out-of-order', 'missing catalog', 'wrong date', 'missing checksums'])(
    'should omit an unusable nightly hop: %s',
    async (reason) => {
      const target = await mirror.target(base, signal);
      switch (reason) {
        case 'expired': {
          target.latest.oldest_patches = latest;
          break;
        }
        case 'out-of-order': {
          target.manifest.build.previous = latest;
          break;
        }
        case 'missing catalog': {
          await rm(join(root, 'builds', second, 'configurations.json'));
          break;
        }
        case 'wrong date': {
          await put(`builds/${second}/configurations.json`, JSON.stringify(manifest(first, first)));
          break;
        }
        case 'missing checksums': {
          await rm(join(root, 'builds', latest, 'checksums.sha256'));
          break;
        }
      }
      expect(await mirror.patchHop(base, target, signal)).toBeNull();
    },
  );

  it('should resolve large manifest sizes and walk retained patches', async () => {
    const input = await request();
    await loadGeocoderChain(datasets, mirror, base, input, signal);
    expect(await datasets.plan(input)).toMatchObject({
      kind: 'patch',
      dates: [second, latest],
      disk: { shortfall: 0 },
    });
    expect(Object.keys(input.builds)).toEqual([latest, second]);
  });

  it.each([
    [`${second}/configurations.json`, 'chain'],
    [`${second}/checksums.sha256`, 'checksum'],
    [`${latest}/${delta}`, 'patch'],
  ])('should fall back to a full download for a pruned %s', async (file, reason) => {
    const input = await request();
    await rm(join(root, 'builds', file));
    await loadGeocoderChain(datasets, mirror, base, input, signal);
    expect(await datasets.plan(input)).toMatchObject({ kind: 'fresh', reason });
  });

  it.each(['version', 'expired'] as const)('should use the full target after a %s break', async (reason) => {
    const input = await request();
    if (reason === 'version') {
      input.local!.patchVersion--;
    } else {
      input.latest.oldest_patches = latest;
    }
    await loadGeocoderChain(datasets, mirror, base, input, signal);
    expect(await datasets.plan(input)).toMatchObject({ kind: 'fresh', reason });
  });

  it('should budget the largest extra assembly copy when staging cannot hard-link', async () => {
    const input = await request();
    await loadGeocoderChain(datasets, mirror, base, input, signal);
    const plan = await datasets.plan(input);
    assert.ok(plan.kind === 'patch');
    await datasets.withWriter(root, async () => {
      expect(await assemblyCopyBytes(datasets, root, input, plan)).toBe(0);
      const probe = vi.spyOn(datasets, 'canLink').mockResolvedValue(false);
      try {
        expect(await assemblyCopyBytes(datasets, root, input, plan)).toBe(5 * GiB);
      } finally {
        probe.mockRestore();
      }
    });
  });

  it('should reject an overridden axis absent from the manifest', () => {
    const config = structuredClone(defaults.reverseGeocoding.geocoder);
    config.customize.region = 'unknown';
    expect(() => datasets.resolveSelection(manifest(latest, second), config)).toThrow('Invalid geocoder region');
  });

  it('should honor publisher audiences and reject an invalid native selection', () => {
    const config = structuredClone(defaults.reverseGeocoding.geocoder);
    config.preset = GeocoderPreset.Max;
    const data = manifest(latest, second);
    data.presets[0].id = 'max';
    data.presets[0].audience = 'host';
    expect(() => datasets.resolveSelection(data, config)).toThrow('Unavailable geocoder preset');
    data.presets[0].audience = 'immich';
    data.presets[0].selections = { ...wanted, mode: 'missing' };
    expect(() => datasets.resolveSelection(data, config)).toThrow();
  });

  it('should reject changed patch bytes before starting the child', async () => {
    await expect(
      mirror.downloadPatch(base, { date: latest, path: delta, sha256: hash, bytes: 10 }, join(root, 'delta'), signal),
    ).rejects.toThrow('checksum');
  });

  it('should propagate cancellation and reject paths outside the mirror', async () => {
    const config = { ...defaults.reverseGeocoding.geocoder, mirrorUrl: base };
    await expect(mirror.target(config.mirrorUrl, AbortSignal.abort())).rejects.toThrow();
    await put('builds/latest.json', JSON.stringify({ latest: '../outside' }));
    await expect(mirror.target(config.mirrorUrl, signal)).rejects.toThrow('object path');
  });

  it.each([{ build_version: 9 }, { patch_version: 9 }, { patch_version: undefined }])(
    'should reject a build pointer inconsistent with its catalog: %j',
    async (change) => {
      await put(
        'builds/latest.json',
        JSON.stringify({ latest, oldest_patches: first, build_version: 2, patch_version: 3, ...change }),
      );
      await expect(mirror.target(base, signal)).rejects.toThrow();
    },
  );

  it('should reject an HTTP 200 catalog with a missing or malformed structure', async () => {
    for (const body of [{}, { ...manifest(latest, second), axes: { region: { values: { europe: null } } } }]) {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValueOnce(Response.json({ latest })).mockResolvedValueOnce(Response.json(body)),
      );
      await expect(mirror.target('https://example.test', signal)).rejects.toThrow();
    }
  });

  it.each([{}, { ...manifest(latest, second), files: {} }])(
    'should keep local seed figures after a mirror serves an invalid catalog',
    async (broken) => {
      const { sut, mocks } = newTestService(GeocoderPresetService, { geocoderMirror: mirror, geocoder: datasets });
      const config = structuredClone(defaults);
      config.reverseGeocoding.geocoder.mirrorUrl = 'https://example.test';
      vi.spyOn(sut, 'getConfig').mockResolvedValue(config);
      mocks.config.getEnv.mockReturnValue(
        mockEnvData({ storage: { geocoderLocation: root, ignoreMountCheckErrors: false } }),
      );
      const stamp = { preset: 'cities', selection: wanted, buildDate: first, buildVersion: 2, patchVersion: 3 };
      const seed = vi.spyOn(datasets, 'seedInfo').mockResolvedValue({ stamp, bytes: 170 });
      const index = vi.spyOn(datasets, 'indexBytes').mockResolvedValue(20);
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(Response.json({ latest, oldest_patches: first, build_version: 2, patch_version: 3 }))
          .mockResolvedValueOnce(Response.json(broken)),
      );
      try {
        const result = await sut.getPresets({});
        expect(result).toMatchObject({ catalogDate: null, seedDate: first, seedDiskBytes: 170 });
        expect(result.presets[0]).toMatchObject({ available: true, bundled: true, diskBytes: 170 });
        expect(result.presets.slice(1).every((card) => !card.available)).toBe(true);
      } finally {
        seed.mockRestore();
        index.mockRestore();
      }
    },
  );

  it('should probe assembly links concurrently', async () => {
    const probes = await Promise.all(Array.from({ length: 8 }, () => datasets.canLink(root)));
    expect(probes.every(Boolean)).toBe(true);
  });

  it('should keep the free space figure of each row while an install waits or writes', async () => {
    const { sut, mocks } = newTestService(GeocoderPresetService, { geocoderMirror: mirror, geocoder: datasets });
    const config = structuredClone(defaults);
    config.reverseGeocoding.geocoder.mirrorUrl = base;
    vi.spyOn(sut, 'getConfig').mockResolvedValue(config);
    const volume = join(root, 'datasets');
    await mkdir(volume);
    mocks.config.getEnv.mockReturnValue(
      mockEnvData({ storage: { geocoderLocation: volume, ignoreMountCheckErrors: false } }),
    );
    const rows = async () => {
      const { presets } = await sut.getPresets({ includeNightly: false });
      return presets.map(({ updateBytes }) => updateBytes);
    };
    const idle = await rows();
    expect(idle[0]).toEqual(expect.any(Number));
    await datasets.withWriter(volume, async () => {
      expect(await rows()).toEqual(idle);
    });
    expect(await rows()).toEqual(idle);
  });

  it('should size a missing dataset folder without creating it', async () => {
    const { sut, mocks } = newTestService(GeocoderPresetService, { geocoderMirror: mirror, geocoder: datasets });
    const config = structuredClone(defaults);
    config.reverseGeocoding.geocoder.mirrorUrl = base;
    vi.spyOn(sut, 'getConfig').mockResolvedValue(config);
    const before = await readdir(root);
    mocks.config.getEnv.mockReturnValue(
      mockEnvData({ storage: { geocoderLocation: join(root, 'volume', 'datasets'), ignoreMountCheckErrors: false } }),
    );
    const { presets } = await sut.getPresets({ includeNightly: false });
    expect(presets[0].updateBytes).toEqual(expect.any(Number));
    expect(await readdir(root)).toEqual(before);
  });

  it('should keep transient HTTP failures retryable and reject mirror redirects', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('busy', { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    const config = { ...defaults.reverseGeocoding.geocoder, mirrorUrl: 'https://example.com/mirror' };
    await expect(mirror.target(config.mirrorUrl, signal)).rejects.toThrow('503');
    expect(fetch).toHaveBeenCalledWith(new URL('https://example.com/mirror/builds/latest.json'), {
      redirect: 'error',
      signal,
    });
  });
});
