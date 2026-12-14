import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import {
  GeocodeRequestCreateDto,
  GeocodeRequestResponseDto,
  GeocoderDownloadCancelDto,
  GeocoderLegacyCountResponseDto,
  GeocoderPresetsQueryDto,
  GeocoderPresetsResponseDto,
  GeocoderStatusResponseDto,
} from 'src/dtos/geocoder.dto.js';
import { ApiTag, Permission } from 'src/enum.js';
import { Authenticated } from 'src/middleware/auth.guard.js';
import { GeocoderPresetService } from 'src/services/geocoder-preset.service.js';
import { GeocoderService } from 'src/services/geocoder.service.js';

@ApiTags(ApiTag.SystemMetadata)
@Controller('admin/geocoder')
export class GeocoderAdminController {
  constructor(
    private service: GeocoderService,
    private presetService: GeocoderPresetService,
  ) {}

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

  @Get('legacy-count')
  @Authenticated({ permission: Permission.SystemMetadataRead, admin: true })
  @Endpoint({
    summary: 'Count assets with GPS and place names from GeoNames',
    history: new HistoryBuilder().added('v3.5.0').alpha('v3.5.0'),
  })
  getGeocoderLegacyCount(): Promise<GeocoderLegacyCountResponseDto> {
    return this.presetService.getLegacyCount();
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
    return this.presetService.getPresets(dto);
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
    summary: 'Request re-geocoding of assets with legacy place names',
    description:
      'Re-geocode GPS assets that still have GeoNames place names against the saved dataset selection, now or once that selection is installed.',
    history: new HistoryBuilder().added('v3.5.0').alpha('v3.5.0'),
  })
  createGeocodeRequest(@Body() dto: GeocodeRequestCreateDto): Promise<GeocodeRequestResponseDto> {
    return this.service.createGeocodeRequest(dto);
  }
}
