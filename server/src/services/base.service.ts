import { BadRequestException, Injectable } from '@nestjs/common';
import { Insertable } from 'kysely';
import sanitize from 'sanitize-filename';
import { basename, dirname, extname, join } from 'node:path';
import { SALT_ROUNDS } from 'src/constants.js';
import { StorageCore } from 'src/cores/storage.core.js';
import { Library, UserAdmin } from 'src/database.js';
import { AssetFileType, JobName, StorageFolder } from 'src/enum.js';
import { mapLoginResponse } from 'src/dtos/auth.dto.js';
import { SystemConfig } from 'src/dtos/config.dto.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { ActivityRepository } from 'src/repositories/activity.repository.js';
import { AlbumUserRepository } from 'src/repositories/album-user.repository.js';
import { AlbumRepository } from 'src/repositories/album.repository.js';
import { ApiKeyRepository } from 'src/repositories/api-key.repository.js';
import { AppRepository } from 'src/repositories/app.repository.js';
import { AssetEditRepository } from 'src/repositories/asset-edit.repository.js';
import { AssetFileRepository } from 'src/repositories/asset-file.repository.js';
import { AssetJobRepository } from 'src/repositories/asset-job.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { AuthChallengeRepository } from 'src/repositories/auth-challenge.repository.js';
import { ClusterGroupRepository } from 'src/repositories/cluster-group.repository.js';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { CronRepository } from 'src/repositories/cron.repository.js';
import { CryptoRepository } from 'src/repositories/crypto.repository.js';
import { DatabaseRepository } from 'src/repositories/database.repository.js';
import { DownloadRepository } from 'src/repositories/download.repository.js';
import { DuplicateRepository } from 'src/repositories/duplicate.repository.js';
import { EmailRepository } from 'src/repositories/email.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { IntegrityRepository } from 'src/repositories/integrity.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LibraryRepository } from 'src/repositories/library.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { MachineLearningRepository } from 'src/repositories/machine-learning.repository.js';
import { MapRepository } from 'src/repositories/map.repository.js';
import { MediaRepository } from 'src/repositories/media.repository.js';
import { MemoryRepository } from 'src/repositories/memory.repository.js';
import { MetadataRepository } from 'src/repositories/metadata.repository.js';
import { MoveRepository } from 'src/repositories/move.repository.js';
import { NotificationRepository } from 'src/repositories/notification.repository.js';
import { OAuthRepository } from 'src/repositories/oauth.repository.js';
import { OcrRepository } from 'src/repositories/ocr.repository.js';
import { PartnerRepository } from 'src/repositories/partner.repository.js';
import { PasskeyRepository } from 'src/repositories/passkey.repository.js';
import { PersonUserRepository } from 'src/repositories/person-user.repository.js';
import { PersonRepository } from 'src/repositories/person.repository.js';
import { PluginRepository } from 'src/repositories/plugin.repository.js';
import { ProcessRepository } from 'src/repositories/process.repository.js';
import { ResourceRepository } from 'src/repositories/resource.repository.js';
import { SearchRepository } from 'src/repositories/search.repository.js';
import { ServerInfoRepository } from 'src/repositories/server-info.repository.js';
import { SessionRepository } from 'src/repositories/session.repository.js';
import { SharedLinkAssetRepository } from 'src/repositories/shared-link-asset.repository.js';
import { SharedLinkRepository } from 'src/repositories/shared-link.repository.js';
import { StackRepository } from 'src/repositories/stack.repository.js';
import { StorageRepository } from 'src/repositories/storage.repository.js';
import { SyncCheckpointRepository } from 'src/repositories/sync-checkpoint.repository.js';
import { SyncRepository } from 'src/repositories/sync.repository.js';
import { SystemMetadataRepository } from 'src/repositories/system-metadata.repository.js';
import { TagRepository } from 'src/repositories/tag.repository.js';
import { TelemetryRepository } from 'src/repositories/telemetry.repository.js';
import { TrashRepository } from 'src/repositories/trash.repository.js';
import { UserRepository } from 'src/repositories/user.repository.js';
import { VersionHistoryRepository } from 'src/repositories/version-history.repository.js';
import { VideoStreamRepository } from 'src/repositories/video-stream.repository.js';
import { ViewRepository } from 'src/repositories/view-repository.js';
import { WebAuthnRepository } from 'src/repositories/webauthn.repository.js';
import { WebsocketRepository } from 'src/repositories/websocket.repository.js';
import { WorkflowRepository } from 'src/repositories/workflow.repository.js';
import { UserTable } from 'src/schema/tables/user.table.js';
import type { LoginDetails } from 'src/services/auth.service.js';
import type { ClassConstructor } from 'src/types.js';
import {
  AccessPersonRequest,
  AccessRequest,
  checkAccess,
  checkPersonAccess,
  requireAccess,
  requirePersonAccess,
} from 'src/utils/access.js';
import { getConfig, updateConfig } from 'src/utils/config.js';
import {
  EXTERNAL_LIBRARY_NOT_WRITABLE,
  findImportPath,
  folderPathPrefix,
  getInboxPath,
  getLeafFolder,
  getLibraryTrashDir,
  getLibraryTrashFilePath,
  getParentDir,
  nextAvailableFileName,
  nextAvailableFolderPath,
  normalizeLibraryPath,
  writeMode,
} from 'src/utils/library-folder-album.js';

