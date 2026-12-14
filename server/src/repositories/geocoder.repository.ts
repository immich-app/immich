import { geocoder } from '@immich/native-core';
import { Injectable } from '@nestjs/common';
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
  stat,
  statfs,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GEOCODER_LINK_PROBE_STALE_AGE,
  GEOCODER_NETWORK_FILESYSTEMS,
  GEOCODER_PLACE_SEARCH_LIMIT,
  GEOCODER_SEED_SEARCH_DIR,
  GEOCODER_SMOKE_CITIES,
} from 'src/constants.js';
import { type DatasetManifest, type GeocoderConfig } from 'src/repositories/geocoder-mirror.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { ProcessRepository } from 'src/repositories/process.repository.js';
import { hasSharedGeocoderLocks } from 'src/utils/geocoder-filesystem.js';

export type GeocoderPlace = {
  name: string;
  latitude: number;
  longitude: number;
  admin1name: string;
  admin2name: string;
  country: string;
  country_code: string;
  type: string;
};
export type DatasetPaths = { root: string; seed: string };
export type ServingGeneration = {
  name: string;
  path: string;
  source: 'bundled' | 'live';
  stamp: geocoder.Stamp;
  bytes: number;
  dataBytes: number;
};
type Reader = ServingGeneration & {
  handle: geocoder.Geocoder;
  searchEngine?: geocoder.DatasetInfo['searchEngine'];
  lease?: FileHandle;
  /** Where the place search index lives when not inside the dataset: the bundled seed's, which is never written. */
  indexDir?: string;
};
type CachedManifest = { mirror: string; manifest: DatasetManifest };
type GeocoderSelectionConfig = Pick<GeocoderConfig, 'preset' | 'customize'>;
const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
// A probe carries its start in its name, from this server's clock: a file server's mtime can run behind.
const linkProbeName = () => `.link-probe-${Date.now()}-${randomUUID()}`;
const linkProbeStart = (name: string) => Number(/^\.link-probe-(\d+)-/.exec(name)?.[1] ?? NaN);
const sweepLinkProbes = async (dir: string) => {
  const staleBefore = Date.now() - GEOCODER_LINK_PROBE_STALE_AGE;
  for (const entry of await readdir(dir)) {
    if (linkProbeStart(entry) < staleBefore) {
      await rm(join(dir, entry), { force: true });
    }
  }
};
const nearestFolder = async (path: string): Promise<string> => {
  try {
    await stat(path);
    return path;
  } catch (error) {
    if (isMissing(error) && dirname(path) !== path) {
      return nearestFolder(dirname(path));
    }
    throw error;
  }
};
const generationBytes = (files: Record<string, { size: number }>) =>
  Object.values(files).reduce((total, file) => total + file.size, 0);
const stampedSearchBytes = (files: Record<string, { size: number }>) => {
  let bytes = 0;
  for (const [path, file] of Object.entries(files)) {
    if (path.startsWith('search/')) bytes += file.size;
  }
  return bytes;
};
const exitCode = (child: ChildProcess) =>
  new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });

@Injectable()
export class GeocoderRepository {
  private reader?: Reader;
  private writer?: FileHandle;
  private parsedManifest?: { file: string; version: string; value: CachedManifest };
  constructor(
    private processRepository: ProcessRepository,
    private logger: LoggingRepository,
  ) {
    this.logger.setContext(GeocoderRepository.name);
  }

  serving(): ServingGeneration | null {
    if (!this.reader) {
      return null;
    }
    const { name, path, source, stamp, bytes, dataBytes } = this.reader;
    return { name, path, source, stamp, bytes, dataBytes };
  }

  credits(): geocoder.DataCredit[] {
    return this.reader?.handle.credits() ?? [];
  }

  async reverse(latitude: number, longitude: number) {
    const reader = this.reader;
    if (!reader) {
      return null;
    }
    const answer = await reader.handle.reverse(latitude, longitude);
    return { answer, stamp: reader.stamp };
  }

  hasPlaceSearch() {
    return !!this.reader?.searchEngine;
  }

  async searchPlaces(name: string, options: geocoder.SearchPlacesOptions): Promise<GeocoderPlace[] | null> {
    const reader = this.reader;
    if (!reader) {
      return null;
    }

    if (!reader.searchEngine) {
      return [];
    }

    const response = await reader.handle.searchPlaces(
      name,
      GEOCODER_PLACE_SEARCH_LIMIT,
      reader.searchEngine === 'v3' ? options : undefined,
    );
    return JSON.parse(response);
  }

  async readStamp(path: string): Promise<geocoder.Stamp> {
    return JSON.parse(await readFile(join(path, '.generation.json'), 'utf8'));
  }

  async seedStamp(seed: string) {
    try {
      return await this.readStamp(seed);
    } catch (error) {
      if (isMissing(error)) {
        return null;
      }
      throw error;
    }
  }

