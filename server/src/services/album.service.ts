import { BadRequestException, Injectable } from '@nestjs/common';
import { join } from 'node:path';
import {
  AddUsersDto,
  AlbumResponseDto,
  AlbumStatisticsResponseDto,
  AlbumsAddAssetsDto,
  AlbumsAddAssetsResponseDto,
  CreateAlbumDto,
  GetAlbumsDto,
  MapAlbumDto,
  UpdateAlbumDto,
  UpdateAlbumUserDto,
  mapAlbum,
} from 'src/dtos/album.dto.js';
import { BulkIdErrorReason, BulkIdResponseDto, BulkIdsDto } from 'src/dtos/asset-ids.response.dto.js';
import { AuthDto, isMetadataHidden } from 'src/dtos/auth.dto.js';
import { MapMarkerResponseDto } from 'src/dtos/map.dto.js';
import { AlbumUserRole, AssetStatus, JobName, Permission } from 'src/enum.js';
import { AlbumAssetCount } from 'src/repositories/album.repository.js';
import { Resource } from 'src/resource-paths.js';
import { BaseService } from 'src/services/base.service.js';
import { addAssets, removeAssets } from 'src/utils/asset.util.js';
import { asDateTimeString } from 'src/utils/date.js';
import {
  folderPathPrefix,
  getNewAlbumFolderPath,
  getParentDir,
  normalizeLibraryPath,
  sanitizeAlbumFolderName,
} from 'src/utils/library-folder-album.js';
import { findOrFail } from 'src/utils/misc.js';
import { getPreferences } from 'src/utils/preferences.js';

const getUserIds = (album: { albumUsers: { user: { id: string } }[] }) => album.albumUsers.map(({ user }) => user.id);

const mapAlbumMetadata = (metadata?: AlbumAssetCount) => ({
  startDate: asDateTimeString(metadata?.startDate ?? undefined),
  endDate: asDateTimeString(metadata?.endDate ?? undefined),
  assetCount: metadata?.assetCount ?? 0,
  // lastModifiedAssetTimestamp is only used in mobile app, please remove if not need
  lastModifiedAssetTimestamp: asDateTimeString(metadata?.lastModifiedAssetTimestamp ?? undefined),
});

@Injectable()
export class AlbumService extends BaseService {
  async getStatistics(auth: AuthDto): Promise<AlbumStatisticsResponseDto> {
    const [owned, shared, notShared] = await Promise.all([
      this.albumRepository.getAll(auth.user.id, { isOwned: true }),
      this.albumRepository.getAll(auth.user.id, { isShared: true }),
      this.albumRepository.getAll(auth.user.id, { isOwned: true, isShared: false }),
    ]);

    return {
      owned: owned.length,
      shared: shared.length,
      notShared: notShared.length,
    };
  }

  async getAll({ user: { id: ownerId } }: AuthDto, { assetId, ...rest }: GetAlbumsDto): Promise<AlbumResponseDto[]> {
    await this.albumRepository.updateThumbnails();

    const albums = assetId
      ? await this.albumRepository.getByAssetId(ownerId, assetId)
      : await this.albumRepository.getAll(ownerId, rest);

    if (albums.length === 0) {
      return [];
    }

    // Get asset count for each album. Then map the result to an object:
    // { [albumId]: assetCount }
    const results = await this.albumRepository.getMetadataForIds(albums.map((album) => album.id));
    const albumMetadata: Record<string, AlbumAssetCount> = {};
    for (const metadata of results) {
      albumMetadata[metadata.albumId] = metadata;
    }

    return albums.map((album) => ({
      ...mapAlbum(album),
      sharedLinks: undefined,
      ...mapAlbumMetadata(albumMetadata[album.id]),
    }));
  }

  async get(auth: AuthDto, id: string): Promise<AlbumResponseDto> {
    await this.requireAccess({ auth, permission: Permission.AlbumRead, ids: [id] });
    await this.albumRepository.updateThumbnails();
    const album = await this.findOrFail(id, auth.user.id);

    const hasSharedUsers = album.albumUsers && album.albumUsers.length > 1;
    const hasSharedLink = album.sharedLinks && album.sharedLinks.length > 0;
    const isShared = hasSharedUsers || hasSharedLink;

    return {
      ...(await this.mapWithMetadata(album, auth)),
      contributorCounts:
        isShared && !auth.sharedLink ? await this.albumRepository.getContributorCounts(album.id) : undefined,
    };
  }

