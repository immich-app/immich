import type { geocoder } from '@immich/native-core';
import { Injectable } from '@nestjs/common';
import { isEqual } from 'lodash-es';
import { dirname } from 'node:path';
import {
  GEOCODER_HOST_ONLY_POI_TIER,
  GEOCODER_NIGHTLY_METADATA_TIMEOUT,
  GEOCODER_NIGHTLY_RETRY_INTERVAL,
  GEOCODER_SEARCH_SIZES_MISSING,
  GEOCODER_UPDATE_CHAIN_TIMEOUT,
  GEOCODER_VALIDATION_TIMEOUT,
} from 'src/constants.js';
import { defaults } from 'src/dtos/config.dto.js';
import {
  GeocoderPresetsQueryDto,
  GeocoderPresetsResponseDto,
  GeocoderUpdateEstimatesSchema,
  mapSelection,
  mapSelectionPart,
} from 'src/dtos/geocoder.dto.js';
import { GeocoderPreset, SystemMetadataKey } from 'src/enum.js';
import type { GeocoderConfig, GeocoderMirrorRepository } from 'src/repositories/geocoder-mirror.repository.js';
import type { ServingGeneration } from 'src/repositories/geocoder.repository.js';
import { BaseService } from 'src/services/base.service.js';
import { asGeocoderConfig, cachedGeocoderManifest, geocoderPaths } from 'src/utils/geocode.js';
import {
  assemblyCopyBytes,
  errorMessage,
  geocoderAxes,
  geocoderPresetDefaults,
  isBadGeneration,
  isCustomGeocoderChoice,
  lockedGeocoderAxes,
  resolveGeocoderSelection,
  servingUpdateRequest,
  sizeServingUpdate,
  type GeocoderAxis,
} from 'src/utils/geocoder-dataset.js';

type PatchHop = Awaited<ReturnType<GeocoderMirrorRepository['patchHop']>>;
type NightlyFigures = Partial<Record<GeocoderPreset, number>>;
type PresetCard = GeocoderPresetsResponseDto['presets'][number];

const isCustomized = (customize: GeocoderConfig['customize']) =>
  Object.values(customize).some((value) => value !== null);

@Injectable()
export class GeocoderPresetService extends BaseService {
  private nightlyCache?: {
    mirror: string;
    date: string;
    figures: NightlyFigures;
    retryAfter: number;
    pending?: Promise<NightlyFigures>;
  };
  private servingUpdate?: {
    key: string;
    bytes?: number | null;
    retryAfter: number;
    pending?: Promise<void>;
  };
  private get paths() {
    return geocoderPaths(this.configRepository);
  }

  getLegacyCount() {
    return this.assetJobRepository.countLegacyGeocodedPhotos();
  }

