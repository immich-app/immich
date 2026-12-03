import { geocoder } from '@immich/native-core';
import { Injectable } from '@nestjs/common';
import AsyncLock from 'async-lock';
import { isEqual } from 'lodash-es';
import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  FileHandle,
  link,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  statfs,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GeocoderCleanupDelay, GeocoderNetworkFilesystems, GeocoderSmokeCities } from 'src/constants.js';
import { type DatasetManifest, type GeocoderConfig } from 'src/repositories/geocoder-mirror.repository.js';
import { ProcessRepository } from 'src/repositories/process.repository.js';
import { hasSharedGeocoderLocks } from 'src/utils/geocoder-filesystem.js';

export type DatasetPaths = { root: string; seed: string };
export type ServingGeneration = {
  name: string;
  path: string;
  source: 'bundled' | 'live';
  stamp: geocoder.Stamp;
  bytes: number;
};
type Reader = ServingGeneration & { handle: geocoder.Geocoder; lease?: FileHandle };
const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const exitCode = (child: ChildProcess) =>
  new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });

@Injectable()
export class GeocoderRepository {
  private reader?: Reader;
  private readerLock = new AsyncLock();
  private quarantined = new Set<string>();
  private writer?: FileHandle;
  constructor(private processRepository: ProcessRepository) {}

  serving(): ServingGeneration | null {
    if (!this.reader) {
      return null;
    }
    const { name, path, source, stamp, bytes } = this.reader;
    return { name, path, source, stamp, bytes };
  }

  private async readStamp(path: string): Promise<geocoder.Stamp> {
    return JSON.parse(await readFile(join(path, '.generation.json'), 'utf8'));
  }

  async seedSelection(seed: string, config: GeocoderConfig, manifest: geocoder.Manifest | null) {
    try {
      const stamp = await this.readStamp(seed);
      return this.matchesStamp(config, stamp, manifest) ? stamp.selection : null;
    } catch (error) {
      if (isMissing(error)) {
        return null;
      }
      throw error;
    }
  }

  async cacheManifest(root: string, mirror: string, manifest: DatasetManifest) {
    const file = join(root, 'mirror-cache', 'manifest.json');
    await writeFile(file + '.new', JSON.stringify({ mirror, manifest }), { flush: true });
    await rename(file + '.new', file);
  }

  async cachedManifest(root: string): Promise<{ mirror: string; manifest: DatasetManifest } | null> {
    try {
      return JSON.parse(await readFile(join(root, 'mirror-cache', 'manifest.json'), 'utf8'));
    } catch {
      return null;
    }
  }

  private overrides(config: GeocoderConfig) {
    const { poiTier, ...axes } = config.customize;
    return Object.fromEntries(Object.entries({ ...axes, poi_tier: poiTier }).filter(([, value]) => value !== null));
  }

  matchesStamp(config: GeocoderConfig, stamp: geocoder.Stamp, manifest: geocoder.Manifest | null) {
    return geocoder.stampMatches(stamp, manifest, config.preset, this.overrides(config));
  }

  resolveSelection(manifest: DatasetManifest, config: GeocoderConfig) {
    const wanted = geocoder.resolveSelection(manifest, config.preset, this.overrides(config), 'immich');
    geocoder.resolveFiles(manifest, wanted, false);
    return wanted;
  }

  planUpdate(request: geocoder.PlanRequest) {
    return geocoder.planUpdate(request);
  }

