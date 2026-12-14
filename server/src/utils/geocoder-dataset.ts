import type { geocoder } from '@immich/native-core';
import { isEqual } from 'lodash-es';
import { dirname, join } from 'node:path';
import { GEOCODER_SELECTION_UNPUBLISHED } from 'src/constants.js';
import { defaults } from 'src/dtos/config.dto.js';
import { mapSelection } from 'src/dtos/geocoder.dto.js';
import type { GeocoderPreset, SystemMetadataKey } from 'src/enum.js';
import type { GeocoderConfig, GeocoderMirrorRepository } from 'src/repositories/geocoder-mirror.repository.js';
import type { GeocoderRepository, ServingGeneration } from 'src/repositories/geocoder.repository.js';
import type { SystemMetadata } from 'src/types.js';
import { isLocked, type getResolvedConfig } from 'src/utils/config.js';

type GeocoderState = SystemMetadata[SystemMetadataKey.GeocoderState];
export type GeocoderChoice = Pick<GeocoderConfig, 'preset' | 'customize'>;
type InstallPlan = Extract<geocoder.UpdatePlan, { kind: 'patch' | 'fresh' }>;

export const geocoderAxes = {
  region: 'region',
  mode: 'mode',
  quality: 'quality',
  poiTier: 'poi_tier',
  water: 'water',
  names: 'names',
} as const satisfies Record<keyof GeocoderConfig['customize'], keyof geocoder.Selection>;
export type GeocoderAxis = keyof typeof geocoderAxes;

export const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));
const breaksConstraint = (manifest: geocoder.Manifest, error: unknown) =>
  manifest.constraints?.some(({ id }) => errorMessage(error).startsWith(`${id}: `));

export const isSameGeocoderChoice = (a: GeocoderChoice, b: GeocoderChoice) =>
  a.preset === b.preset && isEqual(a.customize, b.customize);

export const isCustomGeocoderChoice = (
  customize: GeocoderConfig['customize'],
  base: Partial<Record<GeocoderAxis, string>> | null,
  locked: ReadonlySet<string>,
) =>
  (Object.keys(geocoderAxes) as GeocoderAxis[]).some(
    (axis) => customize[axis] !== null && (!locked.has(axis) || customize[axis] !== base?.[axis]),
  );

export const lockedGeocoderAxes = ({ fields }: Awaited<ReturnType<typeof getResolvedConfig>>) =>
  new Set(
    Object.keys(geocoderAxes).filter((axis) => {
      const field = fields[`reverseGeocoding.geocoder.customize.${axis}`];
      return !!field && isLocked(field);
    }),
  );

export function resolveGeocoderSelection(
  geocoderRepository: GeocoderRepository,
  manifest: geocoder.Manifest,
  choice: GeocoderChoice,
) {
  try {
    return geocoderRepository.resolveSelection(manifest, choice);
  } catch (error) {
    throw breaksConstraint(manifest, error) ? new Error(GEOCODER_SELECTION_UNPUBLISHED) : error;
  }
}

export function geocoderPresetDefaults(
  geocoderRepository: GeocoderRepository,
  manifest: geocoder.Manifest | null,
  preset: GeocoderPreset,
  seed: geocoder.Stamp | null,
) {
  if (!manifest) {
    return seed?.preset === preset ? mapSelection(seed.selection) : null;
  }
  try {
    const choice = { preset, customize: defaults.reverseGeocoding.geocoder.customize };
    return mapSelection(resolveGeocoderSelection(geocoderRepository, manifest, choice));
  } catch {
    return null;
  }
}

export async function isBadGeneration(
  geocoderRepository: GeocoderRepository,
  root: string,
  state: GeocoderState | null,
) {
  if (!state?.badGeneration) {
    return false;
  }

  const pointer = await geocoderRepository.current(root);
  return pointer ? pointer === state.badGeneration : state.badGeneration.startsWith('bundled-');
}

export async function servingPlanInputs(
  geocoderRepository: GeocoderRepository,
  root: string,
  serving: ServingGeneration | null,
  bad: boolean,
) {
  return {
    local: bad || geocoderRepository.openError ? null : (serving?.stamp ?? null),
    baseCopyBytes:
      serving && !(await geocoderRepository.canLink(root, join(serving.path, '.generation.json')))
        ? serving.dataBytes
        : 0,
  };
}

export async function servingUpdateRequest(
  geocoderRepository: GeocoderRepository,
  root: string,
  mirror: string,
  serving: ServingGeneration,
  fresh: geocoder.PlanRequest,
  bad: boolean,
) {
  const date = fresh.latest.latest;
  const previous = fresh.builds[date].manifest.build.previous;
  const { local, baseCopyBytes } = await servingPlanInputs(geocoderRepository, root, serving, bad);
  const request: geocoder.PlanRequest = {
    ...fresh,
    builds: { [date]: { ...fresh.builds[date] } },
    // at the latest build, size the next update like the last one by planning from the build before
    local: local && local.buildDate >= date && previous ? { ...local, buildDate: previous } : local,
    baseCopyBytes,
  };
  const { wanted, searchBytes, searchScratch } = request;
  const key = JSON.stringify([
    mirror,
    fresh.latest,
    serving.name,
    request.local,
    baseCopyBytes,
    wanted,
    searchBytes,
    searchScratch,
  ]);
  return { request, key };
}

export async function loadGeocoderChain(
  geocoderRepository: GeocoderRepository,
  geocoderMirrorRepository: GeocoderMirrorRepository,
  base: string,
  request: geocoder.PlanRequest,
  signal: AbortSignal,
) {
  let date = request.latest.latest;
  while (true) {
    signal.throwIfAborted();
    const decision = geocoderRepository.planUpdate(request);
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
        const checksums = await geocoderMirrorRepository.readText(base, prefix + 'checksums.sha256', signal);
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
        const files = geocoderRepository.resolve(build.manifest, request.wanted, false);
        build.patchSizes = {};
        for (const dir of new Set(Object.values(files.files).map(({ source }) => dirname(source)))) {
          const path = `${dir}/patch.gcpatch`;
          const size = await geocoderMirrorRepository.size(base, prefix + path, signal);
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
        const manifest = await geocoderMirrorRepository.readText(
          base,
          `builds/${previous}/configurations.json`,
          signal,
        );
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
  geocoderRepository: GeocoderRepository,
  root: string,
  request: geocoder.PlanRequest,
  plan: InstallPlan,
) {
  if (await geocoderRepository.canLink(root)) {
    return 0;
  }
  const dates = plan.kind === 'patch' ? plan.dates : [request.latest.latest];
  return Math.max(
    ...dates.map((date) => {
      const { files } = geocoderRepository.resolve(
        request.builds[date].manifest,
        request.wanted,
        plan.kind === 'fresh',
      );
      return Object.values(files).reduce((bytes, file) => bytes + file.size, 0);
    }),
  );
}

export async function sizeServingUpdate(
  geocoderRepository: GeocoderRepository,
  geocoderMirrorRepository: GeocoderMirrorRepository,
  root: string,
  mirror: string,
  request: geocoder.PlanRequest,
  signal: AbortSignal,
) {
  await loadGeocoderChain(geocoderRepository, geocoderMirrorRepository, mirror, request, signal);
  const plan = geocoderRepository.planUpdate(request);
  return plan.kind === 'patch' || plan.kind === 'fresh'
    ? plan.disk.total + (await assemblyCopyBytes(geocoderRepository, root, request, plan))
    : null;
}
