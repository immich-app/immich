import { defaults } from 'src/dtos/config.dto.js';
import { MapService } from 'src/services/map.service.js';
import { AlbumFactory } from 'test/factories/album.factory.js';
import { AssetFactory } from 'test/factories/asset.factory.js';
import { AuthFactory } from 'test/factories/auth.factory.js';
import { PartnerFactory } from 'test/factories/partner.factory.js';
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
    it('queries the open dataset reader while reverse geocoding is enabled', async () => {
      vi.spyOn(sut, 'getConfig').mockResolvedValue(defaults);
      const stamp = {
        buildDate: '2026-12-02',
        buildVersion: 2,
        patchVersion: 1,
        preset: 'cities',
        selection: { region: 'test', mode: 'admin', quality: 'exact', names: 'en', poi_tier: 'none', water: 'none' },
      };
      mocks.geocoder.reverse.mockResolvedValueOnce({
        answer: {
          licence: 'ODbL',
          address: { city: 'Fixture Crossing', country: 'USA', country_code: 'us' },
          display_name: 'Crossing, USA',
        },
        stamp,
      });
      mocks.map.getCountryName.mockResolvedValue('United States');
      mocks.geocoder.reverse.mockResolvedValueOnce({ answer: {}, stamp });
      mocks.geocoder.reverse.mockResolvedValueOnce(null);
      mocks.map.reverseGeocode.mockResolvedValue({ city: 'Fallback', state: null, country: null });
      await expect(sut.reverseGeocode({ lat: 39, lon: -108 })).resolves.toEqual([
        {
          city: 'Fixture Crossing',
          state: 'Fixture Crossing',
          country: 'United States',
          displayName: 'Crossing, USA',
          landmark: null,
        },
      ]);
      expect(mocks.map.getCountryName).toHaveBeenCalledWith('US');
      await expect(sut.reverseGeocode({ lat: 0, lon: 0 })).resolves.toEqual([]);
      await expect(sut.reverseGeocode({ lat: 1, lon: 0 })).resolves.toEqual([
        { city: 'Fallback', state: null, country: null },
      ]);
      expect(mocks.map.reverseGeocode).toHaveBeenCalledTimes(1);
    });

    it('should reverse geocode a location with GeoNames while reverse geocoding is off', async () => {
      const config = structuredClone(defaults);
      config.reverseGeocoding.enabled = false;
      vi.spyOn(sut, 'getConfig').mockResolvedValue(config);
      mocks.map.reverseGeocode.mockResolvedValue({ city: 'foo', state: 'bar', country: 'baz' });

      await expect(sut.reverseGeocode({ lat: 42, lon: 69 })).resolves.toEqual([
        { city: 'foo', state: 'bar', country: 'baz' },
      ]);

      expect(mocks.map.reverseGeocode).toHaveBeenCalledWith({ latitude: 42, longitude: 69 });
    });
  });
});