export const BASE_SERVICE_DEPENDENCIES = [
  LoggingRepository,
  AccessRepository,
  ActivityRepository,
  AlbumRepository,
  AlbumUserRepository,
  ApiKeyRepository,
  AppRepository,
  AssetRepository,
  AssetEditRepository,
  AssetFileRepository,
  AssetJobRepository,
  AuthChallengeRepository,
  ClusterGroupRepository,
  ConfigRepository,
  CronRepository,
  CryptoRepository,
  DatabaseRepository,
  DownloadRepository,
  DuplicateRepository,
  EmailRepository,
  EventRepository,
  IntegrityRepository,
  JobRepository,
  LibraryRepository,
  MachineLearningRepository,
  MapRepository,
  MediaRepository,
  MemoryRepository,
  MetadataRepository,
  MoveRepository,
  NotificationRepository,
  OAuthRepository,
  OcrRepository,
  PartnerRepository,
  PasskeyRepository,
  PersonRepository,
  PersonUserRepository,
  PluginRepository,
  ProcessRepository,
  ResourceRepository,
  SearchRepository,
  ServerInfoRepository,
  SessionRepository,
  SharedLinkRepository,
  SharedLinkAssetRepository,
  StackRepository,
  StorageRepository,
  SyncRepository,
  SyncCheckpointRepository,
  SystemMetadataRepository,
  TagRepository,
  TelemetryRepository,
  TrashRepository,
  UserRepository,
  VersionHistoryRepository,
  VideoStreamRepository,
  ViewRepository,
  WebAuthnRepository,
  WebsocketRepository,
  WorkflowRepository,
] as const;

@Injectable()
export class BaseService {
  protected storageCore: StorageCore;

