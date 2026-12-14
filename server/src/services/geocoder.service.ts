import type { geocoder } from '@immich/native-core';
import { BadRequestException, Injectable } from '@nestjs/common';
import AsyncLock from 'async-lock';
import { isEqual } from 'lodash-es';
import { dirname, join } from 'node:path';
import {
  GEOCODER_AUDIT_INTERVAL,
  GEOCODER_CLEANUP_DELAY,
  GEOCODER_HOST_ONLY_POI_TIER,
  GEOCODER_LOCK_WARNING,
  GEOCODER_NIGHTLY_METADATA_TIMEOUT,
  GEOCODER_NIGHTLY_RETRY_INTERVAL,
  GEOCODER_PLACE_SEARCH_BUILDING_WARNING,
  GEOCODER_PLACE_SEARCH_WARNING,
  GEOCODER_PROGRESS_INTERVAL,
  GEOCODER_RECONCILE_CRON,
  GEOCODER_SEARCH_SIZES_MISSING,
  GEOCODER_SEED_SEARCH_DIR,
  GEOCODER_SELECTION_UNPUBLISHED,
  GEOCODER_UPDATE_CHAIN_TIMEOUT,
  GEOCODER_VALIDATION_TIMEOUT,
  GEOCODER_WEEKLY_AUDIT_BYTES,
} from 'src/constants.js';
import { OnEvent, OnJob } from 'src/decorators.js';
import { defaults } from 'src/dtos/config.dto.js';
import {
  GeocodeRequestCreateDto,
  GeocodeRequestResponseDto,
  GeocoderPresetsQueryDto,
  GeocoderPresetsResponseDto,
  mapGeocoderCredit,
  mapGeocoderStatus,
  mapSelection,
  mapSelectionPart,
  updateEstimatesSchema,
  type GeocoderDownloadCancelDto,
  type GeocoderStatusResponseDto,
} from 'src/dtos/geocoder.dto.js';
import {
  BootstrapEventPriority,
  DatabaseLock,
  GeocoderPhase,
  GeocoderPlaceSearch,
  GeocoderPreset,
  GeocoderPresetSchema,
  ImmichWorker,
  JobName,
  JobStatus,
  QueueName,
  SystemMetadataKey,
} from 'src/enum.js';
import type { AssetGeocodeUpdate } from 'src/repositories/asset.repository.js';
import type { ArgOf } from 'src/repositories/event.repository.js';
import type {
  DatasetManifest,
  GeocoderConfig,
  GeocoderMirrorRepository,
} from 'src/repositories/geocoder-mirror.repository.js';
import type { DatasetPaths, ServingGeneration } from 'src/repositories/geocoder.repository.js';
import { Resource } from 'src/resource-paths.js';
import { BaseService } from 'src/services/base.service.js';
import type { GeocodingRequest, JobOf, SystemMetadata } from 'src/types.js';
import { isLocked } from 'src/utils/config.js';
import {
  asGeocoderConfig,
  asGeocodingTarget,
  cachedGeocoderManifest,
  geocoderCheckJob,
  geocoderInstallKey,
  geocoderPaths,
  geocodingTarget,
  isSameGeocodingTarget,
  resolveLocation,
} from 'src/utils/geocode.js';
import { batched, handlePromiseError } from 'src/utils/misc.js';

type SeedChoice = { config: SelectionChoice; selection: geocoder.Selection };
type State = SystemMetadata[SystemMetadataKey.GeocoderState];
type Patch = Extract<geocoder.UpdatePlan, { kind: 'patch' }>;
type SelectionChoice = Pick<GeocoderConfig, 'preset' | 'customize'>;
type PatchHop = Awaited<ReturnType<GeocoderMirrorRepository['patchHop']>>;
type NightlyFigures = Partial<Record<GeocoderPreset, number>>;
type PresetCard = GeocoderPresetsResponseDto['presets'][number];
const stateKey = SystemMetadataKey.GeocoderState;
const requestKey = SystemMetadataKey.GeocodeRequest;
const axes = {
  region: 'region',
  mode: 'mode',
  quality: 'quality',
  poiTier: 'poi_tier',
  water: 'water',
  names: 'names',
} as const satisfies Record<keyof GeocoderConfig['customize'], keyof geocoder.Selection>;
const isSameChoice = (a: SelectionChoice, b: SelectionChoice) =>
  a.preset === b.preset && isEqual(a.customize, b.customize);
const isCustomized = (customize: GeocoderConfig['customize']) =>
  Object.values(customize).some((value) => value !== null);
type Axis = keyof typeof axes;
/** Custom: an option the admin set, or an option the config file sets to a value other than the base preset's. */
const isCustomChoice = (
  customize: GeocoderConfig['customize'],
  base: Partial<Record<Axis, string>> | null,
  locked: ReadonlySet<string>,
) =>
  (Object.keys(axes) as Axis[]).some(
    (axis) => customize[axis] !== null && (!locked.has(axis) || customize[axis] !== base?.[axis]),
  );
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

@Injectable()
export class GeocoderService extends BaseService {
  private nightlyCache?: {
    mirror: string;
    date: string;
    figures: NightlyFigures;
    retryAfter: number;
    pending?: Promise<NightlyFigures>;
  };
  /** The free space for updates of the serving dataset, for one serving stamp and latest build. */
  private servingUpdate?: {
    key: string;
    bytes?: number | null;
    retryAfter: number;
    pending?: Promise<void>;
  };
  private readerLock = new AsyncLock();
  private quarantined = new Set<string>();
  private downloadingCheck?: string;
  private active?: { config: GeocoderConfig; cancel: AbortController };
  private scheduled = false;
  private openError?: string;
  private selectionError?: string;
  private enabled = false;
  private configured?: GeocoderConfig;
  private get paths() {
    return geocoderPaths(this.configRepository);
  }

  @OnEvent({
    name: 'AppBootstrap',
    priority: BootstrapEventPriority.GeocoderService,
    workers: [ImmichWorker.Microservices],
  })
  async holdMetadataExtraction() {
    await this.jobRepository.pause(QueueName.MetadataExtraction);
  }

  @OnEvent({ name: 'ConfigInit' })
  async onBootstrap({ newConfig }: ArgOf<'ConfigInit'>) {
    try {
      const config = asGeocoderConfig(newConfig.reverseGeocoding);
      await this.configure(config);
      if (this.worker === ImmichWorker.Microservices && config.enabled && config.updates === 'mirror') {
        await this.jobRepository.queue(
          await geocoderCheckJob(
            this.geocoderRepository,
            this.configRepository,
            this.cryptoRepository,
            newConfig.reverseGeocoding,
          ),
        );
      }
    } finally {
      if (this.worker === ImmichWorker.Microservices) {
        await this.jobRepository.resume(QueueName.MetadataExtraction);
      }
    }
  }

