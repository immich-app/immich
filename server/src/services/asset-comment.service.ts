import { BadRequestException, Injectable } from '@nestjs/common';
import { OnEvent } from 'src/decorators.js';
import { AssetCommentCreateDto, AssetCommentResponseDto, mapAssetComment } from 'src/dtos/asset-comment.dto.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import { BootstrapEventPriority, DatabaseLock, JobName, Permission } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { AssetCommentRepository } from 'src/repositories/asset-comment.repository.js';
import { DatabaseRepository } from 'src/repositories/database.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { ResourceRepository } from 'src/repositories/resource.repository.js';
import { requireAccess } from 'src/utils/access.js';

const assetCommentsPath = (assetId: string) => `/assets/${assetId}/comments`;

@Injectable()
export class AssetCommentService {
  constructor(
    private accessRepository: AccessRepository,
    private assetCommentRepository: AssetCommentRepository,
    private databaseRepository: DatabaseRepository,
    private jobRepository: JobRepository,
    private resourceRepository: ResourceRepository,
  ) {}

  @OnEvent({ name: 'AppBootstrap', priority: BootstrapEventPriority.DatabaseService + 1 })
  async onBootstrap() {
    await this.databaseRepository.withLock(DatabaseLock.Migrations, () => this.assetCommentRepository.createTable());
  }

  async getAll(auth: AuthDto, assetId: string): Promise<AssetCommentResponseDto[]> {
    await this.requireAssetRead(auth, assetId);
    const comments = await this.assetCommentRepository.getByAssetId(assetId);
    return comments.map((comment) => mapAssetComment(comment));
  }

  async create(auth: AuthDto, assetId: string, dto: AssetCommentCreateDto): Promise<AssetCommentResponseDto> {
    await this.requireAssetRead(auth, assetId);
    const comment = await this.assetCommentRepository.create({
      assetId,
      userId: auth.user.id,
      comment: dto.comment,
    });
    await this.onCommentsChanged(auth, assetId);
    return mapAssetComment(comment);
  }

  async delete(auth: AuthDto, assetId: string, commentId: string): Promise<void> {
    await this.requireAssetRead(auth, assetId);
    const comment = await this.assetCommentRepository.get(commentId);
    if (!comment || comment.assetId !== assetId) {
      throw new BadRequestException('Comment not found');
    }

    const isAllowed = comment.userId === auth.user.id || comment.assetOwnerId === auth.user.id;
    if (!isAllowed) {
      throw new BadRequestException('Only the comment author or the asset owner can delete this comment');
    }

    await this.assetCommentRepository.delete(commentId);
    await this.onCommentsChanged(auth, assetId);
  }

  private async requireAssetRead(auth: AuthDto, assetId: string) {
    if (auth.sharedLink) {
      throw new BadRequestException('Comments are not available through shared links');
    }

    await requireAccess(this.accessRepository, { auth, permission: Permission.AssetRead, ids: [assetId] });
  }

  private async onCommentsChanged(auth: AuthDto, assetId: string) {
    await this.jobRepository.queue({ name: JobName.SidecarWrite, data: { id: assetId } });

    const ownerId = await this.assetCommentRepository.getAssetOwnerId(assetId);
    const userIds = ownerId ? [auth.user.id, ownerId] : [auth.user.id];
    this.resourceRepository.send({ userIds, changed: [assetCommentsPath(assetId)] });
  }
}