  async getMapMarkers(auth: AuthDto, id: string): Promise<MapMarkerResponseDto[]> {
    await this.requireAccess({ auth, permission: Permission.AlbumRead, ids: [id] });

    if (isMetadataHidden(auth)) {
      return [];
    }

    return this.mapRepository.getAlbumMapMarkers(id);
  }

  async create(auth: AuthDto, dto: CreateAlbumDto): Promise<AlbumResponseDto> {
    const albumUsers = (dto.albumUsers || []).filter(({ userId }) => userId !== auth.user.id);

    for (const { userId } of albumUsers) {
      const exists = await this.userRepository.get(userId, {});
      if (!exists) {
        this.logger.debug('Album creation failed: user not found');
        throw new BadRequestException('Invalid user');
      }
    }

    const allowedAssetIdsSet = await this.checkAccess({
      auth,
      permission: Permission.AssetShare,
      ids: dto.assetIds || [],
    });
    const assetIds = [...allowedAssetIdsSet].map((id) => id);

    const userMetadata = await this.userRepository.getMetadata(auth.user.id);

    const album = await this.albumRepository.create(
      {
        albumName: dto.albumName,
        description: dto.description,
        albumThumbnailAssetId: assetIds[0] || null,
        order: getPreferences(userMetadata).albums.defaultAssetOrder,
      },
      assetIds,
      [{ userId: auth.user.id, role: AlbumUserRole.Owner }, ...albumUsers],
      auth.user.id,
    );
    this.resourceRepository.send({
      userIds: [auth.user.id, ...albumUsers.map(({ userId }) => userId)],
      changed: [Resource.albums()],
    });

    try {
      await this.createExternalAlbumFolder(auth.user.id, album.id, dto.albumName);
      await this.relocateAssetsToMappedAlbum(album.id, assetIds);
    } catch (error) {
      await this.albumRepository.delete(album.id);
      throw error;
    }

    for (const { userId } of albumUsers) {
      await this.eventRepository.emit('AlbumInvite', { id: album.id, userId, senderName: auth.user.name });
    }

    return this.mapWithMetadata(album);
  }

  async update(auth: AuthDto, id: string, dto: UpdateAlbumDto): Promise<AlbumResponseDto> {
    await this.requireAccess({ auth, permission: Permission.AlbumUpdate, ids: [id] });

    const album = await this.findOrFail(id, auth.user.id);

    if (dto.albumThumbnailAssetId) {
      const results = await this.albumRepository.getAssetIds(id, [dto.albumThumbnailAssetId]);
      if (results.size === 0) {
        throw new BadRequestException('Invalid album thumbnail');
      }
    }

    if (dto.albumName && dto.albumName !== album.albumName) {
      await this.renameExternalAlbumFolder(album.id, dto.albumName);
    }

    const updatedAlbum = await this.albumRepository.update(
      album.id,
      {
        id: album.id,
        albumName: dto.albumName,
        description: dto.description,
        albumThumbnailAssetId: dto.albumThumbnailAssetId,
        isActivityEnabled: dto.isActivityEnabled,
        order: dto.order,
      },
      auth.user.id,
    );
    this.resourceRepository.send({ userIds: getUserIds(album), changed: [Resource.album({ id })] });

    return this.mapWithMetadata(updatedAlbum);
  }

  async delete(auth: AuthDto, id: string): Promise<void> {
    await this.requireAccess({ auth, permission: Permission.AlbumDelete, ids: [id] });
    const album = await this.findOrFail(id, auth.user.id);
    await this.deleteExternalAlbumFolder(id);
    await this.albumRepository.delete(id);
    this.resourceRepository.send({
      userIds: getUserIds(album),
      changed: [Resource.albumStatistics()],
      deleted: [Resource.album({ id })],
    });
    for (const [userId, sharedLinks] of Map.groupBy(album.sharedLinks, ({ userId }) => userId)) {
      this.resourceRepository.send({
        userIds: [userId],
        deleted: sharedLinks.map((link) => Resource.sharedLink(link)),
      });
    }
  }