  async seedInfo(
    seed: string,
    root: string,
    manifest?: DatasetManifest | null,
  ): Promise<{ stamp: geocoder.Stamp; bytes: number } | null> {
    const stamp = await this.seedStamp(seed);
    if (!stamp) {
      return null;
    }

    const { files } = stamp as geocoder.Stamp & { files: Record<string, { size: number }> };
    const external = join(root, GEOCODER_SEED_SEARCH_DIR);
    const usingExternal = this.reader?.path === seed && this.reader.indexDir === external;
    const shipped = usingExternal ? null : await this.measureIndex(join(seed, 'search'));
    const measured = shipped === null ? await this.measureIndex(external) : shipped;
    const stamped = stampedSearchBytes(files);
    let searchBytes = measured ?? stamped;
    if (!searchBytes && measured === null && manifest?.search_index) {
      try {
        searchBytes = stampedSearchBytes(this.resolve(manifest, stamp.selection, true).files);
      } catch {
        searchBytes = 0;
      }
    }
    return { stamp, bytes: generationBytes(files) - stamped + searchBytes };
  }

  async cacheManifest(root: string, mirror: string, manifest: DatasetManifest) {
    const file = join(root, 'mirror-cache', 'manifest.json');
    await writeFile(file + '.new', JSON.stringify({ mirror, manifest }), { flush: true });
    await rename(file + '.new', file);
  }

  async cachedManifest(root: string): Promise<CachedManifest | null> {
    const file = join(root, 'mirror-cache', 'manifest.json');
    try {
      const { ino, size, mtimeMs } = await stat(file);
      const version = `${ino}:${size}:${mtimeMs}`;
      if (this.parsedManifest?.file !== file || this.parsedManifest.version !== version) {
        this.parsedManifest = { file, version, value: JSON.parse(await readFile(file, 'utf8')) };
      }
      return this.parsedManifest.value;
    } catch {
      return null;
    }
  }

  private overrides(config: GeocoderSelectionConfig) {
    const { poiTier, ...axes } = config.customize;
    return Object.fromEntries(Object.entries({ ...axes, poi_tier: poiTier }).filter(([, value]) => value !== null));
  }

  matchesStamp(
    config: GeocoderSelectionConfig,
    stamp: geocoder.Stamp,
    manifest: geocoder.Manifest | null,
    overrides: Partial<geocoder.Selection> = this.overrides(config),
  ) {
    return geocoder.stampMatches(stamp, manifest, config.preset, overrides);
  }

  resolveSelection(manifest: DatasetManifest, config: GeocoderSelectionConfig) {
    const wanted = geocoder.resolveSelection(manifest, config.preset, this.overrides(config), 'immich');
    geocoder.resolveFiles(manifest, wanted, false);
    return wanted;
  }

  searchBudget(manifest: DatasetManifest, wanted: geocoder.Selection) {
    return geocoder.searchBudget(manifest, wanted);
  }

  planUpdate(request: geocoder.PlanRequest) {
    return geocoder.planUpdate(request);
  }