  async getPresets(dto: GeocoderPresetsQueryDto): Promise<GeocoderPresetsResponseDto> {
    const { reverseGeocoding } = await this.getConfig({ withCache: true });
    const config = asGeocoderConfig(reverseGeocoding);
    const customize = Object.fromEntries(
      Object.keys(geocoderAxes).map((axis) => [axis, dto[axis as GeocoderAxis] ?? null]),
    ) as GeocoderConfig['customize'];
    const online = (dto.updates ?? config.updates) === 'mirror';
    const signal = AbortSignal.timeout(GEOCODER_VALIDATION_TIMEOUT);
    const [target, volume] = await Promise.all([
      online ? this.geocoderMirrorRepository.target(config.mirrorUrl, signal).catch(() => null) : null,
      this.geocoderRepository.disk(this.paths.root).catch(() => null),
    ]);
    let manifest = online ? (target?.manifest ?? null) : await this.cachedManifest(config);
    const seed = await this.geocoderRepository.seedInfo(this.paths.seed, this.paths.root, manifest);
    const seedBytes = seed?.bytes ?? null;
    const customized = isCustomized(customize);
    const cards = () =>
      Promise.all(
        Object.values(GeocoderPreset).map((preset) =>
          this.presetCard({ ...config, preset, customize }, manifest, seed?.stamp ?? null, seedBytes, target?.latest),
        ),
      );
    let presets = await cards();
    const malformedCatalog = !customized && presets.some((card) => card.error && !card.selection);
    if (malformedCatalog) {
      manifest = null;
      presets = await cards();
    }
    const figures =
      manifest && target && !customized && dto.includeNightly !== false
        ? await this.nightlyFigures(config, target, dto.refreshNightly)
        : undefined;
    const locked = lockedGeocoderAxes(await this.getResolvedConfig({ withCache: true }));
    const fileSet = Object.fromEntries(
      Object.keys(geocoderAxes).map((axis) => [axis, locked.has(axis) ? config.customize[axis as GeocoderAxis] : null]),
    ) as GeocoderConfig['customize'];
    const base = manifest ?? (await this.cachedManifest(config));
    for (const card of presets) {
      card.nightlyBytes = figures?.[card.preset] ?? null;
      card.custom = isCustomGeocoderChoice(
        fileSet,
        geocoderPresetDefaults(this.geocoderRepository, base, card.preset, seed?.stamp ?? null),
        locked,
      );
    }
    return {
      freeBytes: volume?.availableBytes ?? null,
      seedDiskBytes: seedBytes,
      catalogDate: manifest?.build.date ?? null,
      seedDate: seed?.stamp.buildDate ?? null,
      presets,
      axes: Object.fromEntries(
        Object.entries(geocoderAxes).map(([axis, key]) => [axis, manifest ? this.axisValues(manifest, key) : []]),
      ) as GeocoderPresetsResponseDto['axes'],
      constraints: (manifest?.constraints ?? []).map(({ when, requires }) => ({
        when: mapSelectionPart(when),
        requires: mapSelectionPart(requires),
      })),
    };
  }

  private cachedManifest(config: GeocoderConfig) {
    return cachedGeocoderManifest(this.geocoderRepository, this.paths.root, config.mirrorUrl);
  }

  private axisValues(manifest: geocoder.Manifest, key: keyof geocoder.Selection) {
    const values = Object.entries(manifest.axes[key]?.values ?? {}) as [
      string,
      {
        label?: string;
        order?: number;
        count?: number;
        count_by_region?: Record<string, number>;
        precision_m?: number;
      },
    ][];
    return values
      .filter(([value]) => key !== 'poi_tier' || value !== GEOCODER_HOST_ONLY_POI_TIER)
      .toSorted(([, a], [, b]) => (a.order ?? 0) - (b.order ?? 0))
      .map(([value, { label = value, count, count_by_region: countByRegion, precision_m: precisionMeters }]) => ({
        value,
        label,
        count,
        countByRegion,
        precisionMeters,
      }));
  }

  private nightlyFigures(
    config: GeocoderConfig,
    target: Awaited<ReturnType<GeocoderMirrorRepository['target']>>,
    refresh = false,
  ) {
    const { mirrorUrl: mirror } = config;
    const date = target.latest.latest;
    if (this.nightlyCache?.mirror !== mirror || this.nightlyCache.date !== date) {
      this.nightlyCache = { mirror, date, figures: {}, retryAfter: 0 };
    }
    const cache = this.nightlyCache;
    if (cache.pending) {
      return cache.pending;
    }

    const missing = Object.values(GeocoderPreset).filter((preset) => cache.figures[preset] === undefined);
    if (missing.length === 0 || (!refresh && Date.now() < cache.retryAfter)) {
      return cache.figures;
    }

    const signal = AbortSignal.timeout(GEOCODER_NIGHTLY_METADATA_TIMEOUT);
    const deadline = new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
    const read = async () => {
      const hop = await this.geocoderMirrorRepository.patchHop(mirror, target, signal);
      if (!hop) {
        return;
      }
      await Promise.allSettled(
        missing.map(async (preset) => {
          const choice = { ...config, preset, customize: defaults.reverseGeocoding.geocoder.customize };
          const wanted = resolveGeocoderSelection(this.geocoderRepository, target.manifest, choice);
          const budget = this.geocoderRepository.searchBudget(target.manifest, wanted);
          if (!budget) {
            return;
          }
          const request = {
            latest: target.latest,
            builds: { [date]: { manifest: target.manifest } },
            wanted,
            ...budget,
            local: null,
          };
          const bytes = await this.nightlyBytes(choice, request, hop);
          if (!signal.aborted && bytes !== null) {
            cache.figures[preset] = bytes;
          }
        }),
      );
    };
    cache.pending = Promise.race([read(), deadline])
      .catch(() => {})
      .then(() => {
        cache.retryAfter = Date.now() + GEOCODER_NIGHTLY_RETRY_INTERVAL;
        cache.pending = undefined;
        return cache.figures;
      });
    return cache.pending;
  }

