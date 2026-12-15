import { Controller, Delete, Get, Header, Headers, Options, Param, Patch, Post, Put, Req, Res } from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiResponse, ApiTags } from '@nestjs/swagger';
import { type Request, type Response } from 'express';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import { AssetMediaResponseDto } from 'src/dtos/asset-media-response.dto.js';
import { ResumeUploadDto, StartUploadDto } from 'src/dtos/asset-upload.dto.js';
import { type AuthDto } from 'src/dtos/auth.dto.js';
import { ApiTag, Permission } from 'src/enum.js';
import { Auth, Authenticated } from 'src/middleware/auth.guard.js';
import { AssetUploadService } from 'src/services/asset-upload.service.js';
import { UUIDParamDto } from 'src/validation.js';

const header = (description: string, schema?: object) => ({ description, schema: schema ?? { type: 'string' } });

const Location = { Location: header('Path of the upload resource, used to resume the upload') };
const UploadComplete = {
  'Upload-Complete': header('Structured boolean indicating whether the upload is complete', {
    type: 'string',
    enum: ['?0', '?1'],
  }),
};
const UploadOffset = { 'Upload-Offset': header('Number of bytes the server has stored', { type: 'integer' }) };
const UploadLength = { 'Upload-Length': header('Length of the whole file in bytes', { type: 'integer' }) };
const UploadLimit = {
  'Upload-Limit': header(
    'RFC 9651 structured dictionary of upload limits: max-size, min-size, max-append-size and min-append-size in bytes, and max-age as the remaining lifetime in seconds. Unset limits are omitted.',
  ),
};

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
  @ApiResponse({
    status: 104,
    description: 'Sent while the request body is received, when the request opts into resumption',
    headers: { ...Location, ...UploadLimit },
  })
  @ApiResponse({
    status: 200,
    description: 'The upload is complete, or the file is a duplicate',
    type: AssetMediaResponseDto,
    headers: { ...UploadComplete, ...UploadLimit },
  })
  @ApiResponse({
    status: 201,
    description: 'The upload was created and is incomplete',
    headers: { ...Location, ...UploadComplete, ...UploadLimit },
  })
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
  @ApiResponse({
    status: 200,
    description: 'The upload is complete, or was already complete',
    type: AssetMediaResponseDto,
    headers: UploadComplete,
  })
  @ApiResponse({ status: 204, description: 'The data was appended', headers: { ...UploadOffset, ...UploadComplete } })
  @ApiResponse({
    status: 409,
    description: 'Upload-Offset does not match the offset of the upload',
    headers: UploadOffset,
  })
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
  @ApiResponse({ status: 204, description: 'The sidecar was stored' })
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
  @ApiResponse({ status: 204, description: 'The upload was cancelled' })
  cancelUpload(@Auth() auth: AuthDto, @Res() res: Response, @Param() { id }: UUIDParamDto) {
    return this.service.cancelUpload(auth, id, res);
  }

  @Get(':id')
  @Authenticated({ sharedLink: true, permission: Permission.AssetUpload })
  @Endpoint({
    summary: 'Get upload status',
    description: 'Returns the offset of a resumable upload in the Upload-Offset header. HEAD returns the same headers.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  @ApiResponse({
    status: 204,
    description: 'The state of the upload',
    headers: { ...UploadOffset, ...UploadLength, ...UploadComplete, ...UploadLimit },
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
  @ApiResponse({
    status: 200,
    description: 'The upload limits',
    headers: { ...UploadLimit, 'Accept-Patch': header('Media type accepted when appending to an upload') },
  })
  getUploadOptions(@Res() res: Response) {
    return this.service.getUploadOptions(res);
  }
}
