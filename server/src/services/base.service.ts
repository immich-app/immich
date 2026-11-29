import { BadRequestException, Injectable } from '@nestjs/common';
import { Insertable } from 'kysely';
import sanitize from 'sanitize-filename';
import { basename, dirname, extname, join } from 'node:path';
import { SALT_ROUNDS } from 'src/constants';
import { StorageCore } from 'src/cores/storage.core';
import { Library, UserAdmin } from 'src/database';
import { AssetFileType, JobName, StorageFolder } from 'src/enum';
import { SystemConfig } from 'src/dtos/config.dto';
import { AccessRepository } from 'src/repositories/access.repository';
import { ActivityRepository } from 'src/repositories/activity.repository';
import { AlbumUserRepository } from 'src/repositories/album-user.repository';
import { AlbumRepository } from 'src/repositories/album.repository';
import { ApiKeyRepository } from 'src/repositories/api-key.repository';
import { AppRepository } from 'src/repositories/app.repository';
import { AssetEditRepository } from 'src/repositories/asset-edit.repository';
import { AssetFileRepository } from 'src/repositories/asset-file.repository';
import { AssetJobRepository } from 'src/repositories/asset-job.repository';
import { AssetRepository } from 'src/repositories/asset.repository';
import { ClusterGroupRepository } from 'src/repositories/cluster-group.repository';
import { ConfigRepository } from 'src/repositories/config.repository';
import { CronRepository } from 'src/repositories/cron.repository';
import { CryptoRepository } from 'src/repositories/crypto.repository';
import { DatabaseRepository } from 'src/repositories/database.repository';
import { DownloadRepository } from 'src/repositories/download.repository';
import { DuplicateRepository } from 'src/repositories/duplicate.repository';
import { EmailRepository } from 'src/repositories/email.repository';
import { EventRepository } from 'src/repositories/event.repository';
import { IntegrityRepository } from 'src/repositories/integrity.repository';
import { JobRepository } from 'src/repositories/job.repository';
import { LibraryRepository } from 'src/repositories/library.repository';
import { LoggingRepository } from 'src/repositories/logging.repository';
import { MachineLearningRepository } from 'src/repositories/machine-learning.repository';
import { MapRepository } from 'src/repositories/map.repository';
import { MediaRepository } from 'src/repositories/media.repository';
import { MemoryRepository } from 'src/repositories/memory.repository';
import { MetadataRepository } from 'src/repositories/metadata.repository';
import { MoveRepository } from 'src/repositories/move.repository';
import { NotificationRepository } from 'src/repositories/notification.repository';
import { OAuthRepository } from 'src/repositories/oauth.repository';
import { OcrRepository } from 'src/repositories/ocr.repository';
import { PartnerRepository } from 'src/repositories/partner.repository';
import { PersonRepository } from 'src/repositories/person.repository';
import { PluginRepository } from 'src/repositories/plugin.repository';
import { ProcessRepository } from 'src/repositories/process.repository';
import { SearchRepository } from 'src/repositories/search.repository';
import { ServerInfoRepository } from 'src/repositories/server-info.repository';
import { SessionRepository } from 'src/repositories/session.repository';
import { SharedLinkAssetRepository } from 'src/repositories/shared-link-asset.repository';
import { SharedLinkRepository } from 'src/repositories/shared-link.repository';
import { StackRepository } from 'src/repositories/stack.repository';
import { StorageRepository } from 'src/repositories/storage.repository';
import { SyncCheckpointRepository } from 'src/repositories/sync-checkpoint.repository';
import { SyncRepository } from 'src/repositories/sync.repository';
import { SystemMetadataRepository } from 'src/repositories/system-metadata.repository';
import { TagRepository } from 'src/repositories/tag.repository';
import { TelemetryRepository } from 'src/repositories/telemetry.repository';
import { TrashRepository } from 'src/repositories/trash.repository';
import { UserRepository } from 'src/repositories/user.repository';
import { VersionHistoryRepository } from 'src/repositories/version-history.repository';
import { VideoStreamRepository } from 'src/repositories/video-stream.repository';
import { ViewRepository } from 'src/repositories/view-repository';
import { WebsocketRepository } from 'src/repositories/websocket.repository';
import { WorkflowRepository } from 'src/repositories/workflow.repository';
import { UserTable } from 'src/schema/tables/user.table';
import { ClassConstructor } from 'src/types';
import { AccessRequest, checkAccess, requireAccess } from 'src/utils/access';
import { getConfig, updateConfig } from 'src/utils/config';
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
} from 'src/utils/library-folder-album';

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
  PersonRepository,
  PluginRepository,
  ProcessRepository,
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
    protected personRepository: PersonRepository,
    protected pluginRepository: PluginRepository,
    protected processRepository: ProcessRepository,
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
      ctx.personRepository,
      ctx.pluginRepository,
      ctx.processRepository,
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
      payload.storageLabel = sanitize(payload.storageLabel.replaceAll('.', ''));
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
}
