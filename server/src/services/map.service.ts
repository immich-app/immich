import { Injectable } from '@nestjs/common';
import { AuthDto } from 'src/dtos/auth.dto.js';
import { MapMarkerDto, MapMarkerResponseDto, MapReverseGeocodeDto, mapMarker } from 'src/dtos/map.dto.js';
import { BaseService } from 'src/services/base.service.js';
import { getMyPartnerIds } from 'src/utils/asset.util.js';
import { resolveLocation } from 'src/utils/geocode.js';

@Injectable()
export class MapService extends BaseService {
  async getMapMarkers(auth: AuthDto, options: MapMarkerDto): Promise<MapMarkerResponseDto[]> {
    const userIds = [auth.user.id];
    if (options.withPartners) {
      const partnerIds = await getMyPartnerIds({ userId: auth.user.id, repository: this.partnerRepository });
      userIds.push(...partnerIds);
    }

    const albumIds = options.withSharedAlbums ? await this.albumRepository.getAllIds(auth.user.id) : [];

    const markers = await this.mapRepository.getMapMarkers(auth.user.id, userIds, albumIds, options);
    return markers.map((marker) => mapMarker(marker));
  }

  async reverseGeocode(dto: MapReverseGeocodeDto) {
    const { lat: latitude, lon: longitude } = dto;
    const { reverseGeocoding } = await this.getConfig({ withCache: true });
    const location = await resolveLocation(
      this.geocoderRepository,
      this.mapRepository,
      reverseGeocoding.geocoder.enabled,
      { latitude, longitude },
    );
    const { city, state, country, geocodeDisplayName: displayName, geocodeLandmark: landmark } = location;
    if (location.geocodeDatasetBuild && !(city || state || country || landmark || displayName)) {
      return [];
    }
    return [{ city, state, country, ...(location.geocodeDatasetBuild && { displayName, landmark }) }];
  }
}
