import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import { SmartAlbumIdParamDto, SmartAlbumRuleResponseDto, SmartAlbumRuleUpsertDto } from 'src/dtos/smart-album.dto.js';
import { ApiTag } from 'src/enum.js';
import { Authenticated } from 'src/middleware/auth.guard.js';
import { SmartAlbumService } from 'src/services/smart-album.service.js';

@ApiTags(ApiTag.Albums)
@Controller('smart-albums')
export class SmartAlbumController {
  constructor(private service: SmartAlbumService) {}

  @Get()
  @Authenticated({ admin: true })
  @Endpoint({
    summary: 'List smart album rules',
    description: 'List every configured smart album rule. Admin only.',
    history: new HistoryBuilder().added('v3.5'),
  })
  getAll(): Promise<SmartAlbumRuleResponseDto[]> {
    return this.service.getRules();
  }

  @Get(':albumId')
  @Authenticated({ admin: true })
  @Endpoint({
    summary: 'Retrieve a smart album rule',
    description: 'Retrieve the smart album rule for a specific album. Admin only.',
    history: new HistoryBuilder().added('v3.5'),
  })
  getOne(@Param() { albumId }: SmartAlbumIdParamDto): Promise<SmartAlbumRuleResponseDto | undefined> {
    return this.service.getRule(albumId);
  }

  @Put(':albumId')
  @Authenticated({ admin: true })
  @Endpoint({
    summary: 'Create or update a smart album rule',
    description:
      'Create or replace the smart album rule for an album. Matching assets are synchronized in the background. Admin only.',
    history: new HistoryBuilder().added('v3.5'),
  })
  upsert(
    @Param() { albumId }: SmartAlbumIdParamDto,
    @Body() dto: SmartAlbumRuleUpsertDto,
  ): Promise<SmartAlbumRuleResponseDto | undefined> {
    return this.service.upsertRule(albumId, dto);
  }

  @Delete(':albumId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Authenticated({ admin: true })
  @Endpoint({
    summary: 'Delete a smart album rule',
    description: 'Remove the smart album rule from an album. The album and its current assets are kept. Admin only.',
    history: new HistoryBuilder().added('v3.5'),
  })
  delete(@Param() { albumId }: SmartAlbumIdParamDto): Promise<void> {
    return this.service.deleteRule(albumId);
  }

  @Post(':albumId/sync')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Authenticated({ admin: true })
  @Endpoint({
    summary: 'Sync a smart album',
    description: 'Immediately re-sync the album contents from its rule. Admin only.',
    history: new HistoryBuilder().added('v3.5'),
  })
  sync(@Param() { albumId }: SmartAlbumIdParamDto): Promise<void> {
    return this.service.sync(albumId);
  }
}