  constructor(
    protected logger: LoggingRepository,
    protected accessRepository: AccessRepository,
    protected activityRepository: ActivityRepository,
    protected albumRepository: AlbumRepository,
    protected albumUserRepository: AlbumUserRepository,
    protected apiKeyRepository: ApiKeyRepository,
    protected appRepository: AppRepository,
    protected assetRepository: AssetRepository,
    protected assetEditRepository: AssetEditRepository,
    protected assetFileRepository: AssetFileRepository,
    protected assetJobRepository: AssetJobRepository,
    protected authChallengeRepository: AuthChallengeRepository,
    protected clusterGroupRepository: ClusterGroupRepository,
    protected configRepository: ConfigRepository,
    protected cronRepository: CronRepository,
    protected cryptoRepository: CryptoRepository,
    protected databaseRepository: DatabaseRepository,
    protected downloadRepository: DownloadRepository,
    protected duplicateRepository: DuplicateRepository,
    protected emailRepository: EmailRepository,
    protected eventRepository: EventRepository,
    protected integrityRepository: IntegrityRepository,
    protected jobRepository: JobRepository,
    protected libraryRepository: LibraryRepository,
    protected machineLearningRepository: MachineLearningRepository,
    protected mapRepository: MapRepository,
    protected mediaRepository: MediaRepository,
    protected memoryRepository: MemoryRepository,
    protected metadataRepository: MetadataRepository,
    protected moveRepository: MoveRepository,
    protected notificationRepository: NotificationRepository,
    protected oauthRepository: OAuthRepository,
    protected ocrRepository: OcrRepository,
    protected partnerRepository: PartnerRepository,
    protected passkeyRepository: PasskeyRepository,
    protected personRepository: PersonRepository,
    protected personUserRepository: PersonUserRepository,
    protected pluginRepository: PluginRepository,
    protected processRepository: ProcessRepository,
    protected resourceRepository: ResourceRepository,
    protected searchRepository: SearchRepository,
    protected serverInfoRepository: ServerInfoRepository,
    protected sessionRepository: SessionRepository,
    protected sharedLinkRepository: SharedLinkRepository,
    protected sharedLinkAssetRepository: SharedLinkAssetRepository,
    protected stackRepository: StackRepository,
    protected storageRepository: StorageRepository,
    protected syncRepository: SyncRepository,
    protected syncCheckpointRepository: SyncCheckpointRepository,
    protected systemMetadataRepository: SystemMetadataRepository,
    protected tagRepository: TagRepository,
    protected telemetryRepository: TelemetryRepository,
    protected trashRepository: TrashRepository,
    protected userRepository: UserRepository,
    protected versionRepository: VersionHistoryRepository,
    protected videoStreamRepository: VideoStreamRepository,
    protected viewRepository: ViewRepository,
    protected webAuthnRepository: WebAuthnRepository,
    protected websocketRepository: WebsocketRepository,
    protected workflowRepository: WorkflowRepository,
  ) {
    this.logger.setContext(this.constructor.name);
    this.storageCore = StorageCore.create(
      assetRepository,
      configRepository,
      cryptoRepository,
      moveRepository,
      personRepository,
      storageRepository,
      systemMetadataRepository,
      this.logger,
    );
  }

  static create<T extends ClassConstructor<typeof BaseService>>(Service: T, ctx: BaseService) {
    const service = new Service(
      LoggingRepository.create(),
      ctx.accessRepository,
      ctx.activityRepository,
      ctx.albumRepository,
      ctx.albumUserRepository,
      ctx.apiKeyRepository,
      ctx.appRepository,
      ctx.assetRepository,
      ctx.assetEditRepository,
      ctx.assetFileRepository,
      ctx.assetJobRepository,
      ctx.authChallengeRepository,
      ctx.clusterGroupRepository,
      ctx.configRepository,
      ctx.cronRepository,
      ctx.cryptoRepository,
      ctx.databaseRepository,
      ctx.downloadRepository,
      ctx.duplicateRepository,
      ctx.emailRepository,
      ctx.eventRepository,
      ctx.integrityRepository,
      ctx.jobRepository,
      ctx.libraryRepository,
      ctx.machineLearningRepository,
      ctx.mapRepository,
      ctx.mediaRepository,
      ctx.memoryRepository,
      ctx.metadataRepository,
      ctx.moveRepository,
      ctx.notificationRepository,
      ctx.oauthRepository,
      ctx.ocrRepository,
      ctx.partnerRepository,
      ctx.passkeyRepository,
      ctx.personRepository,
      ctx.personUserRepository,
      ctx.pluginRepository,
      ctx.processRepository,
      ctx.resourceRepository,
      ctx.searchRepository,
      ctx.serverInfoRepository,
      ctx.sessionRepository,
      ctx.sharedLinkRepository,
      ctx.sharedLinkAssetRepository,
      ctx.stackRepository,
      ctx.storageRepository,
      ctx.syncRepository,
      ctx.syncCheckpointRepository,
      ctx.systemMetadataRepository,
      ctx.tagRepository,
      ctx.telemetryRepository,
      ctx.trashRepository,
      ctx.userRepository,
      ctx.versionRepository,
      ctx.videoStreamRepository,
      ctx.viewRepository,
      ctx.webAuthnRepository,
      ctx.websocketRepository,
      ctx.workflowRepository,
    );

    service.logger.setContext(BaseService.name);

    return service as InstanceType<T>;
  }

