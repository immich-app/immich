import { ServiceUnavailableException } from '@nestjs/common';
import { defaults } from 'src/dtos/config.dto.js';
import { MapService } from 'src/services/map.service.js';
import { AlbumFactory } from 'test/factories/album.factory.js';
import { AssetFactory } from 'test/factories/asset.factory.js';
import { AuthFactory } from 'test/factories/auth.factory.js';
import { PartnerFactory } from 'test/factories/partner.factory.js';
import { geocoderStamp } from 'test/fixtures/geocoder.stub.js';
import { userStub } from 'test/fixtures/user.stub.js';
import { getForPartner } from 'test/mappers.js';
import { ServiceMocks, newTestService } from 'test/utils.js';

describe(MapService.name, () => {
  let sut: MapService;
  let mocks: ServiceMocks;

  beforeEach(() => {
    ({ sut, mocks } = newTestService(MapService));
  });

  describe('getMapMarkers', () => {
    it('should get geo information of assets', async () => {
      const auth = AuthFactory.create();
      const asset = AssetFactory.from()
        .exif({ latitude: 42, longitude: 69, city: 'city', state: 'state', country: 'country' })
        .build();
      const marker = {
        id: asset.id,
        lat: asset.exifInfo.latitude!,
        lon: asset.exifInfo.longitude!,
        city: asset.exifInfo.city,
        state: asset.exifInfo.state,
        country: asset.exifInfo.country,
        landmark: null,
      };
      mocks.partner.getAll.mockResolvedValue([]);
      mocks.map.getMapMarkers.mockResolvedValue([marker]);

      const markers = await sut.getMapMarkers(auth, {});

      expect(markers).toHaveLength(1);
      expect(markers[0]).toEqual({ ...marker, landmark: undefined });
      expect(markers[0]).not.toHaveProperty('landmark');
    });

    it('should name the landmark of a marker', async () => {
      const auth = AuthFactory.create();
      const asset = AssetFactory.from()
        .exif({ latitude: 48.8584, longitude: 2.2945, city: 'Paris', state: 'Île-de-France', country: 'France' })
        .build();
      const marker = {
        id: asset.id,
        lat: asset.exifInfo.latitude!,
        lon: asset.exifInfo.longitude!,
        city: asset.exifInfo.city,
        state: asset.exifInfo.state,
        country: asset.exifInfo.country,
        landmark: 'Eiffel Tower',
      };
      mocks.partner.getAll.mockResolvedValue([]);
      mocks.map.getMapMarkers.mockResolvedValue([marker]);

      await expect(sut.getMapMarkers(auth, {})).resolves.toEqual([marker]);
    });

    it('should include partner assets', async () => {
      const auth = AuthFactory.create();
      const partner = PartnerFactory.create({ sharedWithId: auth.user.id });

      const asset = AssetFactory.from()
        .exif({ latitude: 42, longitude: 69, city: 'city', state: 'state', country: 'country' })
        .build();
      const marker = {
        id: asset.id,
        lat: asset.exifInfo.latitude!,
        lon: asset.exifInfo.longitude!,
        city: asset.exifInfo.city,
        state: asset.exifInfo.state,
        country: asset.exifInfo.country,
        landmark: null,
      };
      mocks.partner.getAll.mockResolvedValue([getForPartner(partner)]);
      mocks.map.getMapMarkers.mockResolvedValue([marker]);

      const markers = await sut.getMapMarkers(auth, { withPartners: true });

      expect(mocks.map.getMapMarkers).toHaveBeenCalledWith(
        auth.user.id,
        [auth.user.id, partner.sharedById],
        expect.arrayContaining([]),
        { withPartners: true },
      );
      expect(markers).toHaveLength(1);
      expect(markers[0]).toEqual({ ...marker, landmark: undefined });
    });

    it('should include assets from shared albums', async () => {
      const auth = AuthFactory.create(userStub.user1);
      const asset = AssetFactory.from()
        .exif({ latitude: 42, longitude: 69, city: 'city', state: 'state', country: 'country' })
        .build();
      const marker = {
        id: asset.id,
        lat: asset.exifInfo.latitude!,
        lon: asset.exifInfo.longitude!,
        city: asset.exifInfo.city,
        state: asset.exifInfo.state,
        country: asset.exifInfo.country,
        landmark: null,
      };
      mocks.partner.getAll.mockResolvedValue([]);
      mocks.map.getMapMarkers.mockResolvedValue([marker]);
      const album1 = AlbumFactory.create();
      const album2 = AlbumFactory.from().albumUser({ userId: userStub.user1.id }).build();
      mocks.album.getAllIds.mockResolvedValue([album1.id, album2.id]);

      const markers = await sut.getMapMarkers(auth, { withSharedAlbums: true });

      expect(markers).toHaveLength(1);
      expect(markers[0]).toEqual({ ...marker, landmark: undefined });
      expect(mocks.album.getAllIds).toHaveBeenCalledWith(auth.user.id);
    });
  });

  describe('reverseGeocode', () => {
    beforeEach(() => {
      vi.spyOn(sut, 'getConfig').mockResolvedValue(defaults);
    });

    it('should return the location line, display name and landmark', async () => {
      mocks.geocoder.reverse.mockResolvedValue({
        answer: {
          licence: 'ODbL',
          address: { village: 'Fixture Crossing', state: 'Colorado', country: 'United States', country_code: 'us' },
          display_name: 'Fixture Crossing, Colorado, United States',
        },
        stamp: geocoderStamp,
      });

      await expect(sut.reverseGeocode({ lat: 39, lon: -108 })).resolves.toEqual([
        {
          city: 'Fixture Crossing',
          state: 'Colorado',
          country: 'United States',
          displayName: 'Fixture Crossing, Colorado, United States',
          landmark: null,
        },
      ]);
      expect(mocks.geocoder.reverse).toHaveBeenCalledWith(39, -108);
    });

    it('should return no place for an empty answer', async () => {
      mocks.geocoder.reverse.mockResolvedValue({ answer: {}, stamp: geocoderStamp });

      await expect(sut.reverseGeocode({ lat: 0, lon: 0 })).resolves.toEqual([]);
    });

    it('should return no place while reverse geocoding is off', async () => {
      const config = structuredClone(defaults);
      config.reverseGeocoding.enabled = false;
      vi.spyOn(sut, 'getConfig').mockResolvedValue(config);

      await expect(sut.reverseGeocode({ lat: 39, lon: -108 })).resolves.toEqual([]);
      expect(mocks.geocoder.reverse).not.toHaveBeenCalled();
    });

    it('should report the place dataset as unavailable while no dataset is open', async () => {
      mocks.geocoder.reverse.mockResolvedValue(null);

      await expect(sut.reverseGeocode({ lat: 39, lon: -108 })).rejects.toBeInstanceOf(ServiceUnavailableException);
    });
  });
});
