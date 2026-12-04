import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { AuthDto } from 'src/dtos/auth.dto.js';
import {
  MapMarkerDto,
  MapMarkerResponseDto,
  MapReverseGeocodeDto,
  MapReverseGeocodeResponseDto,
  mapMarker,
} from 'src/dtos/map.dto.js';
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

  async reverseGeocode({
    lat: latitude,
    lon: longitude,
  }: MapReverseGeocodeDto): Promise<MapReverseGeocodeResponseDto[]> {
    const { reverseGeocoding } = await this.getConfig({ withCache: true });
    if (!reverseGeocoding.enabled) {
      return [];
    }

    const location = await resolveLocation(this.geocoderRepository, { latitude, longitude });
    if (!location) {
      throw new ServiceUnavailableException('Place dataset not available');
    }

    const { city, state, country, geocodeDisplayName: displayName, geocodeLandmark: landmark } = location;
    if (!(city || state || country || landmark || displayName)) {
      return [];
    }
    return [{ city, state, country, displayName, landmark }];
  }
}
