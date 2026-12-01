import { BadRequestException, Injectable } from '@nestjs/common';
import { OnEvent, OnJob } from 'src/decorators.js';
import { SmartAlbumRuleUpsertDto } from 'src/dtos/smart-album.dto.js';
import { AssetStatus, AssetVisibility, JobName, JobStatus, QueueName } from 'src/enum.js';
import type { ArgOf } from 'src/repositories/event.repository.js';
import { BaseService } from 'src/services/base.service.js';
import type { JobOf } from 'src/types.js';
import { handlePromiseError } from 'src/utils/misc.js';

interface SmartAlbumRule {
  startDate: Date | null;
  endDate: Date | null;
  ownerIds: string[];
}

interface SmartAlbumAsset {
  id: string;
  ownerId: string;
  fileCreatedAt: Date;
  status: AssetStatus;
  visibility: AssetVisibility;
  deletedAt: Date | null;
}

@Injectable()
export class SmartAlbumService extends BaseService {
  @OnJob({ name: JobName.SmartAlbumSyncAll, queue: QueueName.BackgroundTask })
  async handleSyncAll(): Promise<JobStatus> {
    const rules = await this.albumRepository.getSmartAlbumRules();
    await this.jobRepository.queueAll(
      rules.map((rule) => ({ name: JobName.SmartAlbumSync, data: { id: rule.albumId } })),
    );
    return JobStatus.Success;
  }

  @OnJob({ name: JobName.SmartAlbumSync, queue: QueueName.BackgroundTask })
  async handleSync(data: JobOf<JobName.SmartAlbumSync>): Promise<JobStatus> {
    if ('assetId' in data) {
      return this.syncAsset(data.assetId);
    }

    await this.syncAlbum(data.id);
    return JobStatus.Success;
  }

  @OnEvent({ name: 'AssetCreate' })
  onAssetCreate({ asset }: ArgOf<'AssetCreate'>): void {
    handlePromiseError(
      this.jobRepository.queue({ name: JobName.SmartAlbumSync, data: { assetId: asset.id } }),
      this.logger,
    );
  }

  private async syncAsset(assetId: string): Promise<JobStatus> {
    const rules = await this.albumRepository.getSmartAlbumRules();
    if (rules.length === 0) {
      return JobStatus.Skipped;
    }

    const [asset] = await this.assetRepository.getByIds([assetId]);
    if (!asset) {
      return JobStatus.Skipped;
    }

    for (const rule of rules) {
      if (this.matchesRule(asset, rule)) {
        await this.albumRepository.addAssetIds(rule.albumId, [assetId]);
      }
    }

    return JobStatus.Success;
  }

  async upsertRule(albumId: string, dto: SmartAlbumRuleUpsertDto) {
    const startDate = dto.startDate ?? null;
    const endDate = dto.endDate ?? null;
    const ownerIds = [...new Set((dto.ownerIds ?? []).map((id) => id.toLowerCase()))];

    const saved = await this.albumRepository.upsertSmartAlbumRule({ albumId, startDate, endDate, ownerIds });
    if (!saved) {
      throw new BadRequestException('Album not found');
    }

    handlePromiseError(
      this.jobRepository.queue({ name: JobName.SmartAlbumSync, data: { id: saved.albumId } }),
      this.logger,
    );
    return saved;
  }

  async deleteRule(albumId: string): Promise<void> {
    await this.albumRepository.deleteSmartAlbumRule(albumId);
  }

  getRules() {
    return this.albumRepository.getSmartAlbumRules();
  }

  getRule(albumId: string) {
    return this.albumRepository.getSmartAlbumRule(albumId);
  }

  sync(albumId: string) {
    return this.syncAlbum(albumId);
  }

  private matchesRule(asset: SmartAlbumAsset, rule: SmartAlbumRule) {
    if (!rule.ownerIds.includes(asset.ownerId)) {
      return false;
    }

    if (asset.deletedAt || asset.status !== AssetStatus.Active) {
      return false;
    }

    if (asset.visibility !== AssetVisibility.Timeline && asset.visibility !== AssetVisibility.Archive) {
      return false;
    }

    if (rule.startDate && asset.fileCreatedAt < rule.startDate) {
      return false;
    }

    if (rule.endDate && asset.fileCreatedAt > rule.endDate) {
      return false;
    }

    return true;
  }

  private async syncAlbum(albumId: string) {
    if (!(await this.albumRepository.reconcileSmartAlbum(albumId))) {
      return;
    }

    const album = await this.albumRepository.getById(albumId);
    if (!album) {
      return;
    }

    const userIds = album.albumUsers.map(({ user }) => user.id);
    await this.eventRepository.emit('AlbumUpdate', { id: albumId, userIds, recipientIds: userIds });
  }
}