  @OnEvent({ name: 'ConfigValidate' })
  async validate({ newConfig, oldConfig }: ArgOf<'ConfigValidate'>) {
    const config = asGeocoderConfig(newConfig.reverseGeocoding);
    if (!config.enabled || isEqual(config, asGeocoderConfig(oldConfig.reverseGeocoding))) {
      return;
    }
    const manifest = await this.cachedManifest(config);
    const wanted = await this.knownSelection(config, manifest);
    if (config.updates === 'mirror') {
      if (
        !wanted ||
        oldConfig.reverseGeocoding.geocoder.updates === 'off' ||
        oldConfig.reverseGeocoding.geocoder.mirrorUrl !== config.mirrorUrl
      ) {
        await this.target(config, AbortSignal.timeout(GEOCODER_VALIDATION_TIMEOUT));
      }
    } else if (!wanted || (!this.servingSelection(config, manifest) && !(await this.seedSelection(config, manifest)))) {
      throw new Error('Configure a dataset mirror to install this selection');
    }
  }

  private async target(config: GeocoderConfig, signal: AbortSignal) {
    const { latest, manifest } = await this.geocoderMirrorRepository.target(config.mirrorUrl, signal);
    return { latest, manifest, wanted: this.resolveSelection(manifest, config) };
  }

  /** The catalog names the rule a selection breaks by its id, which is for the catalog's authors rather than the admin. */
  private resolveSelection(manifest: geocoder.Manifest, config: SelectionChoice) {
    try {
      return this.geocoderRepository.resolveSelection(manifest, config);
    } catch (error) {
      const message = errorMessage(error);
      throw manifest.constraints?.some(({ id }) => message.startsWith(`${id}: `))
        ? new Error(GEOCODER_SELECTION_UNPUBLISHED)
        : error;
    }
  }

  private cachedManifest(config: GeocoderConfig) {
    return cachedGeocoderManifest(this.geocoderRepository, this.paths.root, config.mirrorUrl);
  }

  private async seedSelection(config: GeocoderConfig, manifest: geocoder.Manifest | null) {
    const stamp = await this.geocoderRepository.seedStamp(this.paths.seed);
    return stamp && this.geocoderRepository.matchesStamp(config, stamp, manifest) ? stamp.selection : null;
  }

  private async chooseSeed(config: GeocoderConfig, manifest: geocoder.Manifest | null) {
    const selection = await this.seedSelection(config, manifest);
    return selection ? { config, selection } : undefined;
  }

  /** Chosen afresh for each reader reload, because a check can re-cache the catalog the choice depends on. */
  private async preferredSeed(config: GeocoderConfig, manifest?: geocoder.Manifest) {
    try {
      return await this.chooseSeed(config, manifest ?? (await this.cachedManifest(config)));
    } catch (error) {
      this.logger.warn(`Comparing the bundled geocoder dataset with the saved selection: ${error}`);
    }
  }

  private async lockedAxes() {
    const { fields } = await this.getResolvedConfig({ withCache: true });
    return new Set(
      Object.keys(axes).filter((axis) => {
        const field = fields[`reverseGeocoding.geocoder.customize.${axis}`];
        return !!field && isLocked(field);
      }),
    );
  }

  private presetDefaults(manifest: geocoder.Manifest | null, preset: GeocoderPreset, seed: geocoder.Stamp | null) {
    if (!manifest) {
      // Without a catalog, the bundled seed is the only record of a preset's own options.
      return seed?.preset === preset ? mapSelection(seed.selection) : null;
    }
    try {
      const choice = { preset, customize: defaults.reverseGeocoding.geocoder.customize };
      return mapSelection(this.resolveSelection(manifest, choice));
    } catch {
      return null;
    }
  }

  private async isCustom({ preset, customize }: SelectionChoice, manifest: geocoder.Manifest | null) {
    const seed = manifest ? null : await this.geocoderRepository.seedStamp(this.paths.seed);
    return isCustomChoice(customize, this.presetDefaults(manifest, preset, seed), await this.lockedAxes());
  }

  private servingSelection(config: GeocoderConfig, manifest: geocoder.Manifest | null) {
    const serving = this.geocoderRepository.serving();
    return serving && this.geocoderRepository.matchesStamp(config, serving.stamp, manifest)
      ? serving.stamp.selection
      : null;
  }

  private async knownSelection(config: GeocoderConfig, manifest: geocoder.Manifest | null) {
    if (manifest) {
      try {
        return this.resolveSelection(manifest, config);
      } catch {
        return null;
      }
    }
    return this.servingSelection(config, manifest) ?? this.seedSelection(config, manifest);
  }

  @OnEvent({ name: 'ConfigUpdate', server: true })
  async onConfigUpdate({ newConfig, oldConfig }: ArgOf<'ConfigUpdate'>) {
    const config = asGeocoderConfig(newConfig.reverseGeocoding);
    if (isEqual(config, asGeocoderConfig(oldConfig.reverseGeocoding))) {
      return;
    }

    // The saving process queues the install, so a run may already reconcile the saved selection when this arrives.
    if (!isEqual(this.active?.config, config)) {
      this.active?.cancel.abort();
    }
    await this.configure(config);
  }

  /** Runs only in the saving process, so the install is queued before the save returns and the first status poll sees it. */
  @OnEvent({ name: 'ConfigUpdate' })
  async onSelectionSaved({ oldConfig, newConfig }: ArgOf<'ConfigUpdate'>) {
    const config = asGeocoderConfig(newConfig.reverseGeocoding);
    if (
      config.enabled &&
      config.updates === 'mirror' &&
      !isEqual(config, asGeocoderConfig(oldConfig.reverseGeocoding))
    ) {
      await this.jobRepository.queue(
        await geocoderCheckJob(
          this.geocoderRepository,
          this.configRepository,
          this.cryptoRepository,
          newConfig.reverseGeocoding,
        ),
      );
    }
  }

  private async configure(config: GeocoderConfig) {
    if (this.scheduled) {
      this.cronRepository.update({ name: 'geocoder-reconcile', start: false });
    }
    this.enabled = config.enabled;
    this.configured = config;
    this.selectionError = undefined;
    this.openError = undefined;
    if (!this.enabled) {
      await this.readerLock.acquire('reader', () => this.geocoderRepository.close());
      if (this.worker === ImmichWorker.Microservices) {
        try {
          await this.dropGeocodeRequest();
        } catch (error) {
          this.logger.warn(`Dropping the requested re-geocode: ${error}`);
        }
      }
      return;
    }
    // With updates on, the next check reports a bad catalog or seed and clears it once it succeeds.
    if (config.updates === 'off') {
      try {
        const manifest = await this.cachedManifest(config);
        if (manifest) {
          this.resolveSelection(manifest, config);
        }
        await this.chooseSeed(config, manifest);
      } catch (error) {
        this.selectionError = String(error);
      }
    }
    try {
      const { unsafeLocks } = await this.geocoderRepository.disk(this.paths.root);
      if (unsafeLocks) {
        this.logger.warn(GEOCODER_LOCK_WARNING);
      }
    } catch (error) {
      this.logger.warn(`Checking geocoder volume: ${error}`);
    }
    await this.reload(true);
    if (this.scheduled) {
      this.cronRepository.update({ name: 'geocoder-reconcile', start: true });
    } else {
      this.cronRepository.create({
        name: 'geocoder-reconcile',
        expression: GEOCODER_RECONCILE_CRON,
        onTick: () => handlePromiseError(this.reload(), this.logger),
      });
      this.scheduled = true;
    }
    if (this.worker === ImmichWorker.Microservices) {
      await this.jobRepository.queue({ name: JobName.GeocoderCleanup });
    }
    if (config.updates === 'off') {
      try {
        const manifest = await this.cachedManifest(config);
        const desired = await this.knownSelection(config, manifest);
        if (!desired || !this.servingSelection(config, manifest)) {
          this.selectionError = 'Configure a dataset mirror to install this selection';
        }
      } catch (error) {
        this.selectionError = String(error);
      }
    }
  }

