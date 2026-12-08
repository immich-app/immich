import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import {
  GeocodeRequestCreateDto,
  GeocodeRequestResponseDto,
  GeocoderDownloadCancelDto,
  GeocoderPresetsQueryDto,
  GeocoderPresetsResponseDto,
  GeocoderStatusResponseDto,
} from 'src/dtos/geocoder.dto.js';
import { ApiTag, Permission } from 'src/enum.js';
import { Authenticated } from 'src/middleware/auth.guard.js';
import { GeocoderService } from 'src/services/geocoder.service.js';

@ApiTags(ApiTag.SystemMetadata)
@Controller('admin/geocoder')
export class GeocoderAdminController {
  constructor(private service: GeocoderService) {}

  @Get('status')
  @Authenticated({ permission: Permission.SystemMetadataRead, admin: true })
  @Endpoint({
    summary: 'Get geocoder status',
    description: 'Read the serving dataset and the last dataset update status.',
    history: new HistoryBuilder().added('v3.5.0').alpha('v3.5.0'),
  })
  getGeocoderStatus(): Promise<GeocoderStatusResponseDto> {
    return this.service.getStatus();
  }

  @Get('presets')
  @Authenticated({ permission: Permission.SystemMetadataRead, admin: true })
  @Endpoint({
    summary: 'Get geocoder presets',
    description:
      'List the dataset presets with their sizes for the given Customise overrides, from the mirror or the bundled dataset.',
    history: new HistoryBuilder().added('v3.5.0').alpha('v3.5.0'),
  })
  getGeocoderPresets(@Query() dto: GeocoderPresetsQueryDto): Promise<GeocoderPresetsResponseDto> {
    return this.service.getPresets(dto);
  }

  @Post('download/cancel')
  @Authenticated({ permission: Permission.JobCreate, admin: true })
  @HttpCode(HttpStatus.NO_CONTENT)
  @Endpoint({
    summary: 'Cancel the active geocoder download',
    history: new HistoryBuilder().added('v3.5.0').alpha('v3.5.0'),
  })
  cancelGeocoderDownload(@Body() dto: GeocoderDownloadCancelDto): Promise<void> {
    return this.service.cancelDownload(dto);
  }

  @Post('geocode-requests')
  @Authenticated({ permission: Permission.JobCreate, admin: true })
  @Endpoint({
    summary: 'Request re-geocoding of all photos',
    description:
      'Re-geocode every photo with GPS against the saved dataset selection, now or once that selection is installed.',
    history: new HistoryBuilder().added('v3.5.0').alpha('v3.5.0'),
  })
  createGeocodeRequest(@Body() dto: GeocodeRequestCreateDto): Promise<GeocodeRequestResponseDto> {
    return this.service.createGeocodeRequest(dto);
  }
}