  private async nightlyBytes(config: GeocoderConfig, request: geocoder.PlanRequest, hop: NonNullable<PatchHop>) {
    const { previousManifest, checksums } = hop;
    const { latest, wanted } = request;
    const build = request.builds[latest.latest];
    const files = this.geocoderRepository.resolve(build.manifest, wanted, false);
    const patchSizes: Record<string, number> = {};
    for (const dir of new Set(Object.values(files.files).map(({ source }) => dirname(source)))) {
      const path = `${dir}/patch.gcpatch`;
      const size = await hop.size(path);
      if (size === undefined) {
        return null;
      }
      patchSizes[path] = size;
    }
    const plan = this.geocoderRepository.planUpdate({
      ...request,
      builds: { [latest.latest]: { ...build, checksums, patchSizes } },
      local: {
        buildDate: previousManifest.build.date,
        buildVersion: previousManifest.build.version,
        patchVersion: previousManifest.build.patch_version,
        preset: config.preset,
        selection: resolveGeocoderSelection(this.geocoderRepository, previousManifest, config),
      },
    });
    return plan.kind === 'patch' ? plan.bytes : null;
  }

  private async presetCard(
    config: GeocoderConfig,
    manifest: geocoder.Manifest | null,
    seed: geocoder.Stamp | null,
    seedBytes: number | null,
    latest?: geocoder.PlanRequest['latest'],
  ): Promise<PresetCard> {
    const bundled = !!seed && this.geocoderRepository.matchesStamp(config, seed, null);
    const card: PresetCard = {
      preset: config.preset,
      available: false,
      bundled,
      selection: null,
      downloadBytes: null,
      diskBytes: null,
      updateBytes: null,
      updateBytesPending: false,
      nightlyBytes: null,
      updateSeconds: null,
      custom: false,
    };
    const fallback = bundled
      ? { ...card, available: true, selection: mapSelection(seed.selection), diskBytes: seedBytes }
      : card;
    if (!manifest) {
      return fallback;
    }
    const offered = manifest.presets.find(
      ({ id, audience }) =>
        id === config.preset && (Array.isArray(audience) ? audience.includes('immich') : audience === 'immich'),
    );
    if (!offered) {
      return fallback;
    }

    try {
      const wanted = resolveGeocoderSelection(this.geocoderRepository, manifest, config);
      const { date, version, patch_version } = manifest.build;
      const budget = this.geocoderRepository.searchBudget(manifest, wanted);
      const serving = this.geocoderRepository.serving();
      let downloadBytes: number;
      let diskBytes =
        serving?.source === 'live' && this.geocoderRepository.matchesStamp(config, serving.stamp, manifest)
          ? serving.bytes
          : bundled
            ? seedBytes
            : null;
      let updateBytes = null;
      let updateBytesPending = false;
      if (budget) {
        const request: geocoder.PlanRequest = {
          latest: latest ?? { latest: date, oldest_patches: date, build_version: version, patch_version },
          builds: { [date]: { manifest } },
          local: null,
          wanted,
          ...budget,
        };
        const plan = this.geocoderRepository.planUpdate(request);
        if (plan.kind !== 'fresh') {
          throw new Error(`Unexpected ${plan.kind} plan for a fresh install`);
        }
        downloadBytes = plan.bytes;
        diskBytes ??= plan.disk.staging;
        const updating = latest && serving && this.geocoderRepository.matchesStamp(config, serving.stamp, manifest);
        const servingUpdate = updating ? await this.servingUpdateBytes(config.mirrorUrl, serving, request) : undefined;
        updateBytes = servingUpdate
          ? servingUpdate.bytes
          : plan.disk.total + (await assemblyCopyBytes(this.geocoderRepository, this.paths.root, request, plan));
        updateBytesPending = !!servingUpdate?.pending;
      } else {
        downloadBytes = this.geocoderRepository
          .resolve(manifest, wanted, true)
          .objects.reduce((sum, object) => sum + object.bytes, 0);
      }
      const preset = isEqual(wanted, offered.selections) ? offered : undefined;
      const estimates =
        preset && 'update_estimates' in preset
          ? GeocoderUpdateEstimatesSchema.safeParse(preset.update_estimates).data
          : null;
      return {
        ...card,
        recommendedMemoryBytes:
          preset &&
          'recommended_memory_bytes' in preset &&
          typeof preset.recommended_memory_bytes === 'number' &&
          Number.isSafeInteger(preset.recommended_memory_bytes) &&
          preset.recommended_memory_bytes >= 0
            ? preset.recommended_memory_bytes
            : undefined,

        updateSeconds: estimates ? { ssd: estimates.ssd_seconds, hdd: estimates.hdd_seconds } : null,
        available: true,
        selection: mapSelection(wanted),
        downloadBytes,
        diskBytes,
        updateBytes,
        updateBytesPending,
        ...(!budget && !bundled && { error: GEOCODER_SEARCH_SIZES_MISSING }),
      };
    } catch (error) {
      return { ...card, available: true, error: errorMessage(error) };
    }
  }

