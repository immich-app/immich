import { Controller, Delete, Get, Header, Headers, Options, Param, Patch, Post, Put, Req, Res } from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { type Request, type Response } from 'express';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import { AssetMediaResponseDto } from 'src/dtos/asset-media-response.dto.js';
import { ResumeUploadDto, StartUploadDto } from 'src/dtos/asset-upload.dto.js';
import { type AuthDto } from 'src/dtos/auth.dto.js';
import { ApiTag, Permission } from 'src/enum.js';
import { Auth, Authenticated } from 'src/middleware/auth.guard.js';
import { AssetUploadService } from 'src/services/asset-upload.service.js';
import { UUIDParamDto } from 'src/validation.js';

@ApiTags(ApiTag.Upload)
@Controller('uploads')
export class AssetUploadController {
  constructor(private service: AssetUploadService) {}

  @Post()
  @Authenticated({ sharedLink: true, permission: Permission.AssetUpload })
  @Endpoint({
    summary: 'Start an upload',
    description: 'Starts a resumable upload of an asset. The request can carry the whole file or only its first part.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  @ApiConsumes('application/octet-stream')
  @ApiBody({ required: false, schema: { type: 'string', format: 'binary' } })
  @ApiOkResponse({ type: AssetMediaResponseDto })
  startUpload(
    @Auth() auth: AuthDto,
    @Req() req: Request,
    @Res() res: Response,
    @Headers() dto: StartUploadDto,
  ): Promise<void> {
    return this.service.startUpload(auth, req, res, dto);
  }

  @Patch(':id')
  @Authenticated({ sharedLink: true, permission: Permission.AssetUpload })
  @Endpoint({
    summary: 'Resume an upload',
    description: 'Appends data to a resumable upload at the offset in the Upload-Offset header.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  @ApiConsumes('application/partial-upload')
  @ApiBody({ required: false, schema: { type: 'string', format: 'binary' } })
  @ApiOkResponse({ type: AssetMediaResponseDto })
  @Header('Upload-Complete', '?0') // A 400 for missing or invalid append headers needs to includes this
  resumeUpload(
    @Auth() auth: AuthDto,
    @Req() req: Request,
    @Res() res: Response,
    @Param() { id }: UUIDParamDto,
    @Headers() dto: ResumeUploadDto,
  ) {
    return this.service.resumeUpload(auth, req, res, id, dto);
  }

  @Put(':id/sidecar')
  @Authenticated({ sharedLink: true, permission: Permission.AssetUpload })
  @Endpoint({
    summary: 'Upload a sidecar',
    description: 'Stores an XMP sidecar for an incomplete upload, to be attached to the asset when it completes.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  @ApiConsumes('application/xml')
  @ApiBody({ schema: { type: 'string', format: 'binary' } })
  uploadSidecar(@Auth() auth: AuthDto, @Req() req: Request, @Res() res: Response, @Param() { id }: UUIDParamDto) {
    return this.service.uploadSidecar(auth, req, res, id);
  }

  @Delete(':id')
  @Authenticated({ sharedLink: true, permission: Permission.AssetUpload })
  @Endpoint({
    summary: 'Cancel an upload',
    description: 'Cancels a resumable upload and removes the data received so far.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  cancelUpload(@Auth() auth: AuthDto, @Res() res: Response, @Param() { id }: UUIDParamDto) {
    return this.service.cancelUpload(auth, id, res);
  }

  @Get(':id')
  @Authenticated({ sharedLink: true, permission: Permission.AssetUpload })
  @Endpoint({
    summary: 'Get upload status',
    description: 'Returns the offset of a resumable upload in the Upload-Offset header.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  getUploadStatus(@Auth() auth: AuthDto, @Res() res: Response, @Param() { id }: UUIDParamDto) {
    return this.service.getUploadStatus(auth, res, id);
  }

  @Options()
  @Authenticated({ public: true })
  @Endpoint({
    summary: 'Get upload options',
    description: 'Returns the limits for resumable uploads in the Upload-Limit header.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  getUploadOptions(@Res() res: Response) {
    return this.service.getUploadOptions(res);
  }
}
