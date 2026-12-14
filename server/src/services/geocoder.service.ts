import type { geocoder } from '@immich/native-core';
import { BadRequestException, Injectable } from '@nestjs/common';
import AsyncLock from 'async-lock';
import { isEqual } from 'lodash-es';
import { dirname, join } from 'node:path';
import {
  GEOCODER_AUDIT_INTERVAL,
  GEOCODER_CLEANUP_DELAY,
  GEOCODER_LOCK_WARNING,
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
import type { SystemConfig } from 'src/dtos/config.dto.js';
import {
  GeocodeRequestCreateDto,
  GeocodeRequestResponseDto,
  mapGeocoderCredit,
  mapGeocoderStatus,
  type GeocoderDownloadCancelDto,
  type GeocoderStatusResponseDto,
} from 'src/dtos/geocoder.dto.js';
import {
  BootstrapEventPriority,
  DatabaseLock,
  GeocoderPhase,
  GeocoderPlaceSearch,
  GeocoderPresetSchema,
  ImmichWorker,
  JobName,
  JobStatus,
  QueueName,
  SystemMetadataKey,
} from 'src/enum.js';
import type { AssetGeocodeUpdate } from 'src/repositories/asset.repository.js';
import type { ArgOf } from 'src/repositories/event.repository.js';
import type { DatasetManifest, GeocoderConfig } from 'src/repositories/geocoder-mirror.repository.js';
import type { DatasetPaths, ServingGeneration } from 'src/repositories/geocoder.repository.js';
import { Resource } from 'src/resource-paths.js';
import { BaseService } from 'src/services/base.service.js';
import type { IGeocodeJob, JobOf, SystemMetadata } from 'src/types.js';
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
import {
  assemblyCopyBytes,
  errorMessage,
  geocoderPresetDefaults,
  isBadGeneration,
  isCustomGeocoderChoice,
  isSameGeocoderChoice,
  loadGeocoderChain,
  lockedGeocoderAxes,
  resolveGeocoderSelection,
  servingPlanInputs,
  servingUpdateRequest,
  sizeServingUpdate,
  type GeocoderChoice,
} from 'src/utils/geocoder-dataset.js';
import { batched, handlePromiseError } from 'src/utils/misc.js';

type SeedChoice = { config: GeocoderChoice; selection: geocoder.Selection };
type State = SystemMetadata[SystemMetadataKey.GeocoderState];
type Patch = Extract<geocoder.UpdatePlan, { kind: 'patch' }>;

const stateKey = SystemMetadataKey.GeocoderState;
const requestKey = SystemMetadataKey.GeocodeRequest;

@Injectable()
export class GeocoderService extends BaseService {
  private readerLock = new AsyncLock();
  private quarantined = new Set<string>();
  private downloadingCheck?: string;
  private active?: { config: GeocoderConfig; cancel: AbortController };
  private scheduled = false;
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
        await this.queueCheck(newConfig.reverseGeocoding);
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

  private async queueCheck(config: SystemConfig['reverseGeocoding']) {
    await this.jobRepository.queue(
      await geocoderCheckJob(this.geocoderRepository, this.configRepository, this.cryptoRepository, config),
    );
  }

  private async target(config: GeocoderConfig, signal: AbortSignal) {
    const { latest, manifest } = await this.geocoderMirrorRepository.target(config.mirrorUrl, signal);
    return { latest, manifest, wanted: this.resolveSelection(manifest, config) };
  }

  private resolveSelection(manifest: geocoder.Manifest, choice: GeocoderChoice) {
    return resolveGeocoderSelection(this.geocoderRepository, manifest, choice);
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

  private async preferredSeed(config: GeocoderConfig, manifest?: geocoder.Manifest) {
    try {
      return await this.chooseSeed(config, manifest ?? (await this.cachedManifest(config)));
    } catch (error) {
      this.logger.warn(`Comparing the bundled geocoder dataset with the saved selection: ${error}`);
    }
  }

  private async isCustom({ preset, customize }: GeocoderChoice, manifest: geocoder.Manifest | null) {
    const seed = manifest ? null : await this.geocoderRepository.seedStamp(this.paths.seed);
    return isCustomGeocoderChoice(
      customize,
      geocoderPresetDefaults(this.geocoderRepository, manifest, preset, seed),
      lockedGeocoderAxes(await this.getResolvedConfig({ withCache: true })),
    );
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

    if (!isEqual(this.active?.config, config)) {
      this.active?.cancel.abort();
    }
    await this.configure(config);
  }

  @OnEvent({ name: 'ConfigUpdate' })
  async onSelectionSaved({ oldConfig, newConfig }: ArgOf<'ConfigUpdate'>) {
    const config = asGeocoderConfig(newConfig.reverseGeocoding);
    if (
      config.enabled &&
      config.updates === 'mirror' &&
      !isEqual(config, asGeocoderConfig(oldConfig.reverseGeocoding))
    ) {
      await this.queueCheck(newConfig.reverseGeocoding);
    }
  }

  private async configure(config: GeocoderConfig) {
    if (this.scheduled) {
      this.cronRepository.update({ name: 'geocoder-reconcile', start: false });
    }
    this.enabled = config.enabled;
    this.configured = config;
    this.selectionError = undefined;
    this.geocoderRepository.openError = undefined;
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

  @OnEvent({ name: 'GeocoderDatasetSwapped', server: true })
  async reload(retrySeedSearch = false) {
    if (!this.enabled) {
      return;
    }
    const state = await this.systemMetadataRepository.get(stateKey);
    if (this.enabled && this.configured) {
      const opened = this.geocoderRepository.serving()?.name;
      await this.openServing(state?.badGeneration, await this.preferredSeed(this.configured));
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
      const serving = this.geocoderRepository.serving();
      if (serving?.source !== 'bundled' || this.geocoderRepository.hasPlaceSearch()) {
        return JobStatus.Skipped;
      }
      const save = async (seedSearch: NonNullable<State['seedSearch']>) => {
        const state = await this.systemMetadataRepository.get(stateKey);
        await this.systemMetadataRepository.set(stateKey, { ...state, seedSearch });
      };
      const { name } = serving;
      const budget = await this.seedSearchBudget(config, serving.stamp);
      if (budget) {
        const { availableBytes } = await this.geocoderRepository.disk(this.paths.root);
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
        if (!(await this.geocoderRepository.buildSeedSearch())) {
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
      this.geocoderRepository.openError = await this.reloadReader(this.paths, seedChoice, badGeneration);
    } catch (error) {
      this.geocoderRepository.openError = String(error);
      this.logger.error(`Opening geocoder dataset: ${error}`);
    }
  }

  private reloadReader({ root, seed }: DatasetPaths, seedChoice?: SeedChoice, badGeneration?: string) {
    return this.readerLock.acquire('reader', async () => {
      if (badGeneration) {
        this.quarantined.add(badGeneration);
      }
      let serving = this.geocoderRepository.serving();
      if (serving && this.quarantined.has(serving.name)) {
        await this.geocoderRepository.close();
        serving = null;
      }
      let warning: string | undefined;
      try {
        const name = await this.geocoderRepository.current(root);
        if (!name) {
          const generations = await this.geocoderRepository.generations(root);
          if (generations.length > 0) {
            throw new Error('The current geocoder generation pointer is missing');
          }
        }
        if (name && !this.quarantined.has(name)) {
          let useLive = true;
          if (seedChoice) {
            const stamp =
              serving?.name === name
                ? serving.stamp
                : await this.geocoderRepository.readStamp(join(root, 'generations', name));
            useLive = this.geocoderRepository.matchesStamp(seedChoice.config, stamp, null, seedChoice.selection);
          }
          if (useLive) {
            if (serving?.name !== name) {
              await this.geocoderRepository.openLive(root, name);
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
          const { buildDate } = await this.geocoderRepository.readStamp(seed);
          if (this.quarantined.has(`bundled-${buildDate}`)) {
            throw new Error('The bundled geocoder dataset failed its integrity audit');
          }
        }
        await this.geocoderRepository.openSeed({ root, seed });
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
    if (this.downloadingCheck === lastCheck) {
      this.active?.cancel.abort();
    }
  }

  async getStatus(): Promise<GeocoderStatusResponseDto> {
    const config = await this.datasetConfig(true);
    let serving = this.geocoderRepository.serving();
    const state = await this.systemMetadataRepository.get(stateKey);
    let desiredSelection = null;
    let servingCustom = false;
    let installQueued = false;
    let networkFilesystem = false;
    let unsafeLocks = false;
    let error = this.geocoderRepository.openError ?? this.selectionError ?? state?.error;
    if (config.enabled) {
      try {
        const volume = await this.geocoderRepository.disk(this.paths.root);
        networkFilesystem = volume.network;
        unsafeLocks = !!volume.unsafeLocks;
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
          if (seed) {
            serving = { ...serving, bytes: seed.bytes };
          }
        }
      } catch (error_) {
        error = String(error_);
      }
    }
    const request = await this.systemMetadataRepository.get(requestKey);
    return mapGeocoderStatus(
      {
        enabled: config.enabled,
        desiredPreset: config.preset,
        installQueued,
        credits: this.geocoderRepository.credits().map((credit) => mapGeocoderCredit(credit)),
        geocodeRequest: request
          ? { requestId: request.requestId, preset: request.preset, requestedAt: request.requestedAt }
          : undefined,
        networkFilesystem,
        unsafeLocks,
        ...this.placeSearch(serving, state),
        error,
      },
      desiredSelection,
      serving && { ...serving, custom: servingCustom },
      state,
    );
  }

  private placeSearch(serving: ServingGeneration | null, state: State | null) {
    if (this.geocoderRepository.hasPlaceSearch()) {
      return { placeSearch: GeocoderPlaceSearch.Ready };
    }
    const seedSearch =
      serving?.source === 'bundled' && state?.seedSearch?.name === serving.name ? state.seedSearch : null;
    switch (seedSearch?.state) {
      case GeocoderPlaceSearch.Building: {
        return { placeSearch: GeocoderPlaceSearch.Building };
      }
      case GeocoderPlaceSearch.Error: {
        return { placeSearch: GeocoderPlaceSearch.Error, placeSearchError: seedSearch.error };
      }
      default: {
        return { placeSearch: GeocoderPlaceSearch.Unavailable };
      }
    }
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
    if (!isSameGeocoderChoice(reverseGeocoding.geocoder, { preset, customize })) {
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
    if (reason === 'disabled' || !isSameGeocoderChoice(reverseGeocoding.geocoder, request)) {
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

  private async isCurrentGeocodingRequest({ requestId, target }: IGeocodeJob) {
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
      const state = await this.systemMetadataRepository.get(stateKey);
      const retryShortfall = updates === 'mirror' && !!state?.shortfall;
      if (retryShortfall) {
        await this.queueCheck(reverseGeocoding);
      }
      this.resourceRepository.send({
        userIds: await this.userRepository.getAdminIds(),
        changed: [Resource.geocoderPresets(), ...(retryShortfall ? [Resource.geocoderStatus()] : [])],
      });
    }
    if (pending) {
      await this.jobRepository.queue({ name: JobName.GeocoderCleanup });
    }
    return JobStatus.Success;
  }

  private async sweepRetired(root: string) {
    await this.geocoderRepository.resetStaging(root);
    await this.geocoderRepository.remove(join(root, 'mirror-cache', 'manifest.json.new'));
    const current = await this.geocoderRepository.current(root);
    const generations = await this.geocoderRepository.generations(root);
    const names = generations.filter((name) => name !== current);
    const seedSearch = current ? await this.sweepSeedSearch(root, current) : { pending: false, freed: false };
    if (!current || names.length === 0) {
      return { pending: names.length > 0 || seedSearch.pending, freed: seedSearch.freed };
    }
    const { unsafeLocks } = await this.geocoderRepository.disk(root);
    const retired = await Promise.all(
      names.map(async (name) => ({
        name,
        retired: unsafeLocks
          ? await this.geocoderRepository.lastGenerationTime(root, name)
          : await this.geocoderRepository.retiredAt(root, name),
      })),
    );
    retired.sort((a, b) => b.retired - a.retired);
    const cutoff = Date.now() - GEOCODER_CLEANUP_DELAY;
    let { pending, freed } = seedSearch;
    for (const generation of unsafeLocks ? retired.slice(1) : retired) {
      if (
        (!unsafeLocks && generation.retired > cutoff) ||
        !(await this.geocoderRepository.removeGeneration(root, generation.name))
      ) {
        pending = true;
      } else {
        freed = true;
      }
    }
    return { pending, freed };
  }

  private async sweepSeedSearch(root: string, current: string) {
    const index = join(root, GEOCODER_SEED_SEARCH_DIR);
    if (
      this.geocoderRepository.serving()?.name !== current ||
      (await this.geocoderRepository.indexBytes(index)) === null
    ) {
      return { pending: false, freed: false };
    }
    const { network } = await this.geocoderRepository.disk(root);
    if (network) {
      return { pending: false, freed: false };
    }
    if ((await this.geocoderRepository.currentSince(root)) > Date.now() - GEOCODER_CLEANUP_DELAY) {
      return { pending: true, freed: false };
    }
    await this.geocoderRepository.remove(index);
    return { pending: false, freed: true };
  }

  private async retainedForPublish(root: string, unsafeLocks?: boolean) {
    if (!unsafeLocks) {
      return this.geocoderRepository.leasedGenerations(root);
    }
    const current = await this.geocoderRepository.current(root);
    for (const name of await this.geocoderRepository.generations(root)) {
      if (!current) {
        throw new Error('Restore the missing current geocoder generation pointer before publishing');
      }
      if (name !== current && !(await this.geocoderRepository.removeGeneration(root, name))) {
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
    const bad = await isBadGeneration(this.geocoderRepository, root, state);
    if (repair && !(bad && repair === state.badGeneration)) {
      await save({ phase: GeocoderPhase.Ready });
      return JobStatus.Skipped;
    }
    const { manifest, latest, wanted } = await this.target(config, signal);
    await this.geocoderRepository.cacheManifest(root, config.mirrorUrl, manifest);
    const opened = this.geocoderRepository.serving()?.name;
    await this.openServing(state.badGeneration, await this.preferredSeed(config, manifest));
    const serving = this.geocoderRepository.serving();
    if (serving?.name !== opened) {
      await this.eventRepository.emit('GeocoderDatasetSwapped');
    }
    const budget = this.geocoderRepository.searchBudget(manifest, wanted);
    await this.geocoderRepository.resetStaging(root);
    const { availableBytes, unsafeLocks } = await this.geocoderRepository.disk(root);
    const request: geocoder.PlanRequest = {
      latest,
      wanted,
      builds: { [latest.latest]: { manifest } },
      ...(await servingPlanInputs(this.geocoderRepository, root, serving, bad)),
      ...(budget ?? { searchBytes: 0, searchScratch: 0 }),
      availableBytes,
    };
    await loadGeocoderChain(this.geocoderRepository, this.geocoderMirrorRepository, config.mirrorUrl, request, signal);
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
      !this.geocoderRepository.openError &&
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

    const copyBytes = await assemblyCopyBytes(this.geocoderRepository, root, request, plan);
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
      const { root } = this.paths;
      const bad = await isBadGeneration(this.geocoderRepository, root, state);
      const { request, key } = await servingUpdateRequest(
        this.geocoderRepository,
        root,
        config.mirrorUrl,
        serving,
        fresh,
        bad,
      );
      if (state.servingUpdate?.key === key) {
        return;
      }
      const chain = AbortSignal.any([signal, AbortSignal.timeout(GEOCODER_UPDATE_CHAIN_TIMEOUT)]);
      const bytes = await sizeServingUpdate(
        this.geocoderRepository,
        this.geocoderMirrorRepository,
        root,
        config.mirrorUrl,
        request,
        chain,
      );
      await save({ servingUpdate: { key, bytes } });
    } catch (error) {
      this.logger.debug(`Sizing the next update of the serving dataset: ${errorMessage(error)}`);
    }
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
