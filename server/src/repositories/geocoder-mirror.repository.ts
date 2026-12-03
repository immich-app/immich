import { geocoder } from '@immich/native-core';
import { Injectable } from '@nestjs/common';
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
import { GeocoderConcurrentDownloads } from 'src/constants.js';
import type { SystemConfig } from 'src/dtos/config.dto.js';
import { asNativeGeocoderJson } from 'src/utils/geocoder.js';

export type GeocoderConfig = SystemConfig['reverseGeocoding']['geocoder'];
export type DatasetManifest = geocoder.Manifest & {
  presets: { id: string; audience: string; selections: geocoder.Selection }[];
  axes: Record<keyof geocoder.Selection, { values: Record<string, unknown> }>;
};

const mirrorUrl = (base: string, path: string) => {
  if (path.split('/').some((part) => !/^[\w.-]+$/.test(part) || part === '..' || part === '.')) {
    throw new Error('Invalid geocoder object path');
  }
  return new URL(path, base.replace(/\/?$/, '/'));
};

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

export function matchesStamp(config: GeocoderConfig, stamp?: geocoder.Stamp) {
  if (!stamp || config.preset !== stamp.preset) {
    return false;
  }
  const { poiTier, ...axes } = config.customise;
  return Object.entries({ ...axes, poi_tier: poiTier }).every(
    ([key, value]) => value === null || stamp.selection[key as keyof geocoder.Selection] === value,
  );
}

export const resolveSelection = (manifest: DatasetManifest, { preset, customise }: GeocoderConfig) => {
  const entry = manifest.presets.find(
    ({ id, audience }) => id === preset && (id === 'cities' || audience === 'immich'),
  );
  if (!entry) {
    throw new Error(`Unavailable geocoder preset: ${preset}`);
  }
  const selection = { ...entry.selections };
  const { poiTier, ...axes } = customise;
  for (const [axis, value] of Object.entries({ ...axes, poi_tier: poiTier })) {
    const key = axis as keyof geocoder.Selection;
    if (value === null) {
      continue;
    }

    if (!Object.hasOwn(manifest.axes[key].values, value)) {
      throw new Error(`Invalid geocoder ${axis}: ${value}`);
    }
    selection[key] = value;
  }
  geocoder.resolveFiles(asNativeGeocoderJson(manifest), selection, false);
  return selection;
};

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

  private async size(base: string, path: string, signal: AbortSignal) {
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

  async target(config: GeocoderConfig, signal: AbortSignal) {
    const latest: geocoder.PlanRequest['latest'] = JSON.parse(
      await text((await this.object(config.mirrorUrl, 'builds/latest.json', signal))!),
    );
    const manifest: DatasetManifest = JSON.parse(
      await text((await this.object(config.mirrorUrl, `builds/${latest.latest}/configurations.json`, signal))!),
    );
    return { latest, manifest, wanted: resolveSelection(manifest, config) };
  }

  async chain(base: string, request: geocoder.PlanRequest, signal: AbortSignal) {
    let date = request.latest.latest;
    for (;;) {
      signal.throwIfAborted();
      const decision = geocoder.planUpdate(asNativeGeocoderJson(request));
      if (decision.kind !== 'fresh') {
        return;
      }
      const build = request.builds[date];
      const prefix = `builds/${date}/`;
      switch (decision.reason) {
        case 'checksum': {
          if (build.checksums !== undefined) {
            return;
          }
          const stream = await this.object(base, prefix + 'checksums.sha256', signal, true);
          if (!stream) {
            return;
          }
          build.checksums = await text(stream);
          break;
        }
        case 'patch': {
          if (build.patchSizes) {
            return;
          }
          const files = geocoder.resolveFiles(asNativeGeocoderJson(build.manifest), request.wanted, false);
          build.patchSizes = {};
          for (const dir of new Set(Object.values(files.files).map(({ source }) => dirname(source)))) {
            const path = `${dir}/patch.gcpatch`;
            const size = await this.size(base, prefix + path, signal);
            if (size !== undefined) {
              build.patchSizes[path] = size;
            }
          }
          break;
        }
        case 'chain': {
          const previous = build.manifest.build.previous;
          if (!previous || previous <= request.local!.buildDate || previous >= date || request.builds[previous]) {
            return;
          }
          const stream = await this.object(base, `builds/${previous}/configurations.json`, signal, true);
          if (!stream) {
            return;
          }
          request.builds[previous] = { manifest: JSON.parse(await text(stream)) };
          date = previous;
          break;
        }
        default: {
          return;
        }
      }
    }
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
  ) {
    const cancel = new AbortController();
    const transferSignal = AbortSignal.any([signal, cancel.signal]);
    const objects = files.objects.values();
    const transfer = async () => {
      for (const object of objects) {
        transferSignal.throwIfAborted();
        const dir = join(destination, dirname(object.path));
        await mkdir(dir, { recursive: true });
        const stream = (await this.object(base, `builds/${manifest.build.date}/${object.path}`, transferSignal))!;
        if (!object.unit) {
          await pipeline(
            stream,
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
          for await (const chunk of stream) {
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
      Array.from({ length: GeocoderConcurrentDownloads }, () =>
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
