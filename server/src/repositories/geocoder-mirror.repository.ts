import { geocoder } from '@immich/native-core';
import { Injectable } from '@nestjs/common';
import { memoize } from 'lodash-es';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { fileURLToPath } from 'node:url';
import { createZstdDecompress } from 'node:zlib';
import { z } from 'zod';
import { GEOCODER_CONCURRENT_DOWNLOADS } from 'src/constants.js';
import type { SystemConfig } from 'src/dtos/config.dto.js';

export type GeocoderConfig = SystemConfig['reverseGeocoding']['geocoder'] & { enabled: boolean };
export type DatasetManifest = geocoder.Manifest;

const mirrorUrl = (base: string, path: string) => {
  if (path.split('/').some((part) => !/^[\w.-]+$/.test(part) || part === '..' || part === '.')) {
    throw new Error('Invalid geocoder object path');
  }
  return new URL(path, base.replace(/\/?$/, '/'));
};

const selection = z.object({
  region: z.string(),
  mode: z.string(),
  quality: z.string(),
  poi_tier: z.string(),
  water: z.string(),
  names: z.string(),
});
const catalog = z.object({
  build: z.object({ date: z.iso.date(), version: z.int(), patch_version: z.int() }),
  presets: z.array(z.object({ id: z.string(), selections: selection })),
  axes: z.record(
    z.string(),
    z.object({
      values: z.record(
        z.string(),
        z.object({
          label: z.string().optional(),
          order: z.number().optional(),
          count: z.int().nonnegative().optional(),
          precision_m: z.number().optional(),
        }),
      ),
    }),
  ),
  components: z.record(z.string(), z.object({})),
  files: z.record(z.string(), z.object({ size_raw: z.int().nonnegative(), sha256: z.string() })),
});

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

@Injectable()
export class GeocoderMirrorRepository {
  private async object(base: string, path: string, signal: AbortSignal, optional = false): Promise<Readable | null> {
    signal.throwIfAborted();
    const url = mirrorUrl(base, path);
    if (url.protocol === 'file:') {
      try {
        await stat(fileURLToPath(url));
      } catch (error) {
        if (optional && missing(error)) {
          return null;
        }
        throw error;
      }
      return createReadStream(url, { signal });
    }
    const response = await fetch(url, { signal, redirect: 'error' });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      if (optional && response.status === 404) {
        return null;
      }
      throw new Error(`Geocoder mirror returned ${response.status} for ${path}`);
    }
    return Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
  }

  async size(base: string, path: string, signal: AbortSignal) {
    const url = mirrorUrl(base, path);
    if (url.protocol === 'file:') {
      try {
        const { size } = await stat(url);
        return size;
      } catch (error) {
        if (missing(error)) {
          return;
        }
        throw error;
      }
    }
    const response = await fetch(url, { method: 'HEAD', signal, redirect: 'error' });
    if (response.status === 404) {
      return;
    }
    if (!response.ok) {
      throw new Error(`Geocoder mirror returned ${response.status} for ${path}`);
    }
    const length = response.headers.get('content-length');
    return length === null ? undefined : Number(length);
  }

  async target(base: string, signal: AbortSignal) {
    const latest: geocoder.PlanRequest['latest'] = JSON.parse(
      await text((await this.object(base, 'builds/latest.json', signal))!),
    );
    const manifest: DatasetManifest = JSON.parse(
      await text((await this.object(base, `builds/${latest.latest}/configurations.json`, signal))!),
    );
    catalog.parse(manifest);
    z.object({
      latest: z.iso.date(),
      oldest_patches: z.iso.date(),
      build_version: z.int(),
      patch_version: z.int(),
    }).parse(latest);
    const { date, version, patch_version } = manifest.build;
    if (date !== latest.latest || version !== latest.build_version || patch_version !== latest.patch_version) {
      throw new Error('Geocoder catalog differs from the latest build pointer');
    }
    return { latest, manifest };
  }

  async patchHop(
    base: string,
    { latest, manifest }: Awaited<ReturnType<GeocoderMirrorRepository['target']>>,
    signal: AbortSignal,
  ) {
    const { previous, date } = manifest.build;
    if (!previous || previous >= date || previous < latest.oldest_patches) {
      return null;
    }
    const [source, checksums] = await Promise.all([
      this.readText(base, `builds/${previous}/configurations.json`, signal),
      this.readText(base, `builds/${date}/checksums.sha256`, signal),
    ]);
    if (!source || !checksums) {
      return null;
    }
    const previousManifest: DatasetManifest = JSON.parse(source);
    if (previousManifest.build.date !== previous) {
      return null;
    }
    const size: (path: string) => Promise<number | undefined> = memoize((path: string) =>
      this.size(base, `builds/${date}/${path}`, signal),
    );
    return { previousManifest, checksums, size };
  }

  async readText(base: string, path: string, signal: AbortSignal) {
    const stream = await this.object(base, path, signal, true);
    return stream ? text(stream) : null;
  }

  async downloadPatch(
    base: string,
    patch: Extract<geocoder.UpdatePlan, { kind: 'patch' }>['patches'][number],
    destination: string,
    signal: AbortSignal,
  ) {
    const stream = (await this.object(base, `builds/${patch.date}/${patch.path}`, signal))!;
    const hash = createHash('sha256');
    stream.on('data', (chunk) => hash.update(chunk));
    await pipeline(stream, createWriteStream(destination), { signal });
    if (hash.digest('hex') !== patch.sha256.toLowerCase()) {
      throw new Error(`Invalid patch checksum: ${patch.path}`);
    }
  }

  async download(
    base: string,
    manifest: geocoder.Manifest,
    files: geocoder.SelectionFiles,
    destination: string,
    signal: AbortSignal,
    reportProgress: (bytes: number) => void,
  ) {
    const cancel = new AbortController();
    const transferSignal = AbortSignal.any([signal, cancel.signal]);
    const objects = files.objects.values();
    let downloadedBytes = 0;
    async function* measure(stream: Readable) {
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        downloadedBytes += chunk.length;
        reportProgress(downloadedBytes);
        yield chunk;
      }
    }
    const transfer = async () => {
      for (const object of objects) {
        transferSignal.throwIfAborted();
        const dir = join(destination, dirname(object.path));
        await mkdir(dir, { recursive: true });
        const stream = (await this.object(base, `builds/${manifest.build.date}/${object.path}`, transferSignal))!;
        if (!object.unit) {
          await pipeline(
            measure(stream),
            createZstdDecompress(),
            createWriteStream(join(destination, object.files[0]), { flags: 'wx' }),
            { signal: transferSignal },
          );
          continue;
        }
        const decoder = geocoder.createTransportDecoder(
          dir,
          object.files.map((path) => ({ name: basename(path), sha256: manifest.files[path].sha256 })),
        );
        try {
          for await (const chunk of measure(stream)) {
            await decoder.write(chunk);
          }
          await decoder.finish();
        } catch (error) {
          await decoder.cancel();
          throw error;
        } finally {
          stream.destroy();
        }
      }
    };
    const results = await Promise.allSettled(
      Array.from({ length: GEOCODER_CONCURRENT_DOWNLOADS }, () =>
        transfer().catch((error: unknown) => {
          cancel.abort(error);
          throw error;
        }),
      ),
    );
    if (results.some((result) => result.status === 'rejected')) {
      throw cancel.signal.reason;
    }
  }
}