  async addAssets(auth: AuthDto, id: string, dto: BulkIdsDto): Promise<BulkIdResponseDto[]> {
    const album = await this.findOrFail(id, auth.user.id);
    await this.requireAccess({ auth, permission: Permission.AlbumAssetCreate, ids: [id] });

    const mapping = await this.libraryRepository.getFolderAlbumByAlbumId(id);
    const ids = mapping
      ? await this.excludeAssetsAlreadyInFolder(mapping.libraryId, mapping.folderPath, dto.ids)
      : dto.ids;

    await this.relocateAssetsToMappedAlbum(id, ids);

    const results = await addAssets(
      auth,
      { access: this.accessRepository, bulk: this.albumRepository },
      { parentId: id, assetIds: ids, permission: Permission.AssetShare },
    );

    const { id: firstNewAssetId } = results.find(({ success }) => success) || {};
    if (firstNewAssetId) {
      await this.albumRepository.update(
        id,
        {
          id,
          updatedAt: new Date(),
          albumThumbnailAssetId: album.albumThumbnailAssetId ?? firstNewAssetId,
        },
        auth.user.id,
      );

      const userIds = getUserIds(album);
      this.resourceRepository.send({ userIds, changed: [Resource.album({ id })] });
      const recipientIds = userIds.filter((userId) => userId !== auth.user.id);
      await this.eventRepository.emit('AlbumUpdate', { id, userIds, recipientIds });
    }

    return results;
  }

  async addAssetsToAlbums(auth: AuthDto, dto: AlbumsAddAssetsDto): Promise<AlbumsAddAssetsResponseDto> {
    const results: AlbumsAddAssetsResponseDto = {
      success: false,
      error: BulkIdErrorReason.DUPLICATE,
    };

    const allowedAlbumIds = await this.checkAccess({
      auth,
      permission: Permission.AlbumAssetCreate,
      ids: dto.albumIds,
    });
    if (allowedAlbumIds.size === 0) {
      results.error = BulkIdErrorReason.NO_PERMISSION;
      return results;
    }

    const allowedAssetIds = await this.checkAccess({ auth, permission: Permission.AssetShare, ids: dto.assetIds });
    if (allowedAssetIds.size === 0) {
      results.error = BulkIdErrorReason.NO_PERMISSION;
      return results;
    }

    const albumAssetValues: { albumId: string; assetId: string }[] = [];
    const events: { id: string; userIds: string[]; recipientIds: string[] }[] = [];
    for (const albumId of allowedAlbumIds) {
      const mapping = await this.libraryRepository.getFolderAlbumByAlbumId(albumId);
      const ids = mapping
        ? await this.excludeAssetsAlreadyInFolder(mapping.libraryId, mapping.folderPath, [...allowedAssetIds])
        : [...allowedAssetIds];
      await this.relocateAssetsToMappedAlbum(albumId, ids);
      const existingAssetIds = await this.albumRepository.getAssetIds(albumId, ids);
      const notPresentAssetIds = ids.filter((assetId) => !existingAssetIds.has(assetId));
      if (notPresentAssetIds.length === 0) {
        continue;
      }
      const album = await this.findOrFail(albumId, auth.user.id);
      results.error = undefined;
      results.success = true;

      for (const assetId of notPresentAssetIds) {
        albumAssetValues.push({ albumId, assetId });
      }
      await this.albumRepository.update(
        albumId,
        {
          id: albumId,
          updatedAt: new Date(),
          albumThumbnailAssetId: album.albumThumbnailAssetId ?? notPresentAssetIds[0],
        },
        auth.user.id,
      );
      const userIds = getUserIds(album);
      const recipientIds = userIds.filter((userId) => userId !== auth.user.id);
      events.push({ id: albumId, userIds, recipientIds });
    }

    await this.albumRepository.addAssetIdsToAlbums(albumAssetValues);
    for (const event of events) {
      this.resourceRepository.send({ userIds: event.userIds, changed: [Resource.album(event)] });
      await this.eventRepository.emit('AlbumUpdate', event);
    }

    return results;
  }