  @OnEvent({ name: 'AppShutdown' })
  async onShutdown() {
    this.enabled = false;
    this.active?.cancel.abort();
    if (this.scheduled) {
      this.cronRepository.update({ name: 'geocoder-reconcile', start: false });
    }
    await this.readerLock.acquire('reader', () => this.geocoderRepository.close());
  }

  /** retrySeedSearch also queues a seed search build that failed for this bundled dataset before (at start-up). */
  @OnEvent({ name: 'GeocoderDatasetSwapped', server: true })
  async reload(retrySeedSearch = false) {
    if (!this.enabled) {
      return;
    }
    const state = await this.systemMetadataRepository.get(stateKey);
    if (this.enabled && this.configured) {
      const opened = this.geocoderRepository.serving()?.name;
      await this.openServing(state?.badGeneration, await this.preferredSeed(this.configured));
      // The status and the preset figures describe the dataset the API worker serves.
      if (this.worker === ImmichWorker.Api && this.geocoderRepository.serving()?.name !== opened) {
        this.resourceRepository.send({
          userIds: await this.userRepository.getAdminIds(),
          changed: [Resource.geocoderStatus(), Resource.geocoderPresets()],
        });
      }
    }
    if (!this.enabled || this.worker !== ImmichWorker.Microservices) {
      return;
    }
    try {
      await this.queueSeedSearch(state, retrySeedSearch);
    } catch (error) {
      this.logger.warn(`Queueing the place search build of the bundled dataset: ${error}`);
    }
    try {
      await this.startGeocodeRequest();
    } catch (error) {
      this.logger.warn(`Starting the requested re-geocode: ${error}`);
    }
  }

  private async queueSeedSearch(state: State | null, retry: boolean) {
    const serving = this.geocoderRepository.serving();
    if (serving?.source !== 'bundled' || this.geocoderRepository.hasPlaceSearch()) {
      return;
    }
    const failed = state?.seedSearch?.name === serving.name && state.seedSearch.state === GeocoderPlaceSearch.Error;
    if (!failed || retry) {
      await this.jobRepository.queue({ name: JobName.GeocoderSeedSearch });
    }
  }

  @OnJob({ name: JobName.GeocoderSeedSearch, queue: QueueName.GeocoderDataset })
  async buildSeedSearch() {
    const config = await this.datasetConfig(true);
    if (!config.enabled) {
      return JobStatus.Skipped;
    }
    return this.databaseRepository.withLock(DatabaseLock.GeocoderDataset, async () => {
      const datasets = this.geocoderRepository;
      const serving = datasets.serving();
      if (serving?.source !== 'bundled' || datasets.hasPlaceSearch()) {
        return JobStatus.Skipped;
      }
      const save = async (seedSearch: NonNullable<State['seedSearch']>) => {
        const state = await this.systemMetadataRepository.get(stateKey);
        await this.systemMetadataRepository.set(stateKey, { ...state, seedSearch });
      };
      const { name } = serving;
      const budget = await this.seedSearchBudget(config, serving.stamp);
      if (budget) {
        const { availableBytes } = await datasets.disk(this.paths.root);
        const shortfall = Math.max(0, budget.searchBytes + budget.searchScratch - availableBytes);
        if (shortfall) {
          const error = `Building the place search index needs ${shortfall} more bytes`;
          this.logger.warn(error);
          await save({ name, state: GeocoderPlaceSearch.Error, error, shortfall });
          return JobStatus.Failed;
        }
      }
      await save({ name, state: GeocoderPlaceSearch.Building });
      const started = Date.now();
      try {
        if (!(await datasets.buildSeedSearch())) {
          await save({ name, state: GeocoderPlaceSearch.Unavailable });
          return JobStatus.Skipped;
        }
      } catch (error) {
        await save({ name, state: GeocoderPlaceSearch.Error, error: errorMessage(error) });
        throw error;
      }
      this.logger.log(`Built the place search index of ${name} in ${Date.now() - started} ms`);
      await save({ name, state: GeocoderPlaceSearch.Ready });
      await this.eventRepository.emit('GeocoderSearchReady');
      return JobStatus.Success;
    });
  }

  /** A published search size describes one build's index, so only the catalog of the seed's own build sizes it. */
  private async seedSearchBudget(config: GeocoderConfig, stamp: geocoder.Stamp) {
    const cached = await this.cachedManifest(config);
    if (cached?.build.date === stamp.buildDate) {
      return this.geocoderRepository.searchBudget(cached, stamp.selection);
    }
    if (config.updates !== 'mirror') {
      return null;
    }
    try {
      const source = await this.geocoderMirrorRepository.readText(
        config.mirrorUrl,
        `builds/${stamp.buildDate}/configurations.json`,
        AbortSignal.timeout(GEOCODER_VALIDATION_TIMEOUT),
      );
      const catalog: DatasetManifest | null = source ? JSON.parse(source) : null;
      return catalog?.build.date === stamp.buildDate
        ? this.geocoderRepository.searchBudget(catalog, stamp.selection)
        : null;
    } catch (error) {
      this.logger.debug(`Reading the search sizes of the bundled dataset: ${error}`);
      return null;
    }
  }

  @OnEvent({ name: 'GeocoderSearchReady', server: true })
  async reopenSeedSearch() {
    if (!this.enabled) {
      return;
    }
    await this.readerLock.acquire('reader', () => this.geocoderRepository.reopenSeedSearch());
  }

  private async openServing(badGeneration?: string, seedChoice?: SeedChoice) {
    try {
      this.openError = await this.reloadReader(this.paths, seedChoice, badGeneration);
    } catch (error) {
      this.openError = String(error);
      this.logger.error(`Opening geocoder dataset: ${error}`);
    }
  }

  private reloadReader({ root, seed }: DatasetPaths, seedChoice?: SeedChoice, badGeneration?: string) {
    return this.readerLock.acquire('reader', async () => {
      const datasets = this.geocoderRepository;
      if (badGeneration) {
        this.quarantined.add(badGeneration);
      }
      let serving = datasets.serving();
      if (serving && this.quarantined.has(serving.name)) {
        await datasets.close();
        serving = null;
      }
      let warning: string | undefined;
      try {
        const name = await datasets.current(root);
        if (!name) {
          const generations = await datasets.generations(root);
          if (generations.length > 0) {
            throw new Error('The current geocoder generation pointer is missing');
          }
        }
        if (name && !this.quarantined.has(name)) {
          let useLive = true;
          if (seedChoice) {
            const stamp =
              serving?.name === name ? serving.stamp : await datasets.readStamp(join(root, 'generations', name));
            useLive = datasets.matchesStamp(seedChoice.config, stamp, null, seedChoice.selection);
          }
          if (useLive) {
            if (serving?.name !== name) {
              await datasets.openLive(root, name);
            }
            return;
          }
        }
      } catch (error) {
        warning = String(error);
        if (serving) {
          return warning;
        }
      }
      if (serving?.source !== 'bundled') {
        if (this.quarantined.size > 0) {
          const { buildDate } = await datasets.readStamp(seed);
          if (this.quarantined.has(`bundled-${buildDate}`)) {
            throw new Error('The bundled geocoder dataset failed its integrity audit');
          }
        }
        await datasets.openSeed({ root, seed });
      }
      return warning;
    });
  }