  async init(root: string) {
    for (const dir of ['generations', 'staging', 'scratch', 'mirror-cache', 'readers', 'retired']) {
      await mkdir(join(root, dir), { recursive: true });
    }
    try {
      await writeFile(join(root, 'CACHEDIR.TAG'), 'Signature: 8a477f597d28d172789f06886806bc55\n', { flag: 'wx' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error;
      }
    }
  }

  private async lock(path: string, mode: '-s' | '-x', nonblocking = false) {
    const file = await open(path, 'a+');
    try {
      const code = await exitCode(
        this.processRepository.spawn('flock', [mode, ...(nonblocking ? ['-n'] : []), '3'], {
          stdio: ['ignore', 'ignore', 'inherit', file.fd],
        }),
      );
      if (code === 0) {
        return file;
      }
      if (!nonblocking || code !== 1) {
        throw new Error(`Cannot lock geocoder file ${path} (exit ${code})`);
      }
    } catch (error) {
      await file.close();
      throw error;
    }
    await file.close();
    return null;
  }

  async withWriter<T>(root: string, work: () => Promise<T>) {
    await this.init(root);
    const lock = (await this.lock(join(root, '.lock'), '-x'))!;
    this.writer = lock;
    try {
      return await work();
    } finally {
      this.writer = undefined;
      await lock.close();
    }
  }

  async current(root: string) {
    try {
      const pointer = await readFile(join(root, 'current'), 'utf8');
      const name = pointer.trimEnd();
      if (!/^[a-zA-Z0-9][\w.-]*$/.test(name)) {
        throw new Error('Invalid current geocoder generation');
      }
      return name;
    } catch (error) {
      if (isMissing(error)) {
        return null;
      }
      throw error;
    }
  }

  private async openReader(path: string, name: string, source: Reader['source'], lease?: FileHandle): Promise<Reader> {
    let handle: geocoder.Geocoder | undefined;
    try {
      const { buildDate, buildVersion, patchVersion, preset, selection, files } = JSON.parse(
        await readFile(join(path, '.generation.json'), 'utf8'),
      );
      if (
        !buildDate ||
        !Number.isSafeInteger(buildVersion) ||
        !Number.isSafeInteger(patchVersion) ||
        !preset ||
        !selection
      ) {
        throw new Error('Incomplete geocoder generation stamp');
      }
      const bytes = Object.values<{ size: number }>(files).reduce((total, file) => total + file.size, 0);
      handle = await geocoder.open(path);
      await handle.openPlaceSearch({ build: 'never' });
      return {
        name: source === 'bundled' ? `bundled-${buildDate}` : name,
        source,
        path,
        bytes,
        stamp: { buildDate, buildVersion, patchVersion, preset, selection },
        handle,
        lease,
      };
    } catch (error) {
      await handle?.close();
      await lease?.close();
      throw error;
    }
  }

  async reload({ root, seed }: DatasetPaths, offlineSeed?: geocoder.Selection, badGeneration?: string) {
    return this.readerLock.acquire('reader', async () => {
      if (badGeneration) {
        this.quarantined.add(badGeneration);
      }
      if (this.reader && this.quarantined.has(this.reader.name)) {
        const bad = this.reader;
        this.reader = undefined;
        await this.release(bad);
      }
      let next: Reader | undefined;
      let warning: string | undefined;
      try {
        let name = await this.current(root);
        if (!name) {
          const generations = await this.generations(root);
          if (generations.length > 0) {
            throw new Error('The current geocoder generation pointer is missing');
          }
        }
        if (name && this.quarantined.has(name)) {
          name = null;
        }
        if (name && offlineSeed) {
          const stamp =
            this.reader?.name === name
              ? this.reader.stamp
              : JSON.parse(await readFile(join(root, 'generations', name, '.generation.json'), 'utf8'));
          if (!isEqual(stamp.selection, offlineSeed)) {
            name = null;
          }
        }
        if (name && this.reader?.name !== name) {
          await mkdir(join(root, 'readers'), { recursive: true });
          const lease = (await this.lock(join(root, 'readers', name), '-s'))!;
          next = await this.openReader(join(root, 'generations', name), name, 'live', lease);
        }
        if (name && !next) {
          return;
        }
      } catch (error) {
        warning = String(error);
        if (this.reader) {
          return warning;
        }
      }
      if (!next && this.reader?.source !== 'bundled') {
        const stamp = await this.readStamp(seed);
        if (this.quarantined.has(`bundled-${stamp.buildDate}`)) {
          throw new Error('The bundled geocoder dataset failed its integrity audit');
        }
        next = await this.openReader(seed, 'bundled', 'bundled');
      }
      if (next) {
        const previous = this.reader;
        this.reader = next;
        await this.release(previous);
      }
      return warning;
    });
  }

  private async release(reader?: Reader) {
    await reader?.handle.close();
    await reader?.lease?.close();
  }

  async close() {
    await this.readerLock.acquire('reader', async () => {
      const previous = this.reader;
      this.reader = undefined;
      await this.release(previous);
    });
  }

  async disk(root: string): Promise<{ availableBytes: number; network: boolean; unsafeLocks?: boolean }> {
    try {
      const { type, bsize, bavail } = await statfs(root);
      const network = GeocoderNetworkFilesystems.has(type >>> 0);
      const unsafeLocks =
        network &&
        !hasSharedGeocoderLocks(await realpath(root), await readFile('/proc/self/mountinfo', 'utf8').catch(() => ''));
      return { availableBytes: bsize * bavail, network, unsafeLocks };
    } catch (error) {
      if (isMissing(error) && dirname(root) !== root) {
        return this.disk(dirname(root));
      }
      throw error;
    }
  }

  async canLink(root: string, source: string) {
    const probe = join(root, 'scratch', '.link-probe');
    try {
      await link(source, probe);
    } catch {
      return false;
    }
    await rm(probe);
    return true;
  }

  plan(request: geocoder.PlanRequest, auditPath?: string) {
    return auditPath ? geocoder.planDailyUpdate(auditPath, request) : geocoder.planUpdate(request);
  }

  resolve(manifest: geocoder.Manifest, wanted: geocoder.Selection, shipped: boolean) {
    return geocoder.resolveFiles(manifest, wanted, shipped);
  }
  prepareBase = geocoder.preparePatchBase;
  assemble(source: string, stage: string, files: geocoder.SelectionFiles) {
    return geocoder.assemble(source, stage, files);
  }

  verify(stage: string, files: geocoder.SelectionFiles) {
    return geocoder.verifyFiles(stage, files);
  }

  async buildSearch(stage: string) {
    const handle = await geocoder.open(stage);
    try {
      await handle.openPlaceSearch({ build: 'ifStale' });
    } finally {
      await handle.close();
    }
  }

  async apply(base: string, patch: string, output: string, scratch: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const child = this.processRepository.fork(
      fileURLToPath(new URL('../workers/geocoder-patch.js', import.meta.url)),
      [base, patch, output, scratch],
      {
        env: { ...process.env, TMPDIR: scratch },
        execArgv: [],
        stdio: ['ignore', 'ignore', 'pipe', 'ipc', this.writer!.fd],
      },
    );
    let stderr = '';
    child.stderr!.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-8192);
    });
    const kill = () => child.kill('SIGKILL');
    signal.addEventListener('abort', kill, { once: true });
    try {
      const code = await exitCode(child);
      signal.throwIfAborted();
      if (code !== 0) {
        throw new Error(`Geocoder patch child failed (exit ${code}): ${stderr}`);
      }
    } finally {
      signal.removeEventListener('abort', kill);
    }
  }

  async retained(root: string) {
    const generations = await this.generations(root);
    const { unsafeLocks } = await this.disk(root);
    if (unsafeLocks) {
      return generations;
    }
    const names: string[] = [];
    for (const name of generations) {
      const lock = await this.lock(join(root, 'readers', name), '-x', true);
      if (lock) {
        await lock.close();
      } else {
        names.push(name);
      }
    }
    return names;
  }

  async publish(
    root: string,
    stage: string,
    stamp: geocoder.Stamp,
    manifest: geocoder.Manifest,
    shipped: boolean,
    retained: string[],
  ) {
    const [landLat, landLon, query] = GeocoderSmokeCities[stamp.selection.region] ?? GeocoderSmokeCities.planet;
    const previous = this.reader?.source === 'live' ? this.reader.name : undefined;
    await geocoder.publish(
      root,
      stage,
      `${stamp.buildDate}-${randomUUID()}`,
      stamp,
      manifest,
      shipped,
      { landLat, landLon, oceanLat: 0, oceanLon: 0, query },
      retained,
    );
    if (previous) {
      await this.retirement(join(root, 'retired', previous));
    }
  }

  private async retirement(path: string) {
    const marker = await open(path, 'a');
    try {
      return await marker.stat();
    } finally {
      await marker.close();
    }
  }

  async remove(path: string) {
    await rm(path, { recursive: true, force: true });
  }

  async resetStaging(root: string) {
    for (const dir of ['staging', 'scratch']) {
      const path = join(root, dir);
      for (const entry of await readdir(path)) {
        await this.remove(join(path, entry));
      }
    }
  }

  private async generations(root: string) {
    try {
      return await readdir(join(root, 'generations'));
    } catch (error) {
      if (isMissing(error)) {
        return [];
      }
      throw error;
    }
  }

  async cleanup(root: string) {
    await this.resetStaging(root);
    await rm(join(root, 'mirror-cache', 'manifest.json.new'), { force: true });
    const current = await this.current(root);
    const names = await this.generations(root);
    const { unsafeLocks } = await this.disk(root);
    if (unsafeLocks) {
      return false;
    }
    if (!current) {
      return names.length > 0;
    }
    let pending = false;
    for (const name of names) {
      if (name === current) {
        continue;
      }
      const marker = join(root, 'retired', name);
      const { mtimeMs } = await this.retirement(marker);
      if (Date.now() - mtimeMs < GeocoderCleanupDelay) {
        pending = true;
        continue;
      }
      const leasePath = join(root, 'readers', name);
      const lock = await this.lock(leasePath, '-x', true);
      if (!lock) {
        pending = true;
        continue;
      }
      try {
        await this.remove(join(root, 'generations', name));
        await rm(marker);
        await rm(leasePath);
      } finally {
        await lock.close();
      }
    }
    return pending;
  }
}
