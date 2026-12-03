import type { geocoder } from '@immich/native-core';
import { dirname, join } from 'node:path';
import type { GeocoderMirrorRepository } from 'src/repositories/geocoder-mirror.repository.js';
import type { GeocoderRepository } from 'src/repositories/geocoder.repository.js';

export async function loadGeocoderChain(mirror: GeocoderMirrorRepository, datasets: GeocoderRepository, base: string, request: geocoder.PlanRequest, signal: AbortSignal) {
    let date = request.latest.latest;
    for (;;) {
      signal.throwIfAborted();
      const decision = datasets.planUpdate(request);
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
          const checksums = await mirror.readText(base, prefix + 'checksums.sha256', signal);
          if (!checksums) {
            return;
          }
          build.checksums = checksums;
          break;
        }
        case 'patch': {
          if (build.patchSizes) {
            return;
          }
          const files = datasets.resolve(build.manifest, request.wanted, false);
          build.patchSizes = {};
          for (const dir of new Set(Object.values(files.files).map(({ source }) => dirname(source)))) {
            const path = `${dir}/patch.gcpatch`;
            const size = await mirror.size(base, prefix + path, signal);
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
          const manifest = await mirror.readText(base, `builds/${previous}/configurations.json`, signal);
          if (!manifest) {
            return;
          }
          request.builds[previous] = { manifest: JSON.parse(manifest) };
          date = previous;
          break;
        }
        default: {
          return;
        }
      }
    }
  }

export async function assemblyCopyBytes(
    datasets: GeocoderRepository,
    root: string,
    request: geocoder.PlanRequest,
    plan: Extract<geocoder.UpdatePlan, { kind: 'patch' | 'fresh' }>,
  ) {
    if (await datasets.canLink(root, join(root, '.lock'))) {
      return 0;
    }
    const dates = plan.kind === 'patch' ? plan.dates : [request.latest.latest];
    return Math.max(
      ...dates.map((date) => {
        const { files } = datasets.resolve(request.builds[date].manifest, request.wanted, plan.kind === 'fresh');
        return Object.values(files).reduce((bytes, file) => bytes + file.size, 0);
      }),
    );
  }