  get worker() {
    return this.configRepository.getWorker();
  }

  private get configRepos() {
    return {
      configRepo: this.configRepository,
      metadataRepo: this.systemMetadataRepository,
      logger: this.logger,
    };
  }

  getConfig(options: { withCache: boolean }) {
    return getConfig(this.configRepos, options);
  }

  updateConfig(newConfig: SystemConfig) {
    return updateConfig(this.configRepos, newConfig);
  }

  requireAccess(request: AccessRequest) {
    return requireAccess(this.accessRepository, request);
  }

  checkAccess(request: AccessRequest) {
    return checkAccess(this.accessRepository, request);
  }

  requirePersonAccess(request: AccessPersonRequest) {
    return requirePersonAccess(this.accessRepository, request);
  }

  checkPersonAccess(request: AccessPersonRequest) {
    return checkPersonAccess(this.accessRepository, request);
  }

  async isSetupAvailable(): Promise<boolean> {
    const { setup } = this.configRepository.getEnv();
    return setup.allow && !(await this.userRepository.hasAdmin());
  }

  async requireSetupAvailable(): Promise<void> {
    if (!(await this.isSetupAvailable())) {
      throw new BadRequestException('Admin setup is not available');
    }
  }

  async createUser(dto: Omit<Insertable<UserTable>, 'clusterGroupId'> & { email: string }): Promise<UserAdmin> {
    const exists = await this.userRepository.getByEmail(dto.email);
    if (exists) {
      this.logger.debug('User creation rejected: user already exists');
      throw new BadRequestException('Email is not available');
    }

    if (!dto.isAdmin) {
      const localAdmin = await this.userRepository.getAdmin();
      if (!localAdmin) {
        throw new BadRequestException('The first registered account must the administrator.');
      }
    }

    const payload: Omit<Insertable<UserTable>, 'clusterGroupId'> = { ...dto };
    if (payload.password) {
      payload.password = await this.cryptoRepository.hashBcrypt(payload.password, SALT_ROUNDS);
    }
    if (payload.storageLabel) {
      payload.storageLabel = sanitize(payload.storageLabel);
    }

    const clusterGroup = await this.clusterGroupRepository.create();
    const user = await this.userRepository.create({ ...payload, clusterGroupId: clusterGroup.id });

    await this.eventRepository.emit('UserCreate', user);

    return user;
  }

  protected async getDefaultExternalLibrary(userId: string): Promise<Library | undefined> {
    const libraries = (await this.libraryRepository.getByOwnerId(userId)) ?? [];
    if (libraries.length === 0) {
      return;
    }
    if (libraries.length > 1) {
      this.logger.warn(
        `User ${userId} has ${libraries.length} external libraries; using ${libraries[0].id} as the default`,
      );
    }
    return libraries[0];
  }

  protected throwIfNotWritable(error: any): never {
    if (error?.code === 'EACCES' || error?.code === 'EROFS' || error?.code === 'EPERM') {
      throw new BadRequestException(EXTERNAL_LIBRARY_NOT_WRITABLE);
    }
    throw error;
  }

  protected async assertLibraryPathWritable(directory: string): Promise<void> {
    let current = normalizeLibraryPath(directory);
    while (current && !(await this.storageRepository.checkFileExists(current))) {
      const parent = dirname(current);
      if (parent === current) {
        break;
      }
      current = parent;
    }

    const writable = current ? await this.storageRepository.checkFileExists(current, writeMode) : false;
    if (!writable) {
      throw new BadRequestException(EXTERNAL_LIBRARY_NOT_WRITABLE);
    }
  }

  protected mkdirLibraryFolder(folderPath: string): void {
    try {
      this.storageRepository.mkdirSync(folderPath);
    } catch (error: any) {
      this.throwIfNotWritable(error);
    }
  }

