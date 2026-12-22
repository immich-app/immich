import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import { AssetCommentCreateDto, AssetCommentParamDto, AssetCommentResponseDto } from 'src/dtos/asset-comment.dto.js';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import { ApiTag, Permission, RouteKey } from 'src/enum.js';
import { Auth, Authenticated } from 'src/middleware/auth.guard.js';
import { AssetCommentService } from 'src/services/asset-comment.service.js';
import { UUIDParamDto } from 'src/validation.js';

@ApiTags(ApiTag.Activities)
@Controller(RouteKey.Asset)
export class AssetCommentController {
  constructor(private service: AssetCommentService) {}

  @Get(':id/comments')
  @Authenticated({ permission: Permission.ActivityRead })
  @Endpoint({
    summary: 'List asset comments',
    description: 'Returns the comments on an asset, oldest first.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  getAssetComments(@Auth() auth: AuthDto, @Param() { id }: UUIDParamDto): Promise<AssetCommentResponseDto[]> {
    return this.service.getAll(auth, id);
  }

  @Post(':id/comments')
  @Authenticated({ permission: Permission.ActivityCreate })
  @Endpoint({
    summary: 'Add an asset comment',
    description: 'Adds a comment to an asset. The comments are also written to the XMP sidecar.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  createAssetComment(
    @Auth() auth: AuthDto,
    @Param() { id }: UUIDParamDto,
    @Body() dto: AssetCommentCreateDto,
  ): Promise<AssetCommentResponseDto> {
    return this.service.create(auth, id, dto);
  }

  @Delete(':id/comments/:commentId')
  @Authenticated({ permission: Permission.ActivityDelete })
  @HttpCode(HttpStatus.NO_CONTENT)
  @Endpoint({
    summary: 'Delete an asset comment',
    description: 'Deletes a comment. Allowed for the comment author and the asset owner.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  deleteAssetComment(@Auth() auth: AuthDto, @Param() { id, commentId }: AssetCommentParamDto): Promise<void> {
    return this.service.delete(auth, id, commentId);
  }
}