  private async datasetConfig(withCache: boolean) {
    const { reverseGeocoding } = await this.getConfig({ withCache });
    return asGeocoderConfig(reverseGeocoding);
  }

  async cancelDownload({ lastCheck }: GeocoderDownloadCancelDto) {
    this.onDownloadCancel(lastCheck);
    this.websocketRepository.serverSend('GeocoderDownloadCancel', lastCheck);
    this.resourceRepository.send({
      userIds: await this.userRepository.getAdminIds(),
      changed: [Resource.geocoderStatus()],
    });
  }

  @OnEvent({ name: 'GeocoderDownloadCancel', server: true })
  onDownloadCancel(lastCheck: string) {
    if (this.downloadingCheck === lastCheck) this.active?.cancel.abort();
  }

  async getStatus(): Promise<GeocoderStatusResponseDto> {
    const config = await this.datasetConfig(true);
    let serving = this.geocoderRepository.serving();
    const state = await this.systemMetadataRepository.get(stateKey);
    let desiredSelection = null;
    let servingCustom = false;
    let installQueued = false;
    let networkFilesystem = false;
    let mountWarning: string | undefined;
    let error = this.openError ?? this.selectionError ?? state?.error;
    if (config.enabled) {
      try {
        const { network, unsafeLocks } = await this.geocoderRepository.disk(this.paths.root);
        networkFilesystem = network;
        if (unsafeLocks) {
          mountWarning = GEOCODER_LOCK_WARNING;
        }
        const manifest = await this.cachedManifest(config);
        desiredSelection = await this.knownSelection(config, manifest);
        if (serving) {
          const preset = GeocoderPresetSchema.safeParse(serving.stamp.preset).data;
          servingCustom = this.servingSelection(config, manifest)
            ? await this.isCustom(config, manifest)
            : !!preset && !this.geocoderRepository.matchesStamp({ ...config, preset }, serving.stamp, manifest, {});
        }
        if (config.updates === 'mirror') {
          installQueued = await this.jobRepository.isGeocoderInstallPending(
            geocoderInstallKey(config, this.cryptoRepository),
          );
        }
        if (serving?.source === 'bundled') {
          const seed = await this.geocoderRepository.seedInfo(this.paths.seed, this.paths.root, manifest);
          if (seed) serving = { ...serving, bytes: seed.bytes };
        }
      } catch (error_) {
        error = String(error_);
      }
    }
    const request = await this.systemMetadataRepository.get(requestKey);
    const placeSearch = this.placeSearch(serving, state);
    return mapGeocoderStatus(
      {
        enabled: config.enabled,
        desiredPreset: config.preset,
        installQueued,
        credits: this.geocoderRepository.credits().map((credit) => mapGeocoderCredit(credit)),
        geocodeRequest: request
          ? { requestId: request.requestId, preset: request.preset, requestedAt: request.requestedAt }
          : undefined,
      },
      desiredSelection,
      serving && { ...serving, custom: servingCustom },
      state,
      networkFilesystem,
      placeSearch.state,
      [error, mountWarning, placeSearch.warning].filter(Boolean).join(' ') || undefined,
    );
  }

  private placeSearch(serving: ServingGeneration | null, state: State | null) {
    if (this.geocoderRepository.hasPlaceSearch()) {
      return { state: GeocoderPlaceSearch.Ready };
    }
    if (!serving) {
      return { state: GeocoderPlaceSearch.Unavailable };
    }
    const seedSearch =
      serving.source === 'bundled' && state?.seedSearch?.name === serving.name ? state.seedSearch : null;
    switch (seedSearch?.state) {
      case GeocoderPlaceSearch.Building: {
        return { state: GeocoderPlaceSearch.Building, warning: GEOCODER_PLACE_SEARCH_BUILDING_WARNING };
      }
      case GeocoderPlaceSearch.Error: {
        return { state: GeocoderPlaceSearch.Error, warning: `${GEOCODER_PLACE_SEARCH_WARNING} ${seedSearch.error}` };
      }
      default: {
        return { state: GeocoderPlaceSearch.Unavailable, warning: GEOCODER_PLACE_SEARCH_WARNING };
      }
    }
  }

  getLegacyCount() {
    return this.assetJobRepository.countLegacyGeocodedPhotos();
  }