  private async servingUpdateBytes(
    mirror: string,
    serving: ServingGeneration,
    fresh: geocoder.PlanRequest,
  ): Promise<{ bytes: number | null; pending: boolean } | undefined> {
    const { root } = this.paths;
    let inputs;
    try {
      const state = await this.systemMetadataRepository.get(SystemMetadataKey.GeocoderState);
      const bad = await isBadGeneration(this.geocoderRepository, root, state);
      inputs = { state, ...(await servingUpdateRequest(this.geocoderRepository, root, mirror, serving, fresh, bad)) };
    } catch (error) {
      this.logger.debug(`Sizing the next update of the serving dataset: ${errorMessage(error)}`);
      return { bytes: null, pending: false };
    }
    const { state, request, key } = inputs;
    if (state?.servingUpdate?.key === key) {
      const { bytes } = state.servingUpdate;
      return bytes === null ? undefined : { bytes, pending: false };
    }
    if (this.servingUpdate?.key !== key) {
      this.servingUpdate = { key, retryAfter: 0 };
    }
    const cache = this.servingUpdate;
    if (cache.bytes === undefined && !cache.pending && Date.now() >= cache.retryAfter) {
      cache.pending = sizeServingUpdate(
        this.geocoderRepository,
        this.geocoderMirrorRepository,
        root,
        mirror,
        request,
        AbortSignal.timeout(GEOCODER_UPDATE_CHAIN_TIMEOUT),
      )
        .then((bytes) => {
          cache.bytes = bytes;
        })
        .catch((error: unknown) => {
          this.logger.debug(`Sizing the next update of the serving dataset: ${errorMessage(error)}`);
          cache.retryAfter = Date.now() + GEOCODER_NIGHTLY_RETRY_INTERVAL;
        })
        .finally(() => {
          cache.pending = undefined;
        });
    }
    if (cache.pending) {
      const signal = AbortSignal.timeout(GEOCODER_NIGHTLY_METADATA_TIMEOUT);
      const deadline = new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
      await Promise.race([cache.pending, deadline]);
    }
    if (cache.bytes === null) {
      return;
    }
    return { bytes: cache.bytes ?? null, pending: !!cache.pending };
  }
}
