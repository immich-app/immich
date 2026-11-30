import { Injectable } from '@nestjs/common';
import { ASSET_VISIBILITY_DEPENDENT_PATHS } from 'src/constants.js';
import { OnEvent, OnJob } from 'src/decorators.js';
import { BulkIdsDto } from 'src/dtos/asset-ids.response.dto.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import { TrashResponseDto } from 'src/dtos/trash.dto.js';
import { JobName, JobStatus, Permission, QueueName } from 'src/enum.js';
import { Resource } from 'src/resource-paths.js';
import { BaseService } from 'src/services/base.service.js';
import { batched } from 'src/utils/misc.js';

@Injectable()
export class TrashService extends BaseService {
  async restoreAssets(auth: AuthDto, dto: BulkIdsDto): Promise<TrashResponseDto> {
    const { ids } = dto;
    if (ids.length === 0) {
      return { count: 0 };
    }

    await this.requireAccess({ auth, permission: Permission.AssetDelete, ids });
    await this.restoreLibraryAssetsFromTrash(ids);
    const count = await this.trashRepository.restoreAll(ids);
    if (count > 0) {
      this.resourceRepository.send({
        userIds: [auth.user.id],
        changed: [Resource.assets(), ...ASSET_VISIBILITY_DEPENDENT_PATHS],
      });
      await this.eventRepository.emit('AssetRestoreAll', { assetIds: ids, userId: auth.user.id });
      this.logger.log(`Restored ${ids.length} asset(s) from trash`);
    }

    return { count: ids.length };
  }

  async restore(auth: AuthDto): Promise<TrashResponseDto> {
    const ids = ((await this.trashRepository.getTrashedIds(auth.user.id)) ?? []).map(({ id }) => id);
    await this.restoreLibraryAssetsFromTrash(ids);
    const count = await this.trashRepository.restore(auth.user.id);
    if (count > 0) {
      this.resourceRepository.send({
        userIds: [auth.user.id],
        changed: [Resource.assets(), ...ASSET_VISIBILITY_DEPENDENT_PATHS],
      });
      await this.eventRepository.emit('AssetRestoreAll', { assetIds: ids, userId: auth.user.id });
      this.logger.log(`Restored ${count} asset(s) from trash`);
    }
    return { count };
  }

  async empty(auth: AuthDto): Promise<TrashResponseDto> {
    const count = await this.trashRepository.empty(auth.user.id);
    if (count > 0) {
      this.resourceRepository.send({ userIds: [auth.user.id], changed: [Resource.assets()] });
      await this.jobRepository.queue({ name: JobName.AssetEmptyTrash, data: {} });
    }
    return { count };
  }

  @OnEvent({ name: 'AssetDeleteAll' })
  async onAssetsDelete() {
    await this.jobRepository.queue({ name: JobName.AssetEmptyTrash, data: {} });
  }

  @OnJob({ name: JobName.AssetEmptyTrash, queue: QueueName.BackgroundTask })
  async handleEmptyTrash() {
    let count = 0;
    for await (const assets of batched(this.trashRepository.getDeletedIds())) {
      await this.jobRepository.queueAll(
        assets.map(({ id }) => ({ name: JobName.AssetDelete, data: { id, deleteOnDisk: true } })),
      );
      count += assets.length;
    }

    this.logger.log(`Queued ${count} asset(s) for deletion from the trash`);

    return JobStatus.Success;
  }
}