  async getPresets(dto: GeocoderPresetsQueryDto): Promise<GeocoderPresetsResponseDto> {
    const config = await this.datasetConfig(true);
    const customize = Object.fromEntries(
      Object.keys(axes).map((axis) => [axis, dto[axis as keyof typeof axes] ?? null]),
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
    // A listed preset that fails to resolve means a malformed catalog: offer the seed and the mirror retry.
    if (!customized && presets.some((card) => card.error && !card.selection)) {
      manifest = null;
      presets = await cards();
    }
    const figures =
      manifest && target && !customized && dto.includeNightly !== false
        ? await this.nightlyFigures(config, target, dto.refreshNightly)
        : undefined;
    const locked = await this.lockedAxes();
    const fileSet = Object.fromEntries(
      Object.keys(axes).map((axis) => [axis, locked.has(axis) ? config.customize[axis as Axis] : null]),
    ) as GeocoderConfig['customize'];
    // Without a usable live catalog, judge against the cached one, as the status does, so both name a selection alike.
    const base = manifest ?? (await this.cachedManifest(config));
    for (const card of presets) {
      card.nightlyBytes = figures?.[card.preset] ?? null;
      card.custom = isCustomChoice(fileSet, this.presetDefaults(base, card.preset, seed?.stamp ?? null), locked);
    }
    return {
      freeBytes: volume?.availableBytes ?? null,
      seedDiskBytes: seedBytes,
      catalogDate: manifest?.build.date ?? null,
      seedDate: seed?.stamp.buildDate ?? null,
      presets,
      axes: Object.fromEntries(
        Object.entries(axes).map(([axis, key]) => [axis, manifest ? this.axisValues(manifest, key) : []]),
      ) as GeocoderPresetsResponseDto['axes'],
      constraints: (manifest?.constraints ?? []).map(({ when, requires }) => ({
        when: mapSelectionPart(when),
        requires: mapSelectionPart(requires),
      })),
    };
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
    if (cache.pending) return cache.pending;
    const missing = Object.values(GeocoderPreset).filter((preset) => cache.figures[preset] === undefined);
    if (missing.length === 0 || (!refresh && Date.now() < cache.retryAfter)) return cache.figures;
    const signal = AbortSignal.timeout(GEOCODER_NIGHTLY_METADATA_TIMEOUT);
    const deadline = new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
    const read = async () => {
      const hop = await this.geocoderMirrorRepository.patchHop(mirror, target, signal);
      if (!hop) return;
      await Promise.allSettled(
        missing.map(async (preset) => {
          const choice = { ...config, preset, customize: defaults.reverseGeocoding.geocoder.customize };
          const wanted = this.resolveSelection(target.manifest, choice);
          const budget = this.geocoderRepository.searchBudget(target.manifest, wanted);
          if (!budget) return;
          const request = {
            latest: target.latest,
            builds: { [date]: { manifest: target.manifest } },
            wanted,
            ...budget,
            local: null,
          };
          const bytes = await this.nightlyBytes(choice, request, hop);
          if (!signal.aborted && bytes !== null) cache.figures[preset] = bytes;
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
        selection: this.resolveSelection(previousManifest, config),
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
    const datasets = this.geocoderRepository;
    const bundled = !!seed && datasets.matchesStamp(config, seed, null);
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
    if (!offered) return fallback;
    try {
      const wanted = this.resolveSelection(manifest, config);
      const { date, version, patch_version } = manifest.build;
      const budget = datasets.searchBudget(manifest, wanted);
      const serving = datasets.serving();
      let downloadBytes: number;
      // The serving generation and the seed report what they measure on disk; the mirror only estimates.
      let diskBytes =
        serving?.source === 'live' && datasets.matchesStamp(config, serving.stamp, manifest)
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
        const plan = datasets.planUpdate(request);
        if (plan.kind !== 'fresh') throw new Error(`Unexpected ${plan.kind} plan for a fresh install`);
        downloadBytes = plan.bytes;
        diskBytes ??= plan.disk.staging;
        // The serving selection's updates are patches, which the update check sizes from what is serving.
        const updating = latest && serving && datasets.matchesStamp(config, serving.stamp, manifest);
        const servingUpdate = updating ? await this.servingUpdateBytes(config.mirrorUrl, serving, request) : undefined;
        updateBytes = servingUpdate
          ? servingUpdate.bytes
          : plan.disk.total + (await this.assemblyCopyBytes(this.paths.root, request, plan));
        updateBytesPending = !!servingUpdate?.pending;
      } else {
        downloadBytes = datasets.resolve(manifest, wanted, true).objects.reduce((sum, object) => sum + object.bytes, 0);
      }
      const preset = isEqual(wanted, offered.selections) ? offered : undefined;
      const estimates =
        preset && 'update_estimates' in preset ? updateEstimatesSchema.safeParse(preset.update_estimates).data : null;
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

  /**
  The request that sizes the next update of the serving dataset with the inputs the update check gives it, and the key
  its figure is kept under: a patch from the serving stamp, after a copy of its files where they can't be hard-linked.
  A dataset at the latest build is planned one build behind it, as its next update patches the way the latest build did.
  */
  private async servingUpdateRequest(
    mirror: string,
    serving: ServingGeneration,
    fresh: geocoder.PlanRequest,
    bad: boolean,
  ) {
    const date = fresh.latest.latest;
    const previous = fresh.builds[date].manifest.build.previous;
    const { local, baseCopyBytes } = await this.servingPlanInputs(serving, bad);
    const request: geocoder.PlanRequest = {
      ...fresh,
      builds: { [date]: { ...fresh.builds[date] } },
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

  /**
  The free space the next update of the serving dataset needs. The update check keeps the figure for its serving stamp
  and latest build; otherwise the patch chain comes from the mirror once for them, and a request waits for it as long
  as for the nightly figures. Past that it gets no figure and a pending flag, to ask again; a chain the mirror fails to
  give leaves no figure, as does an input of the plan that can't be read. Without an update plan (no build before the
  latest) the fresh install figure stands, so this gives none.
  */
  private async servingUpdateBytes(
    mirror: string,
    serving: ServingGeneration,
    fresh: geocoder.PlanRequest,
  ): Promise<{ bytes: number | null; pending: boolean } | undefined> {
    let inputs;
    try {
      const state = await this.systemMetadataRepository.get(stateKey);
      inputs = {
        state,
        ...(await this.servingUpdateRequest(mirror, serving, fresh, await this.isBadGeneration(state))),
      };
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
      cache.pending = this.sizeServingUpdate(mirror, request, AbortSignal.timeout(GEOCODER_UPDATE_CHAIN_TIMEOUT))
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

  /** Null without an update plan, where the fresh install figure stands. */
  private async sizeServingUpdate(mirror: string, request: geocoder.PlanRequest, signal: AbortSignal) {
    await this.loadGeocoderChain(mirror, request, signal);
    const plan = this.geocoderRepository.planUpdate(request);
    return plan.kind === 'patch' || plan.kind === 'fresh'
      ? plan.disk.total + (await this.assemblyCopyBytes(this.paths.root, request, plan))
      : null;
  }

  async createGeocodeRequest({
    requestId,
    preset,
    customize,
  }: GeocodeRequestCreateDto): Promise<GeocodeRequestResponseDto> {
    const { reverseGeocoding } = await this.getConfig({ withCache: false });
    if (!reverseGeocoding.enabled) {
      throw new BadRequestException('Reverse geocoding is disabled');
    }
    if (!isSameChoice(reverseGeocoding.geocoder, { preset, customize })) {
      throw new BadRequestException('Save this dataset selection before requesting a re-geocode');
    }
    await this.systemMetadataRepository.set(requestKey, {
      requestId,
      preset,
      customize,
      requestedAt: new Date().toISOString(),
    });
    const queued = await this.startGeocodeRequest();
    const userIds = await this.userRepository.getAdminIds();
    this.resourceRepository.send({
      userIds,
      changed: [Resource.geocoderStatus(), Resource.queue({ name: QueueName.Geocoding }), Resource.jobs()],
    });
    return { requestId, queued };
  }

  private async startGeocodeRequest() {
    const request = await this.systemMetadataRepository.get(requestKey);
    if (!request) {
      return false;
    }
    const { reverseGeocoding } = await this.getConfig({ withCache: false });
    const { target, reason } = await geocodingTarget(this.geocoderRepository, this.configRepository, reverseGeocoding);
    if (reason === 'disabled' || !isSameChoice(reverseGeocoding.geocoder, request)) {
      this.logger.log(`Dropping geocoding request ${request.requestId}: the dataset selection changed`);
      await this.clearGeocodeRequest(request.requestId);
      return false;
    }
    if (!target) {
      return false;
    }
    await this.jobRepository.queue({
      name: JobName.AssetGeocodeQueueAll,
      data: { requestId: request.requestId, target, force: true, legacyOnly: true },
    });
    await this.clearGeocodeRequest(request.requestId);
    return true;
  }

  private async dropGeocodeRequest() {
    const request = await this.systemMetadataRepository.get(requestKey);
    if (!request) {
      return;
    }

    this.logger.log(`Dropping geocoding request ${request.requestId}: the geocoder is off`);
    await this.clearGeocodeRequest(request.requestId);
  }

  private clearGeocodeRequest(requestId: string) {
    return this.systemMetadataRepository.deleteMatching(requestKey, { requestId });
  }

  @OnJob({ name: JobName.AssetGeocodeQueueAll, queue: QueueName.Geocoding })
  async queueGeocoding(request: JobOf<JobName.AssetGeocodeQueueAll>) {
    for await (const batch of batched(
      this.assetJobRepository.streamForGeocoding(request.target, request.force, request.legacyOnly),
    )) {
      if (!(await this.isCurrentGeocodingRequest(request))) {
        return JobStatus.Skipped;
      }
      await this.jobRepository.queue({
        name: JobName.AssetGeocode,
        data: { ...request, ids: batch.map(({ id }) => id) },
      });
    }
    return JobStatus.Success;
  }

  private async isCurrentGeocodingRequest({ requestId, target }: GeocodingRequest) {
    const { reverseGeocoding } = await this.getConfig({ withCache: false });
    const current = await geocodingTarget(this.geocoderRepository, this.configRepository, reverseGeocoding);
    if (current.target) {
      if (isSameGeocodingTarget(current.target, target)) {
        return true;
      }
    } else if (current.reason === 'not-ready') {
      const serving = this.geocoderRepository.serving();
      if (!serving || !isSameGeocodingTarget(target, asGeocodingTarget(serving.stamp))) {
        throw new Error(`Geocoding request ${requestId} waits for this worker to open the selected dataset`);
      }
    }
    const reason = current.reason === 'disabled' ? 'reverse geocoding is disabled' : 'another dataset is selected';
    this.logger.log(`Abandoning geocoding request ${requestId} for ${target.preset} (${target.selection}): ${reason}`);
    return false;
  }

  @OnJob({ name: JobName.AssetGeocode, queue: QueueName.Geocoding })
  async geocodeAssets(request: JobOf<JobName.AssetGeocode>) {
    const { ids, target, force, requestId } = request;
    if (!(await this.isCurrentGeocodingRequest(request))) {
      return JobStatus.Skipped;
    }
    const locations: AssetGeocodeUpdate[] = [];
    for (const {
      assetId,
      latitude,
      longitude,
      geocodeDatasetBuild,
      geocodePreset,
      geocodeSelection,
    } of await this.assetRepository.getExifLocations(ids)) {
      const answered =
        !!geocodeDatasetBuild && isSameGeocodingTarget(target, { preset: geocodePreset, selection: geocodeSelection });
      if (
        latitude === null ||
        longitude === null ||
        (request.legacyOnly && geocodeDatasetBuild !== null) ||
        (!force && answered)
      ) {
        continue;
      }
      const location = await resolveLocation(this.geocoderRepository, { latitude, longitude });
      if (
        !location ||
        !isSameGeocodingTarget(target, { preset: location.geocodePreset, selection: location.geocodeSelection })
      ) {
        if (await this.isCurrentGeocodingRequest(request)) {
          throw new Error(`Geocoding request ${requestId} read a dataset that was swapped during the batch`);
        }
        return JobStatus.Skipped;
      }
      locations.push({ ...location, assetId, latitude, longitude });
    }
    if (locations.length > 0) {
      if (!(await this.isCurrentGeocodingRequest(request))) {
        return JobStatus.Skipped;
      }
      await this.assetRepository.updateGeocodeLocations(locations, request.legacyOnly);
    }
    return JobStatus.Success;
  }

  @OnJob({ name: JobName.GeocoderCleanup, queue: QueueName.GeocoderDataset })
  async cleanup() {
    const { reverseGeocoding } = await this.getConfig({ withCache: true });
    const { enabled, updates } = asGeocoderConfig(reverseGeocoding);
    if (!enabled) {
      return JobStatus.Skipped;
    }
    const { root } = this.paths;
    const { pending, freed } = await this.databaseRepository.withLock(DatabaseLock.GeocoderDataset, () =>
      this.geocoderRepository.withWriter(root, () => this.sweepRetired(root)),
    );
    if (freed) {
      // An update that failed for space may fit now; its run replaces the shortfall the status shows.
      const state = await this.systemMetadataRepository.get(stateKey);
      const retry = updates === 'mirror' && !!state?.shortfall;
      if (retry) {
        await this.jobRepository.queue(
          await geocoderCheckJob(
            this.geocoderRepository,
            this.configRepository,
            this.cryptoRepository,
            reverseGeocoding,
          ),
        );
      }
      // The preset figures quote the free space a removed copy gave back.
      this.resourceRepository.send({
        userIds: await this.userRepository.getAdminIds(),
        changed: [Resource.geocoderPresets(), ...(retry ? [Resource.geocoderStatus()] : [])],
      });
    }
    if (pending) {
      await this.jobRepository.queue({ name: JobName.GeocoderCleanup });
    }
    return JobStatus.Success;
  }

  private async sweepRetired(root: string) {
    const datasets = this.geocoderRepository;
    await datasets.resetStaging(root);
    await datasets.remove(join(root, 'mirror-cache', 'manifest.json.new'));
    const current = await datasets.current(root);
    const generations = await datasets.generations(root);
    const names = generations.filter((name) => name !== current);
    const seedSearch = current ? await this.sweepSeedSearch(root, current) : { pending: false, freed: false };
    if (!current || names.length === 0) {
      return { pending: names.length > 0 || seedSearch.pending, freed: seedSearch.freed };
    }
    const { unsafeLocks } = await datasets.disk(root);
    const retired = await Promise.all(
      names.map(async (name) => ({
        name,
        retired: unsafeLocks ? await datasets.lastGenerationTime(root, name) : await datasets.retiredAt(root, name),
      })),
    );
    retired.sort((a, b) => b.retired - a.retired);
    const cutoff = Date.now() - GEOCODER_CLEANUP_DELAY;
    let { pending, freed } = seedSearch;
    for (const generation of unsafeLocks ? retired.slice(1) : retired) {
      if ((!unsafeLocks && generation.retired > cutoff) || !(await datasets.removeGeneration(root, generation.name))) {
        pending = true;
      } else {
        freed = true;
      }
    }
    return { pending, freed };
  }

  /**
  Removes the bundled dataset's place search index once the live generation has served past the clean-up delay,
  on a local filesystem. A later fallback to the bundled dataset builds it again. Pending means check again later.
  */
  private async sweepSeedSearch(root: string, current: string) {
    const datasets = this.geocoderRepository;
    const index = join(root, GEOCODER_SEED_SEARCH_DIR);
    if (datasets.serving()?.name !== current || (await datasets.indexBytes(index)) === null) {
      return { pending: false, freed: false };
    }
    const { network } = await datasets.disk(root);
    if (network) {
      return { pending: false, freed: false };
    }
    if ((await datasets.currentSince(root)) > Date.now() - GEOCODER_CLEANUP_DELAY) {
      return { pending: true, freed: false };
    }
    await datasets.remove(index);
    return { pending: false, freed: true };
  }

  private async retainedForPublish(root: string, unsafeLocks?: boolean) {
    const datasets = this.geocoderRepository;
    if (!unsafeLocks) {
      return datasets.leasedGenerations(root);
    }
    const current = await datasets.current(root);
    for (const name of await datasets.generations(root)) {
      if (!current) {
        throw new Error('Restore the missing current geocoder generation pointer before publishing');
      }
      if (name !== current && !(await datasets.removeGeneration(root, name))) {
        throw new Error(
          `A geocoder reader still holds ${name}. Publication will retry after it releases the generation.`,
        );
      }
    }
    return current ? [current] : [];
  }

  @OnJob({ name: JobName.GeocoderInstall, queue: QueueName.GeocoderDataset })
  install(job: JobOf<JobName.GeocoderInstall>) {
    return this.run(false, job?.repair);
  }

  @OnJob({ name: JobName.GeocoderUpdate, queue: QueueName.GeocoderDataset })
  update(job: JobOf<JobName.GeocoderUpdate>) {
    return this.run(job?.nightly === true);
  }

  private async run(nightly: boolean, repair?: string) {
    const { enabled } = await this.datasetConfig(true);
    if (!enabled) {
      return JobStatus.Skipped;
    }
    return this.databaseRepository.withLock(DatabaseLock.GeocoderDataset, () =>
      this.geocoderRepository.withWriter(this.paths.root, async () => {
        const previous = await this.systemMetadataRepository.get(stateKey);
        const config = await this.datasetConfig(false);
        if (!config.enabled || config.updates === 'off') {
          return JobStatus.Skipped;
        }
        const state: State = {
          ...previous,
          lastCheck: new Date().toISOString(),
          phase: GeocoderPhase.Checking,
          error: undefined,
          shortfall: undefined,
          requiredBytes: undefined,
          download: undefined,
          selectionUnpublished: undefined,
        };
        const cancel = new AbortController();
        this.active = { config, cancel };
        const save = (changes: State) =>
          this.systemMetadataRepository.set(stateKey, { ...Object.assign(state, changes) });
        try {
          await save({});
          return await this.reconcile(config, nightly, repair, state, save, cancel.signal);
        } catch (error) {
          if (cancel.signal.aborted) {
            await save(
              state.badGeneration
                ? { phase: GeocoderPhase.Error, error: previous?.error ?? 'Serving dataset failed the integrity audit' }
                : { phase: GeocoderPhase.Ready, error: undefined },
            );
            return JobStatus.Skipped;
          }
          // A shortfall and an unpublished selection have their own alerts, which the status gives in the admin's language.
          const selectionUnpublished = errorMessage(error) === GEOCODER_SELECTION_UNPUBLISHED || undefined;
          await save({
            phase: GeocoderPhase.Error,
            error: state.shortfall || selectionUnpublished ? undefined : String(error),
            selectionUnpublished,
          });
          throw error;
        } finally {
          this.downloadingCheck = undefined;
          this.active = undefined;
        }
      }),
    );
  }

  private async reconcile(
    config: GeocoderConfig,
    nightly: boolean,
    repair: string | undefined,
    state: State,
    save: (changes: State) => Promise<void>,
    signal: AbortSignal,
  ) {
    const { root } = this.paths;
    await this.openServing(state.badGeneration, await this.preferredSeed(config));
    const bad = await this.isBadGeneration(state);
    if (repair && !(bad && repair === state.badGeneration)) {
      await save({ phase: GeocoderPhase.Ready });
      return JobStatus.Skipped;
    }
    const { manifest, latest, wanted } = await this.target(config, signal);
    await this.geocoderRepository.cacheManifest(root, config.mirrorUrl, manifest);
    const opened = this.geocoderRepository.serving()?.name;
    // The cached catalog may have been one the binding rejected, which hid the bundled seed's match.
    await this.openServing(state.badGeneration, await this.preferredSeed(config, manifest));
    const serving = this.geocoderRepository.serving();
    if (serving?.name !== opened) {
      // The other workers chose their dataset from the catalog this check replaced.
      await this.eventRepository.emit('GeocoderDatasetSwapped');
    }
    const budget = this.geocoderRepository.searchBudget(manifest, wanted);
    await this.geocoderRepository.resetStaging(root);
    const { availableBytes, unsafeLocks } = await this.geocoderRepository.disk(root);
    const request: geocoder.PlanRequest = {
      latest,
      wanted,
      builds: { [latest.latest]: { manifest } },
      ...(await this.servingPlanInputs(serving, bad)),
      // The plan kind doesn't depend on the search figures, which only size the staging.
      ...(budget ?? { searchBytes: 0, searchScratch: 0 }),
      availableBytes,
    };
    await this.loadGeocoderChain(config.mirrorUrl, request, signal);
    const auditInterval =
      serving && serving.bytes >= GEOCODER_WEEKLY_AUDIT_BYTES
        ? GEOCODER_AUDIT_INTERVAL.weeklyForMultiGigabyteReads
        : GEOCODER_AUDIT_INTERVAL.daily;
    const started = new Date();
    const utcDay = (time: number) => Math.floor(time / GEOCODER_AUDIT_INTERVAL.daily);
    const audit =
      nightly &&
      serving &&
      !bad &&
      !this.openError &&
      (!state.lastAudit ||
        utcDay(started.getTime()) - utcDay(Date.parse(state.lastAudit)) >=
          auditInterval / GEOCODER_AUDIT_INTERVAL.daily);
    const plan = await this.geocoderRepository.plan(request, audit ? serving.path : undefined);
    signal.throwIfAborted();
    if (audit) {
      state.lastAudit = started.toISOString();
    }
    if (plan.kind === 'fresh' && plan.reason === 'integrity' && serving) {
      await save({
        phase: GeocoderPhase.Error,
        badGeneration: serving.name,
        error: 'Serving dataset failed the integrity audit',
      });
      await this.openServing(serving.name);
      await this.eventRepository.emit('GeocoderDatasetSwapped');
      await this.jobRepository.queue({ name: JobName.GeocoderInstall, data: { repair: serving.name } });
      return JobStatus.Success;
    }
    if (plan.kind === 'current' || plan.kind === 'ahead') {
      await save({ phase: GeocoderPhase.Ready, badGeneration: undefined });
      await this.keepServingUpdate(config, manifest, request, state, save, signal);
      return JobStatus.Success;
    }
    if (!budget) {
      throw new Error(GEOCODER_SEARCH_SIZES_MISSING);
    }

    const copyBytes = await this.assemblyCopyBytes(root, request, plan);
    const requiredBytes = plan.disk.total + copyBytes;
    const shortfall = Math.max(0, requiredBytes - availableBytes);
    await save({ requiredBytes, shortfall });
    if (shortfall) {
      throw new Error(`Geocoder update needs ${shortfall} more bytes`);
    }
    const stage = join(root, 'staging', 'generation');
    const shipped = plan.kind === 'fresh';
    try {
      if (plan.kind === 'patch') {
        await save({ phase: GeocoderPhase.Patching });
        await this.patch(config.mirrorUrl, serving!.path, stage, request, plan, signal);
      } else {
        const selection = {
          preset: config.preset,
          custom: await this.isCustom(config, manifest),
        };
        this.downloadingCheck = state.lastCheck;
        const startedAt = Date.now();
        const totalBytes = plan.bytes;
        let downloadedBytes = 0;
        const sample = () => {
          const heartbeatAt = Date.now();
          const percent = totalBytes > 0 ? Math.min(100, Math.floor((downloadedBytes * 100) / totalBytes)) : 0;
          const remainingSeconds =
            downloadedBytes > 0
              ? Math.max(
                  0,
                  Math.ceil((((heartbeatAt - startedAt) / 1000) * (totalBytes - downloadedBytes)) / downloadedBytes),
                )
              : undefined;
          return save({
            phase: GeocoderPhase.Downloading,
            heartbeatAt,
            download: { ...selection, percent, downloadedBytes, totalBytes, remainingSeconds },
          });
        };
        const files = this.geocoderRepository.resolve(manifest, wanted, true);
        const parts = join(root, 'staging', 'download');
        await sample();
        const heartbeat = new AbortController();
        const transfer = AbortSignal.any([signal, heartbeat.signal]);
        let writing: Promise<void> | undefined;
        const timer = setInterval(() => {
          writing ??= sample()
            .catch((error: unknown) => heartbeat.abort(error))
            .finally(() => {
              writing = undefined;
            });
        }, GEOCODER_PROGRESS_INTERVAL);
        try {
          await this.geocoderMirrorRepository.download(config.mirrorUrl, manifest, files, parts, transfer, (bytes) => {
            downloadedBytes = bytes;
          });
        } finally {
          clearInterval(timer);
          await writing;
          this.downloadingCheck = undefined;
        }
        transfer.throwIfAborted();
        await save({ phase: GeocoderPhase.Verifying, heartbeatAt: undefined, download: undefined });
        signal.throwIfAborted();
        await this.geocoderRepository.assemble(parts, stage, files);
        await this.geocoderRepository.remove(parts);
        await this.geocoderRepository.verify(stage, files);
      }
      signal.throwIfAborted();
      await save({ phase: GeocoderPhase.Verifying });
      await this.geocoderRepository.buildSearch(stage);
      const desired = await this.datasetConfig(false);
      signal.throwIfAborted();
      if (!isEqual(config, desired)) {
        await save({ phase: GeocoderPhase.Ready });
        return JobStatus.Skipped;
      }
      const stamp = {
        buildDate: latest.latest,
        buildVersion: latest.build_version,
        patchVersion: latest.patch_version,
        selection: wanted,
        preset: config.preset,
      };
      const retained = await this.retainedForPublish(root, unsafeLocks);
      signal.throwIfAborted();
      await this.geocoderRepository.publish(root, stage, stamp, manifest, shipped, retained);
      await this.eventRepository.emit('GeocoderDatasetSwapped');
      await this.jobRepository.queue({ name: JobName.GeocoderCleanup });
      await save({ phase: GeocoderPhase.Ready, badGeneration: undefined });
      await this.keepServingUpdate(config, manifest, request, state, save, signal);
      return JobStatus.Success;
    } finally {
      await this.geocoderRepository.resetStaging(root);
    }
  }

  /**
  Sizes the next update of the dataset this check leaves serving, from the chain the check loaded, and keeps the figure
  for the presets, so they rarely ask the mirror themselves. A failure leaves the presets to size it.
  */
  private async keepServingUpdate(
    config: GeocoderConfig,
    manifest: geocoder.Manifest,
    { latest, wanted, builds }: geocoder.PlanRequest,
    state: State,
    save: (changes: State) => Promise<void>,
    signal: AbortSignal,
  ) {
    try {
      const serving = this.geocoderRepository.serving();
      const budget = this.geocoderRepository.searchBudget(manifest, wanted);
      if (!serving || !budget || !this.geocoderRepository.matchesStamp(config, serving.stamp, manifest)) {
        return;
      }
      const fresh = { latest, builds: { [latest.latest]: builds[latest.latest] }, local: null, wanted, ...budget };
      const bad = await this.isBadGeneration(state);
      const { request, key } = await this.servingUpdateRequest(config.mirrorUrl, serving, fresh, bad);
      if (state.servingUpdate?.key === key) {
        return;
      }
      const chain = AbortSignal.any([signal, AbortSignal.timeout(GEOCODER_UPDATE_CHAIN_TIMEOUT)]);
      await save({ servingUpdate: { key, bytes: await this.sizeServingUpdate(config.mirrorUrl, request, chain) } });
    } catch (error) {
      this.logger.debug(`Sizing the next update of the serving dataset: ${errorMessage(error)}`);
    }
  }

  /** Whether the dataset an integrity audit marked bad is still the one the pointer, or the bundled seed, serves. */
  private async isBadGeneration(state: State | null) {
    if (!state?.badGeneration) {
      return false;
    }

    const pointer = await this.geocoderRepository.current(this.paths.root);
    return pointer ? pointer === state.badGeneration : state.badGeneration.startsWith('bundled-');
  }

  /**
  What an update plans from: the serving stamp, unless the serving dataset is bad or failed to open, and the copy of its
  files a filesystem without hard links needs.
  */
  private async servingPlanInputs(serving: ServingGeneration | null, bad: boolean) {
    const { root } = this.paths;
    return {
      local: bad || this.openError ? null : (serving?.stamp ?? null),
      baseCopyBytes:
        serving && !(await this.geocoderRepository.canLink(root, join(serving.path, '.generation.json')))
          ? serving.dataBytes
          : 0,
    };
  }

  private async loadGeocoderChain(base: string, request: geocoder.PlanRequest, signal: AbortSignal) {
    let date = request.latest.latest;
    for (;;) {
      signal.throwIfAborted();
      const decision = this.geocoderRepository.planUpdate(request);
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
          const checksums = await this.geocoderMirrorRepository.readText(base, prefix + 'checksums.sha256', signal);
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
          const files = this.geocoderRepository.resolve(build.manifest, request.wanted, false);
          build.patchSizes = {};
          for (const dir of new Set(Object.values(files.files).map(({ source }) => dirname(source)))) {
            const path = `${dir}/patch.gcpatch`;
            const size = await this.geocoderMirrorRepository.size(base, prefix + path, signal);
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
          const manifest = await this.geocoderMirrorRepository.readText(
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

  private async assemblyCopyBytes(
    root: string,
    request: geocoder.PlanRequest,
    plan: Extract<geocoder.UpdatePlan, { kind: 'patch' | 'fresh' }>,
  ) {
    if (await this.geocoderRepository.canLink(root)) {
      return 0;
    }
    const dates = plan.kind === 'patch' ? plan.dates : [request.latest.latest];
    return Math.max(
      ...dates.map((date) => {
        const { files } = this.geocoderRepository.resolve(
          request.builds[date].manifest,
          request.wanted,
          plan.kind === 'fresh',
        );
        return Object.values(files).reduce((bytes, file) => bytes + file.size, 0);
      }),
    );
  }

  private async patch(
    mirror: string,
    serving: string,
    stage: string,
    request: geocoder.PlanRequest,
    plan: Patch,
    signal: AbortSignal,
  ) {
    const { root } = this.paths;
    const work = join(root, 'staging');
    const delta = join(work, 'patch.gcpatch');
    let base = join(work, 'base');
    await this.geocoderRepository.prepareBase(serving, base);
    const byDate = Object.groupBy(plan.patches, (patch) => patch.date);
    for (const date of plan.dates) {
      const next = join(work, date);
      for (const patch of byDate[date]!) {
        const dir = dirname(patch.path);
        await this.geocoderMirrorRepository.downloadPatch(mirror, patch, delta, signal);
        await this.geocoderRepository.apply(join(base, dir), delta, join(next, dir), join(root, 'scratch'), signal);
      }
      const files = this.geocoderRepository.resolve(request.builds[date].manifest, request.wanted, false);
      await this.geocoderRepository.assemble(next, stage, files);
      await this.geocoderRepository.verify(stage, files);
      await this.geocoderRepository.remove(base);
      if (date !== request.latest.latest) {
        await this.geocoderRepository.remove(stage);
      }
      base = next;
    }
    await this.geocoderRepository.remove(base);
  }
}