  protected async uniqueDestinationPath(folderPath: string, originalFileName: string, currentPath?: string): Promise<string> {
    for (let attempt = 0; attempt < 1000; attempt++) {
      const candidate = nextAvailableFileName(folderPath, originalFileName, attempt);
      if (currentPath && normalizeLibraryPath(currentPath) === normalizeLibraryPath(candidate)) {
        return candidate;
      }
      if (!(await this.storageRepository.checkFileExists(candidate))) {
        return candidate;
      }
    }
    throw new BadRequestException(`Could not find a unique filename in ${folderPath}`);
  }

  protected async uniqueAlbumFolderPath(basePath: string): Promise<string> {
    for (let attempt = 0; attempt < 1000; attempt++) {
      const candidate = nextAvailableFolderPath(basePath, attempt);
      if (!(await this.storageRepository.checkFileExists(candidate))) {
        return candidate;
      }
    }
    throw new BadRequestException(`Could not find a unique folder for ${basePath}`);
  }

  protected async moveFileToFolder(sourcePath: string, folderPath: string, originalFileName: string): Promise<string> {
    await this.assertLibraryPathWritable(folderPath);
    this.mkdirLibraryFolder(folderPath);
    const destination = await this.uniqueDestinationPath(folderPath, originalFileName, sourcePath);
    if (normalizeLibraryPath(sourcePath) === normalizeLibraryPath(destination)) {
      return destination;
    }
    try {
      await this.storageRepository.rename(sourcePath, destination);
    } catch (error: any) {
      if (error?.code === 'EXDEV') {
        await this.storageRepository.copyFile(sourcePath, destination);
        await this.storageRepository.unlink(sourcePath);
      } else {
        this.throwIfNotWritable(error);
      }
    }
    return destination;
  }

  protected async relocateAssetToFolder(assetId: string, folderPath: string, libraryId: string): Promise<void> {
    const assets = (await this.assetRepository.getByIds([assetId])) ?? [];
    const asset = assets[0];
    if (!asset) {
      return;
    }

    const importPaths = (await this.libraryRepository.get(libraryId))?.importPaths ?? [];
    if (!this.isRelocatableToLibraryFolder(asset.originalPath, importPaths)) {
      return;
    }

    const destination = await this.moveFileToFolder(asset.originalPath, folderPath, asset.originalFileName);
    const sidecars = (await this.assetFileRepository.search({ assetId: asset.id, type: AssetFileType.Sidecar })) ?? [];
    for (const sidecar of sidecars) {
      const sidecarDestination = await this.moveFileToFolder(sidecar.path, folderPath, basename(sidecar.path));
      await this.assetRepository.upsertFile({
        assetId: asset.id,
        path: sidecarDestination,
        type: AssetFileType.Sidecar,
        isEdited: sidecar.isEdited,
      });
    }

    await this.assetRepository.update({
      id: asset.id,
      originalPath: destination,
      libraryId,
      isExternal: true,
    });
  }

  protected async relocateAssetsToMappedAlbum(albumId: string, assetIds: string[]): Promise<void> {
    if (assetIds.length === 0) {
      return;
    }

    const mapping = await this.libraryRepository.getFolderAlbumByAlbumId(albumId);
    if (!mapping) {
      return;
    }

    for (const assetId of assetIds) {
      await this.relocateAssetToFolder(assetId, mapping.folderPath, mapping.libraryId);
    }
  }

  /**
   * Folder albums only include files in that folder (or files we can move there:
   * inbox, upload staging, import root). Skip checksum duplicates and photos that
   * already live in a different library folder — those inflate the album count
   * without adding a file.
   */
  protected async excludeAssetsAlreadyInFolder(
    libraryId: string,
    folderPath: string,
    assetIds: string[],
  ): Promise<string[]> {
    if (assetIds.length === 0) {
      return [];
    }

    const incoming = (await this.assetRepository.getByIds(assetIds)) ?? [];
    if (incoming.length === 0) {
      return [];
    }

    const inFolder =
      (await this.assetRepository.getIdsByOriginalPathPrefix(libraryId, folderPathPrefix(folderPath))) ?? [];
    const folderIds = inFolder.map((asset) => asset.id);
    const existing = folderIds.length > 0 ? ((await this.assetRepository.getByIds(folderIds)) ?? []) : [];
    const checksumToFolderId = new Map(existing.map((asset) => [asset.checksum.toString('hex'), asset.id] as const));
    const importPaths = (await this.libraryRepository.get(libraryId))?.importPaths ?? [];
    const folder = normalizeLibraryPath(folderPath);

    return incoming
      .filter((asset) => {
        const parent = getParentDir(asset.originalPath);
        if (parent === folder) {
          return true;
        }

        const alreadyInFolder = checksumToFolderId.get(asset.checksum.toString('hex'));
        if (alreadyInFolder && alreadyInFolder !== asset.id) {
          return false;
        }

        if (this.isRelocatableToLibraryFolder(asset.originalPath, importPaths)) {
          return true;
        }

        const leaf = getLeafFolder(asset.originalPath, importPaths);
        return !leaf || normalizeLibraryPath(leaf) === folder;
      })
      .map((asset) => asset.id);
  }