  async init(root: string) {
    for (const dir of ['generations', 'staging', 'scratch', 'mirror-cache', 'readers', 'retired']) {
      await mkdir(join(root, dir), { recursive: true });
    }
    await sweepLinkProbes(root);
    // A probe for a dataset folder that didn't exist yet went into the nearest folder that did.
    for (let dir = dirname(root); ; dir = dirname(dir)) {
      await sweepLinkProbes(dir).catch(() => {});
      if (dirname(dir) === dir) {
        break;
      }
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
      const bytes = generationBytes(files);
      const dataBytes = bytes - stampedSearchBytes(files);
      handle = await geocoder.open(path);
      return {
        name: source === 'bundled' ? `bundled-${buildDate}` : name,
        source,
        path,
        dataBytes,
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

  private async openSearch(reader: Reader) {
    try {
      await reader.handle.openPlaceSearch(
        reader.indexDir ? { build: 'never', indexDir: reader.indexDir } : { build: 'never' },
      );
      reader.searchEngine = reader.handle.info().searchEngine;
    } catch (error) {
      if (reader.indexDir) {
        this.logger.debug(`No place search index for ${reader.name} in ${reader.indexDir} yet: ${error}`);
      } else {
        this.logger.warn(`Opening geocoder place search at ${reader.path}: ${error}`);
      }
    }
  }

  async openLive(root: string, name: string) {
    await mkdir(join(root, 'readers'), { recursive: true });
    const lease = (await this.lock(join(root, 'readers', name), '-s'))!;
    const reader = await this.openReader(join(root, 'generations', name), name, 'live', lease);
    await this.openSearch(reader);
    await this.replaceReader(reader);
    void this.measureReader(reader);
  }

  async openSeed({ root, seed }: DatasetPaths) {
    const external = join(root, GEOCODER_SEED_SEARCH_DIR);
    const reader = await this.openReader(seed, 'bundled', 'bundled');
    await this.replaceReader(reader);
    const missingShippedIndex = await stat(join(seed, 'search'))
      .then(() => false)
      .catch(isMissing);
    if (missingShippedIndex) reader.indexDir = external;
    await this.openSearch(reader);
    if (!reader.indexDir && !reader.searchEngine) {
      reader.indexDir = external;
      await this.openSearch(reader);
    }
    void this.measureReader(reader);
  }

  /**
  Builds the serving bundled dataset's place search index at background priority, unless it already searches.
  Returns false when no bundled dataset is serving.
  */
  async buildSeedSearch() {
    const reader = this.reader;
    if (reader?.source !== 'bundled') {
      return false;
    }
    if (!reader.searchEngine && reader.indexDir) {
      await reader.handle.openPlaceSearch({ build: 'ifStale', indexDir: reader.indexDir, background: true });
      if (this.reader === reader) {
        reader.searchEngine = reader.handle.info().searchEngine;
      }
    }
    return true;
  }

  /** Opens the bundled dataset's place search index once another worker has built it. */
  async reopenSeedSearch() {
    const reader = this.reader;
    if (reader?.source === 'bundled' && reader.indexDir && !reader.searchEngine) {
      await this.openSearch(reader);
    }
  }

  private async measureReader(reader: Reader) {
    const measured = await this.measureIndex(reader.indexDir ?? join(reader.path, 'search'));
    if (typeof measured === 'number') reader.bytes = reader.dataBytes + measured;
  }

  private async measureIndex(dir: string) {
    try {
      return await this.indexBytes(dir);
    } catch (error) {
      this.logger.warn(`Measuring geocoder search index at ${dir}: ${error}`);
    }
  }

  async indexBytes(dir: string) {
    try {
      let bytes = 0;
      for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) {
          continue;
        }
        const { size } = await stat(join(entry.parentPath, entry.name));
        bytes += size;
      }
      return bytes;
    } catch (error) {
      if (isMissing(error)) {
        return null;
      }
      throw error;
    }
  }

  async currentSince(root: string) {
    const { mtimeMs } = await stat(join(root, 'current'));
    return mtimeMs;
  }

  private async replaceReader(reader?: Reader) {
    const previous = this.reader;
    this.reader = reader;
    try {
      await previous?.handle.close();
    } finally {
      await previous?.lease?.close();
    }
  }

  close() {
    return this.replaceReader();
  }

  async disk(root: string): Promise<{ availableBytes: number; network: boolean; unsafeLocks?: boolean }> {
    try {
      const { type, bsize, bavail } = await statfs(root);
      const network = GEOCODER_NETWORK_FILESYSTEMS.has(type >>> 0);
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

  /** A dataset folder that doesn't exist yet links as its nearest existing parent does; init sweeps both. */
  async canLink(root: string, source?: string) {
    const probe = join(source ? root : await nearestFolder(root).catch(() => root), linkProbeName());
    const local = probe + '.source';
    try {
      if (!source) await writeFile(local, '', { flag: 'wx' });
      await link(source ?? local, probe);
      return true;
    } catch {
      return false;
    } finally {
      await rm(probe, { force: true });
      if (!source) await rm(local, { force: true });
    }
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

  async leasedGenerations(root: string) {
    const generations = await this.generations(root);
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
    const [landLat, landLon, query] = GEOCODER_SMOKE_CITIES[stamp.selection.region] ?? GEOCODER_SMOKE_CITIES.planet;
    const previous = await this.current(root);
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
      await this.retiredAt(root, previous);
    }
  }

  async retiredAt(root: string, name: string) {
    const marker = await open(join(root, 'retired', name), 'a');
    try {
      const { mtimeMs } = await marker.stat();
      return mtimeMs;
    } finally {
      await marker.close();
    }
  }

  async lastGenerationTime(root: string, name: string) {
    try {
      const { mtimeMs } = await stat(join(root, 'retired', name));
      return mtimeMs;
    } catch (error) {
      if (!isMissing(error)) {
        throw error;
      }
      const { mtimeMs } = await stat(join(root, 'generations', name));
      return mtimeMs;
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

  async generations(root: string) {
    try {
      return await readdir(join(root, 'generations'));
    } catch (error) {
      if (isMissing(error)) {
        return [];
      }
      throw error;
    }
  }

  async removeGeneration(root: string, name: string) {
    const leasePath = join(root, 'readers', name);
    const lock = await this.lock(leasePath, '-x', true);
    if (!lock) {
      return false;
    }
    try {
      await this.remove(join(root, 'generations', name));
      await rm(join(root, 'retired', name), { force: true });
      await rm(leasePath);
      return true;
    } finally {
      await lock.close();
    }
  }
}