  async removeAssets(auth: AuthDto, id: string, dto: BulkIdsDto): Promise<BulkIdResponseDto[]> {
    await this.requireAccess({ auth, permission: Permission.AlbumAssetDelete, ids: [id] });

    const album = await this.findOrFail(id, auth.user.id);
    const results = await removeAssets(
      auth,
      { access: this.accessRepository, bulk: this.albumRepository },
      { parentId: id, assetIds: dto.ids, canAlwaysRemove: Permission.AlbumDelete },
    );

    const removedIds = results.filter(({ success }) => success).map(({ id }) => id);
    if (removedIds.length > 0) {
      if (album.albumThumbnailAssetId && removedIds.includes(album.albumThumbnailAssetId)) {
        await this.albumRepository.updateThumbnails();
      }

      const userIds = getUserIds(album);
      this.resourceRepository.send({ userIds, changed: [Resource.album({ id })] });
      await this.eventRepository.emit('AlbumUpdate', { id, userIds, recipientIds: [] });
    }

    return results;
  }

  async addUsers(auth: AuthDto, id: string, { albumUsers }: AddUsersDto): Promise<AlbumResponseDto> {
    await this.requireAccess({ auth, permission: Permission.AlbumShare, ids: [id] });

    const album = await this.findOrFail(id, auth.user.id);
    const addedUserIds: string[] = [];

    for (const { userId, role } of albumUsers) {
      if (role === AlbumUserRole.Owner) {
        throw new BadRequestException('Cannot add another owner');
      }

      const exists = album.albumUsers.some(({ user: { id } }) => id === userId);
      if (exists) {
        continue;
      }

      const user = await this.userRepository.get(userId, {});
      if (!user) {
        this.logger.debug('Adding user to album failed: user not found');
        throw new BadRequestException('Invalid user');
      }

      await this.albumUserRepository.create({ userId, albumId: id, role });
      addedUserIds.push(userId);
      await this.eventRepository.emit('AlbumInvite', { id, userId, senderName: auth.user.name });
    }

    if (addedUserIds.length > 0) {
      this.resourceRepository.send({
        userIds: [...getUserIds(album), ...addedUserIds],
        changed: [Resource.album({ id }), Resource.albumStatistics()],
      });
    }

    return this.mapWithMetadata(await this.findOrFail(id, auth.user.id));
  }

  async removeUser(auth: AuthDto, id: string, userId: string | 'me'): Promise<void> {
    if (userId === 'me') {
      userId = auth.user.id;
    }

    const album = await this.findOrFail(id, auth.user.id);

    const exists = album.albumUsers.find(({ user: { id } }) => id === userId);
    if (!exists) {
      throw new BadRequestException('Album not shared with user');
    }

    if (
      exists.role === AlbumUserRole.Owner &&
      album.albumUsers.filter(({ role }) => role === AlbumUserRole.Owner).length === 1
    ) {
      throw new BadRequestException('Cannot remove the last album owner');
    }

    // non-admin can remove themselves
    if (auth.user.id !== userId) {
      await this.requireAccess({ auth, permission: Permission.AlbumShare, ids: [id] });
    }

    await this.albumUserRepository.delete({ albumId: id, userId });
    this.resourceRepository.send({
      userIds: getUserIds(album),
      changed: [Resource.album({ id }), Resource.albumStatistics()],
    });
  }

  async updateUser(auth: AuthDto, id: string, userId: string, dto: UpdateAlbumUserDto): Promise<void> {
    await this.requireAccess({ auth, permission: Permission.AlbumShare, ids: [id] });

    const album = await this.findOrFail(id, userId);
    const owner = album.albumUsers[0];

    if (owner.user.id === userId) {
      throw new BadRequestException('User is owner');
    }

    await this.albumUserRepository.update({ albumId: id, userId }, { role: dto.role });
    this.resourceRepository.send({ userIds: getUserIds(album), changed: [Resource.album({ id })] });
  }