  private isRelocatableToLibraryFolder(originalPath: string, importPaths: string[]): boolean {
    const inboxPath = getInboxPath(importPaths);
    const uploadRoot = normalizeLibraryPath(StorageCore.getBaseFolder(StorageFolder.Upload));
    const path = normalizeLibraryPath(originalPath);
    const inUploadStaging = path === uploadRoot || path.startsWith(`${uploadRoot}/`);
    const inInbox = inboxPath
      ? path.startsWith(`${inboxPath}/`) || getParentDir(originalPath) === inboxPath
      : false;
    const atImportRoot = !!findImportPath(originalPath, importPaths) && !getLeafFolder(originalPath, importPaths);
    return inUploadStaging || inInbox || atImportRoot;
  }

  protected async moveLibraryAssetsToTrash(
    assets: Array<{ id: string; libraryId: string | null; originalPath: string; originalFileName: string }>,
  ): Promise<void> {
    for (const asset of assets) {
      if (!asset.libraryId) {
        continue;
      }

      const library = await this.libraryRepository.get(asset.libraryId);
      const importPath = findImportPath(asset.originalPath, library?.importPaths ?? []);
      if (!importPath) {
        continue;
      }

      try {
        await this.moveFileToFolder(
          asset.originalPath,
          getLibraryTrashDir(importPath),
          `${asset.id}${extname(asset.originalFileName)}`,
        );
      } catch (error: any) {
        if (error?.code === 'ENOENT') {
          await this.assetRepository.update({ id: asset.id, isOffline: true });
          continue;
        }
        this.throwIfNotWritable(error);
      }
    }
  }

  protected async restoreLibraryAssetsFromTrash(assetIds: string[]): Promise<void> {
    if (assetIds.length === 0) {
      return;
    }

    const assets = (await this.assetRepository.getByIds(assetIds)) ?? [];
    const libraryIds = new Set<string>();
    for (const asset of assets) {
      if (!asset.libraryId) {
        continue;
      }

      libraryIds.add(asset.libraryId);
      await this.restoreLibraryAssetFromTrash({
        id: asset.id,
        libraryId: asset.libraryId,
        originalPath: asset.originalPath,
        originalFileName: asset.originalFileName,
      });
      await this.addAssetToMappedFolderAlbum({
        id: asset.id,
        libraryId: asset.libraryId,
        originalPath: asset.originalPath,
      });
    }

    await this.jobRepository.queueAll(
      [...libraryIds].map((id) => ({ name: JobName.LibrarySyncFolderAlbums, data: { id } })),
    );
  }

  protected async restoreLibraryAssetFromTrash(asset: {
    id: string;
    libraryId: string;
    originalPath: string;
    originalFileName: string;
  }): Promise<string | undefined> {
    const library = await this.libraryRepository.get(asset.libraryId);
    const importPaths = library?.importPaths ?? [];
    const importPath = findImportPath(asset.originalPath, importPaths) ?? importPaths[0];
    if (!importPath) {
      return;
    }

    const folderPath = await this.ensureRestoredAlbumFolder(asset.libraryId, asset.originalPath, importPaths, importPath);

    const originalExists = await this.storageRepository.checkFileExists(asset.originalPath);
    if (originalExists) {
      await this.assetRepository.update({ id: asset.id, isOffline: false });
      return asset.originalPath;
    }

    const trashPath = await this.findLibraryTrashFile(importPath, asset);
    if (!trashPath) {
      this.logger.warn(`No library trash file found for asset ${asset.id} (${asset.originalPath})`);
      await this.assetRepository.update({ id: asset.id, isOffline: true });
      return;
    }

    try {
      const destination = await this.moveFileToFolder(
        trashPath,
        folderPath,
        asset.originalFileName || basename(asset.originalPath),
      );
      await this.assetRepository.update({ id: asset.id, originalPath: destination, isOffline: false });
      return destination;
    } catch (error: any) {
      if (error?.code === 'ENOENT') {
        await this.assetRepository.update({ id: asset.id, isOffline: true });
        return;
      }
      this.throwIfNotWritable(error);
    }
  }

  private async ensureRestoredAlbumFolder(
    libraryId: string,
    originalPath: string,
    importPaths: string[],
    importPath: string,
  ): Promise<string> {
    const leafFolder = getLeafFolder(originalPath, importPaths);
    const mapping = leafFolder
      ? await this.libraryRepository.getFolderAlbumByPath(libraryId, normalizeLibraryPath(leafFolder))
      : undefined;
    const folderPath = mapping?.folderPath ?? leafFolder ?? getParentDir(originalPath) ?? importPath;
    await this.assertLibraryPathWritable(folderPath);
    this.mkdirLibraryFolder(folderPath);
    return folderPath;
  }

  private async findLibraryTrashFile(
    importPath: string,
    asset: { id: string; originalPath: string; originalFileName: string },
  ): Promise<string | undefined> {
    const candidates = [
      getLibraryTrashFilePath(importPath, asset.id, asset.originalFileName),
      getLibraryTrashFilePath(importPath, asset.id, asset.originalPath),
    ];
    for (const candidate of new Set(candidates)) {
      if (await this.storageRepository.checkFileExists(candidate)) {
        return candidate;
      }
    }

    const trashDir = getLibraryTrashDir(importPath);
    let entries: Array<{ isFile: () => boolean; name: string }> = [];
    try {
      entries = (await this.storageRepository.readdirWithTypes(trashDir)) ?? [];
    } catch {
      entries = [];
    }
    const match = entries.find((entry) => entry.isFile() && entry.name.startsWith(asset.id));
    if (match) {
      return join(trashDir, match.name).replaceAll('\\', '/');
    }
  }

  private async addAssetToMappedFolderAlbum(asset: {
    id: string;
    libraryId: string;
    originalPath: string;
  }): Promise<void> {
    const library = await this.libraryRepository.get(asset.libraryId);
    const folder = getLeafFolder(asset.originalPath, library?.importPaths ?? []);
    if (!folder) {
      return;
    }

    const mapping = await this.libraryRepository.getFolderAlbumByPath(asset.libraryId, normalizeLibraryPath(folder));
    if (!mapping) {
      return;
    }

    await this.albumRepository.addAssetIds(mapping.albumId, [asset.id]);
  }

  protected async getLibraryTrashPaths(
    asset: { id: string; libraryId: string | null; originalPath: string; originalFileName: string },
  ): Promise<string[]> {
    if (!asset.libraryId) {
      return [];
    }

    const library = await this.libraryRepository.get(asset.libraryId);
    const importPath = findImportPath(asset.originalPath, library?.importPaths ?? []) ?? library?.importPaths[0];
    if (!importPath) {
      return [];
    }

    return [getLibraryTrashFilePath(importPath, asset.id, asset.originalFileName)];
  }

  protected async createLoginResponse(
    user: UserAdmin,
    loginDetails: LoginDetails,
    oauthSid?: string,
    oauthBearerToken?: string,
  ) {
    const token = this.cryptoRepository.randomBytesAsText(32);
    const hashed = this.cryptoRepository.hashSha256(token);

    await this.sessionRepository.create({
      token: hashed,
      deviceOS: loginDetails.deviceOS,
      deviceType: loginDetails.deviceType,
      appVersion: loginDetails.appVersion,
      userId: user.id,
      oauthSid: oauthSid ?? null,
      oauthBearerToken: oauthBearerToken ?? null,
    });

    return mapLoginResponse(user, token);
  }
}