  private async createExternalAlbumFolder(userId: string, albumId: string, albumName: string): Promise<void> {
    const library = await this.getDefaultExternalLibrary(userId);
    const basePath = library ? getNewAlbumFolderPath(library.importPaths, albumName) : undefined;
    if (!library || !basePath) {
      return;
    }

    await this.assertLibraryPathWritable(getParentDir(basePath) || basePath);
    const intendedPath = normalizeLibraryPath(basePath);
    const existingMapping = await this.libraryRepository.getFolderAlbumByPath(library.id, intendedPath);
    const folderPath = existingMapping ? await this.uniqueAlbumFolderPath(basePath) : intendedPath;
    this.mkdirLibraryFolder(folderPath);

    try {
      await this.libraryRepository.createFolderAlbum({
        albumId,
        libraryId: library.id,
        folderPath,
      });
    } catch (error) {
      try {
        if (existingMapping) {
          await this.storageRepository.unlinkDir(folderPath, { recursive: true, force: true });
        }
      } catch {
        // The album row is rolled back by the caller; ignore cleanup errors.
      }
      throw error;
    }

    await this.attachExistingFolderAssets(userId, albumId, library.id, folderPath);
    await this.jobRepository.queue({ name: JobName.LibrarySyncFilesQueueAll, data: { id: library.id } });
  }

  private async attachExistingFolderAssets(
    userId: string,
    albumId: string,
    libraryId: string,
    folderPath: string,
  ): Promise<void> {
    const assets =
      (await this.assetRepository.getIdsByOriginalPathPrefix(libraryId, folderPathPrefix(folderPath))) ?? [];
    if (assets.length === 0) {
      return;
    }

    const assetIds = assets.map((asset) => asset.id);
    await this.albumRepository.addAssetIds(albumId, assetIds);
    await this.albumRepository.update(albumId, { albumThumbnailAssetId: assetIds[0] }, userId);
  }

  private async renameExternalAlbumFolder(albumId: string, newName: string): Promise<void> {
    const mapping = await this.libraryRepository.getFolderAlbumByAlbumId(albumId);
    if (!mapping) {
      return;
    }

    const currentPath = normalizeLibraryPath(mapping.folderPath);
    const destinationBase = join(getParentDir(currentPath), sanitizeAlbumFolderName(newName)).replaceAll('\\', '/');
    let destinationPath = destinationBase;
    if (normalizeLibraryPath(destinationBase) !== currentPath) {
      destinationPath = await this.uniqueAlbumFolderPath(destinationBase);
    }

    if (destinationPath !== currentPath) {
      await this.assertLibraryPathWritable(getParentDir(currentPath));
      try {
        await this.storageRepository.rename(currentPath, destinationPath);
      } catch (error: any) {
        this.throwIfNotWritable(error);
      }
    }

    const oldPrefix = folderPathPrefix(currentPath);
    const newPrefix = folderPathPrefix(destinationPath);
    await this.libraryRepository.updateFolderAlbumPath(albumId, destinationPath);
    await this.assetRepository.rewriteOriginalPathPrefix(mapping.libraryId, oldPrefix, newPrefix);
    await this.assetRepository.rewriteAssetFilePathPrefix(mapping.libraryId, oldPrefix, newPrefix);
  }

  private async deleteExternalAlbumFolder(albumId: string): Promise<void> {
    const mapping = await this.libraryRepository.getFolderAlbumByAlbumId(albumId);
    if (!mapping) {
      return;
    }

    const assets =
      (await this.assetRepository.getIdsByOriginalPathPrefix(
        mapping.libraryId,
        folderPathPrefix(mapping.folderPath),
      )) ?? [];
    if (assets.length > 0) {
      const assetIds = assets.map((asset) => asset.id);
      await this.assetRepository.updateAll(assetIds, {
        deletedAt: new Date(),
        status: AssetStatus.Deleted,
      });
      await this.jobRepository.queueAll(
        assetIds.map((id) => ({ name: JobName.AssetDelete, data: { id, deleteOnDisk: true } })),
      );
    }

    try {
      await this.storageRepository.unlinkDir(mapping.folderPath, { recursive: true, force: true });
    } catch (error: any) {
      if (error?.code !== 'ENOENT') {
        this.throwIfNotWritable(error);
      }
    }
  }

  private findOrFail(id: string, authUserId: string) {
    return findOrFail(() => this.albumRepository.getById(id, authUserId), 'Album');
  }

  private async mapWithMetadata(album: MapAlbumDto, auth?: AuthDto): Promise<AlbumResponseDto> {
    const [metadata] = await this.albumRepository.getMetadataForIds([album.id]);
    return { ...mapAlbum(album, { auth }), ...mapAlbumMetadata(metadata) };
  }
}
