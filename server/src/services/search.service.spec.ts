import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { beforeEach, vitest } from 'vitest';
import { mapAsset } from 'src/dtos/asset-response.dto.js';
import { defaults } from 'src/dtos/config.dto.js';
import { SearchSuggestionType } from 'src/dtos/search.dto.js';
import { AssetOrder, AssetVisibility, GeoSummaryGroup, SearchOrderField } from 'src/enum.js';
import { SearchService } from 'src/services/search.service.js';
import { AssetFactory } from 'test/factories/asset.factory.js';
import { AuthFactory } from 'test/factories/auth.factory.js';
import { PartnerFactory } from 'test/factories/partner.factory.js';
import { UserFactory } from 'test/factories/user.factory.js';
import { authStub } from 'test/fixtures/auth.stub.js';
import { getForAsset, getForPartner } from 'test/mappers.js';
import { newUuid } from 'test/small.factory.js';
import { ServiceMocks, newTestService } from 'test/utils.js';

vitest.useFakeTimers();

const setGeocoderEnabled = (sut: SearchService, enabled: boolean) => {
  const config = structuredClone(defaults);
  config.reverseGeocoding.geocoder.enabled = enabled;
  vi.spyOn(sut, 'getConfig').mockResolvedValue(config);
};

describe(SearchService.name, () => {
  let sut: SearchService;
  let mocks: ServiceMocks;

  beforeEach(() => {
    ({ sut, mocks } = newTestService(SearchService));
    mocks.partner.getAll.mockResolvedValue([]);
  });

  it('should work', () => {
    expect(sut).toBeDefined();
  });

  describe('searchPerson', () => {
    it('should pass options to search', async () => {
      const auth = AuthFactory.create();
      const name = 'foo';

      mocks.person.getByName.mockResolvedValue([]);

      await sut.searchPerson(auth, { name, withHidden: false });

      expect(mocks.person.getByName).toHaveBeenCalledWith(auth.user.id, name, { withHidden: false });

      await sut.searchPerson(auth, { name, withHidden: true });

      expect(mocks.person.getByName).toHaveBeenCalledWith(auth.user.id, name, { withHidden: true });
    });
  });

  describe('searchPlaces', () => {
    const name = 'place';
    const options = { lang: 'en-GB', lat: 0, lon: -108, zoom: 0 };

    it.each([false, true])('uses GeoNames when geocoder enabled is %s and search is unavailable', async (enabled) => {
      const config = structuredClone(defaults);
      config.reverseGeocoding.geocoder.enabled = enabled;
      vi.spyOn(sut, 'getConfig').mockResolvedValue(config);
      if (enabled) {
        mocks.geocoder.searchPlaces.mockResolvedValue(null);
      }
      mocks.search.searchPlaces.mockResolvedValue([
        {
          id: 42,
          name: 'my place',
          latitude: 420,
          longitude: 69,
          admin1Code: null,
          admin1Name: null,
          admin2Code: null,
          admin2Name: null,
          alternateNames: null,
          countryCode: 'US',
          modificationDate: new Date(),
        },
      ]);

      await expect(sut.searchPlaces({ name, ...options })).resolves.toEqual([
        { name: 'my place', latitude: 420, longitude: 69 },
      ]);
      expect(mocks.search.searchPlaces).toHaveBeenCalledWith(name);
      if (!enabled) {
        expect(mocks.geocoder.searchPlaces).not.toHaveBeenCalled();
      }
    });

    it('returns the eight place fields from the geocoder', async () => {
      const config = structuredClone(defaults);
      config.reverseGeocoding.geocoder.enabled = true;
      vi.spyOn(sut, 'getConfig').mockResolvedValue(config);
      const place = {
        name: 'Fixture Crossing',
        latitude: 39,
        longitude: -108,
        admin1name: 'Colorado',
        admin2name: 'Mesa County',
        country: 'United States',
        country_code: 'US',
        type: 'town',
      };
      mocks.geocoder.searchPlaces.mockResolvedValue([{ ...place, osm_id: 1, importance: 0.5 } as typeof place]);
      const { country_code: countryCode, ...fields } = place;
      await expect(sut.searchPlaces({ name, ...options })).resolves.toEqual([{ ...fields, countryCode }]);
      expect(mocks.geocoder.searchPlaces).toHaveBeenCalledWith(name, options);
      expect(mocks.search.searchPlaces).not.toHaveBeenCalled();
    });

    it('omits empty place fields and an unknown country code from the geocoder', async () => {
      const config = structuredClone(defaults);
      config.reverseGeocoding.geocoder.enabled = true;
      vi.spyOn(sut, 'getConfig').mockResolvedValue(config);
      mocks.geocoder.searchPlaces.mockResolvedValue([
        {
          name: 'Island',
          latitude: 0,
          longitude: 0,
          admin1name: '',
          admin2name: '',
          country: '',
          country_code: '\0\0',
          type: '',
        },
      ]);
      await expect(sut.searchPlaces({ name })).resolves.toEqual([{ name: 'Island', latitude: 0, longitude: 0 }]);
    });

    it('preserves an empty result from the serving generation', async () => {
      const config = structuredClone(defaults);
      config.reverseGeocoding.geocoder.enabled = true;
      vi.spyOn(sut, 'getConfig').mockResolvedValue(config);
      mocks.geocoder.searchPlaces.mockResolvedValue([]);

      await expect(sut.searchPlaces({ name })).resolves.toEqual([]);
      expect(mocks.search.searchPlaces).not.toHaveBeenCalled();
    });
  });

  describe('getExploreData', () => {
    it('should get recent assets and assets by city and tag', async () => {
      const auth = AuthFactory.create();
      const asset = AssetFactory.from()
        .exif({ latitude: 42, longitude: 69, city: 'city', state: 'state', country: 'country' })
        .build();
      mocks.asset.getAssetIdByCity.mockResolvedValue({
        fieldName: 'exifInfo.city',
        items: [{ value: 'city', data: asset.id }],
      });
      mocks.asset.getRecentlyCreatedAssetIds.mockResolvedValue({
        fieldName: 'createdAt',
        items: [{ value: asset.createdAt, data: asset.id }],
      });
      mocks.asset.getByIdsWithAllRelationsButStacks.mockResolvedValue([asset as never]);
      const expectedResponse = [
        { fieldName: 'exifInfo.city', items: [{ value: 'city', data: mapAsset(getForAsset(asset)) }] },
        {
          fieldName: 'createdAt',
          items: [{ value: asset.createdAt.toISOString(), data: mapAsset(getForAsset(asset)) }],
        },
      ];

      const result = await sut.getExploreData(auth);

      expect(result).toEqual(expectedResponse);
    });
  });

  describe('getGeoSummary', () => {
    const country = { country: 'United States', assetCount: 2, coverAssetId: newUuid() };
    const city = {
      country: 'United States',
      state: 'Illinois',
      city: 'Springfield',
      assetCount: 2,
      coverAssetId: newUuid(),
    };

    beforeEach(() => setGeocoderEnabled(sut, true));

    it('summarizes the assets of the user and of partners shown in the timeline', async () => {
      const auth = AuthFactory.create();
      const inTimeline = UserFactory.create();
      const notInTimeline = UserFactory.create();
      mocks.partner.getAll.mockResolvedValue([
        getForPartner(PartnerFactory.from({ inTimeline: true }).sharedBy(inTimeline).sharedWith(auth.user).build()),
        getForPartner(PartnerFactory.from({ inTimeline: false }).sharedBy(notInTimeline).sharedWith(auth.user).build()),
      ]);
      mocks.search.getCitySummary.mockResolvedValue([{ ...city, geocoded: false }]);

      await sut.getGeoSummary(auth, { groups: [GeoSummaryGroup.Cities] });

      expect(mocks.search.getCitySummary).toHaveBeenCalledWith([auth.user.id, inTimeline.id], { limit: undefined });
    });

    it('queries only the requested groups, each with the limit', async () => {
      const auth = AuthFactory.create();
      mocks.partner.getAll.mockResolvedValue([]);
      mocks.search.getCountrySummary.mockResolvedValue([{ ...country, geocoded: true }]);
      mocks.search.getLandmarkSummary.mockResolvedValue([]);

      await expect(
        sut.getGeoSummary(auth, { groups: [GeoSummaryGroup.Countries, GeoSummaryGroup.Landmarks], limit: 12 }),
      ).resolves.toEqual({ geocoded: true, countries: [country], cities: [], landmarks: [] });

      expect(mocks.search.getCountrySummary).toHaveBeenCalledWith([auth.user.id], { limit: 12 });
      expect(mocks.search.getLandmarkSummary).toHaveBeenCalledWith([auth.user.id], { limit: 12 });
      expect(mocks.search.getCitySummary).not.toHaveBeenCalled();
    });

    it('skips the countries and landmarks while the geocoder is off', async () => {
      const auth = AuthFactory.create();
      setGeocoderEnabled(sut, false);
      mocks.partner.getAll.mockResolvedValue([]);
      mocks.search.getCitySummary.mockResolvedValue([{ ...city, geocoded: false }]);

      await expect(
        sut.getGeoSummary(auth, {
          groups: [GeoSummaryGroup.Countries, GeoSummaryGroup.Cities, GeoSummaryGroup.Landmarks],
        }),
      ).resolves.toEqual({ geocoded: false, countries: [], cities: [city], landmarks: [] });

      expect(mocks.search.getCountrySummary).not.toHaveBeenCalled();
      expect(mocks.search.getLandmarkSummary).not.toHaveBeenCalled();
    });

    it('reports no geocoder answers when no group has one', async () => {
      const auth = AuthFactory.create();
      mocks.partner.getAll.mockResolvedValue([]);
      mocks.search.getCitySummary.mockResolvedValue([{ ...city, geocoded: false }]);

      await expect(sut.getGeoSummary(auth, { groups: [GeoSummaryGroup.Cities] })).resolves.toEqual({
        geocoded: false,
        countries: [],
        cities: [city],
        landmarks: [],
      });
    });
  });

  describe('getLandmarks', () => {
    const landmark = {
      countryCode: 'FR',
      state: 'Île-de-France',
      city: 'Paris',
      landmark: 'Eiffel Tower',
      assetCount: 3,
      coverAssetId: newUuid(),
    };

    beforeEach(() => setGeocoderEnabled(sut, true));

    it('reads the first page of the landmarks matching the query', async () => {
      const auth = AuthFactory.create();
      mocks.search.getLandmarkPage.mockResolvedValue({ items: [landmark], total: 1, hasNextPage: false });

      await expect(sut.getLandmarks(auth, { query: 'paris', size: 2 })).resolves.toEqual({
        items: [landmark],
        total: 1,
        nextCursor: null,
      });

      expect(mocks.search.getLandmarkPage).toHaveBeenCalledWith(
        [auth.user.id],
        { take: 2, skip: 0 },
        { query: 'paris' },
      );
    });

    it('continues from the cursor of the previous page', async () => {
      const auth = AuthFactory.create();
      mocks.search.getLandmarkPage.mockResolvedValue({ items: [landmark], total: 5, hasNextPage: true });

      const first = await sut.getLandmarks(auth, { size: 2 });
      await sut.getLandmarks(auth, { size: 2, cursor: first.nextCursor! });

      expect(first.nextCursor).toEqual(expect.any(String));
      expect(mocks.search.getLandmarkPage).toHaveBeenLastCalledWith(
        [auth.user.id],
        { take: 2, skip: 2 },
        { query: undefined },
      );
    });

    it('rejects an invalid cursor', async () => {
      await expect(sut.getLandmarks(AuthFactory.create(), { size: 2, cursor: 'invalid' })).rejects.toBeInstanceOf(
        BadRequestException,
      );

      expect(mocks.search.getLandmarkPage).not.toHaveBeenCalled();
    });

    it('returns an empty page while the geocoder is off', async () => {
      setGeocoderEnabled(sut, false);

      await expect(sut.getLandmarks(AuthFactory.create(), { size: 2 })).resolves.toEqual({
        items: [],
        total: 0,
        nextCursor: null,
      });

      expect(mocks.search.getLandmarkPage).not.toHaveBeenCalled();
    });
  });

  describe('getSearchSuggestions', () => {
    it('should return search suggestions for country', async () => {
      mocks.search.getCountries.mockResolvedValue(['USA']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: false, type: SearchSuggestionType.COUNTRY }),
      ).resolves.toEqual(['USA']);
      expect(mocks.search.getCountries).toHaveBeenCalledWith([authStub.user1.user.id]);
    });

    it('should return search suggestions for country (including null)', async () => {
      mocks.search.getCountries.mockResolvedValue(['USA']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: true, type: SearchSuggestionType.COUNTRY }),
      ).resolves.toEqual(['USA', null]);
      expect(mocks.search.getCountries).toHaveBeenCalledWith([authStub.user1.user.id]);
    });

    it('should return search suggestions for state', async () => {
      mocks.search.getStates.mockResolvedValue(['California']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: false, type: SearchSuggestionType.STATE }),
      ).resolves.toEqual(['California']);
      expect(mocks.search.getStates).toHaveBeenCalledWith([authStub.user1.user.id], expect.anything());
    });

    it('should return search suggestions for state (including null)', async () => {
      mocks.search.getStates.mockResolvedValue(['California']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: true, type: SearchSuggestionType.STATE }),
      ).resolves.toEqual(['California', null]);
      expect(mocks.search.getStates).toHaveBeenCalledWith([authStub.user1.user.id], expect.anything());
    });

    it('should return search suggestions for city', async () => {
      mocks.search.getCities.mockResolvedValue(['Denver']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: false, type: SearchSuggestionType.CITY }),
      ).resolves.toEqual(['Denver']);
      expect(mocks.search.getCities).toHaveBeenCalledWith([authStub.user1.user.id], expect.anything());
    });

    it('should return search suggestions for city (including null)', async () => {
      mocks.search.getCities.mockResolvedValue(['Denver']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: true, type: SearchSuggestionType.CITY }),
      ).resolves.toEqual(['Denver', null]);
      expect(mocks.search.getCities).toHaveBeenCalledWith([authStub.user1.user.id], expect.anything());
    });

    it('should return search suggestions for camera make', async () => {
      mocks.search.getCameraMakes.mockResolvedValue(['Nikon']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: false, type: SearchSuggestionType.CAMERA_MAKE }),
      ).resolves.toEqual(['Nikon']);
      expect(mocks.search.getCameraMakes).toHaveBeenCalledWith([authStub.user1.user.id], expect.anything());
    });

    it('should return search suggestions for camera make (including null)', async () => {
      mocks.search.getCameraMakes.mockResolvedValue(['Nikon']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: true, type: SearchSuggestionType.CAMERA_MAKE }),
      ).resolves.toEqual(['Nikon', null]);
      expect(mocks.search.getCameraMakes).toHaveBeenCalledWith([authStub.user1.user.id], expect.anything());
    });

    it('should return search suggestions for camera model', async () => {
      mocks.search.getCameraModels.mockResolvedValue(['Fujifilm X100VI']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: false, type: SearchSuggestionType.CAMERA_MODEL }),
      ).resolves.toEqual(['Fujifilm X100VI']);
      expect(mocks.search.getCameraModels).toHaveBeenCalledWith([authStub.user1.user.id], expect.anything());
    });

    it('should return search suggestions for camera model (including null)', async () => {
      mocks.search.getCameraModels.mockResolvedValue(['Fujifilm X100VI']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: true, type: SearchSuggestionType.CAMERA_MODEL }),
      ).resolves.toEqual(['Fujifilm X100VI', null]);
      expect(mocks.search.getCameraModels).toHaveBeenCalledWith([authStub.user1.user.id], expect.anything());
    });

    it('should return search suggestions for camera lens model', async () => {
      mocks.search.getCameraLensModels.mockResolvedValue(['10-24mm']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: false, type: SearchSuggestionType.CAMERA_LENS_MODEL }),
      ).resolves.toEqual(['10-24mm']);
      expect(mocks.search.getCameraLensModels).toHaveBeenCalledWith([authStub.user1.user.id], expect.anything());
    });

    it('should return search suggestions for camera lens model (including null)', async () => {
      mocks.search.getCameraLensModels.mockResolvedValue(['10-24mm']);
      mocks.partner.getAll.mockResolvedValue([]);

      await expect(
        sut.getSearchSuggestions(authStub.user1, { includeNull: true, type: SearchSuggestionType.CAMERA_LENS_MODEL }),
      ).resolves.toEqual(['10-24mm', null]);
      expect(mocks.search.getCameraLensModels).toHaveBeenCalledWith([authStub.user1.user.id], expect.anything());
    });
  });

  describe('new shape routing', () => {
    it('should route a filter request to the V3 search and a flat request to the legacy search', async () => {
      const auth = AuthFactory.create();

      mocks.search.searchMetadataV3.mockResolvedValue({ hasNextPage: false, items: [] });
      await sut.searchMetadata(auth, { size: 250, filter: {} });
      expect(mocks.search.searchMetadataV3).toHaveBeenCalled();
      expect(mocks.search.searchMetadata).not.toHaveBeenCalled();

      mocks.search.searchMetadata.mockResolvedValue({ hasNextPage: false, items: [] });
      await sut.searchMetadata(auth, { size: 250, city: 'Oslo' });
      expect(mocks.search.searchMetadata).toHaveBeenCalled();
    });

    it('should route statistics, random, and smart filter requests to their V3 search', async () => {
      const auth = AuthFactory.create();

      mocks.search.searchStatisticsV3.mockResolvedValue({ total: 0 });
      await expect(sut.searchStatistics(auth, { filter: {} })).resolves.toEqual({ total: 0 });

      mocks.search.searchRandomV3.mockResolvedValue([]);
      await expect(sut.searchRandom(auth, { size: 250, filter: {} })).resolves.toEqual([]);

      mocks.search.searchSmartV3.mockResolvedValue({ hasNextPage: false, items: [] });
      mocks.machineLearning.encodeText.mockResolvedValue('[1, 2, 3]');
      await sut.searchSmart(auth, { size: 100, filter: {}, query: 'test' });
      expect(mocks.search.searchSmartV3).toHaveBeenCalledWith(
        { take: 100, cursor: undefined },
        expect.objectContaining({ embedding: '[1, 2, 3]' }),
        expect.objectContaining({ lockedOwnerId: expect.any(String) }),
      );
    });

    it('should paginate metadata search with a cursor at the last row', async () => {
      const auth = AuthFactory.create();
      const asset = AssetFactory.create();

      mocks.search.searchMetadataV3.mockResolvedValue({
        hasNextPage: true,
        items: [{ ...getForAsset(asset), fileSizeInByte: null, rating: null }] as never,
      });
      const firstPage = await sut.searchMetadata(auth, { size: 1, filter: {} });
      expect(firstPage.assets.nextPage).toBeNull();
      expect(firstPage.assets.nextCursor).toEqual(expect.any(String));

      mocks.search.searchMetadataV3.mockResolvedValue({ hasNextPage: false, items: [] });
      const secondPage = await sut.searchMetadata(auth, { size: 1, cursor: firstPage.assets.nextCursor! });
      expect(mocks.search.searchMetadataV3).toHaveBeenLastCalledWith(
        {
          take: 1,
          cursor: {
            field: SearchOrderField.FileCreatedAt,
            direction: AssetOrder.Desc,
            value: asset.fileCreatedAt,
            id: asset.id,
          },
        },
        expect.anything(),
        expect.anything(),
      );
      expect(secondPage.assets.nextCursor).toBeNull();
    });

    it('should reject a metadata cursor for a different order field', async () => {
      mocks.search.searchMetadataV3.mockResolvedValue({
        hasNextPage: true,
        items: [{ ...getForAsset(AssetFactory.create()), fileSizeInByte: null, rating: null }] as never,
      });
      const { assets } = await sut.searchMetadata(AuthFactory.create(), { size: 1, filter: {} });

      await expect(
        sut.searchMetadata(AuthFactory.create(), {
          size: 1,
          cursor: assets.nextCursor!,
          orderBy: { field: SearchOrderField.Rating, direction: AssetOrder.Desc },
        }),
      ).rejects.toThrowError(new BadRequestException('Cursor is for ordering by fileCreatedAt desc, not rating desc'));
    });

    it("should paginate smart search from the last asset's distance", async () => {
      const auth = AuthFactory.create();
      const asset = AssetFactory.create();
      mocks.machineLearning.encodeText.mockResolvedValue('[1, 2, 3]');

      mocks.search.searchSmartV3.mockResolvedValue({
        hasNextPage: true,
        items: [{ ...getForAsset(asset), distance: 0.25 }] as never,
      });
      const firstPage = await sut.searchSmart(auth, { size: 1, filter: {}, query: 'test' });
      expect(firstPage.assets.nextPage).toBeNull();
      expect(firstPage.assets.nextCursor).toEqual(expect.any(String));

      mocks.search.searchSmartV3.mockResolvedValue({ hasNextPage: false, items: [] });
      const secondPage = await sut.searchSmart(auth, { size: 1, query: 'test', cursor: firstPage.assets.nextCursor! });
      expect(mocks.search.searchSmartV3).toHaveBeenLastCalledWith(
        { take: 1, cursor: { distance: 0.25 } },
        expect.anything(),
        expect.anything(),
      );
      expect(secondPage.assets.nextCursor).toBeNull();
    });

    it('should reject an invalid cursor', async () => {
      await expect(sut.searchMetadata(AuthFactory.create(), { size: 250, cursor: '???' })).rejects.toThrowError(
        new BadRequestException('Invalid cursor'),
      );
    });

    it('should reject an unelevated session whose filter could match locked assets', async () => {
      const filter = { visibility: { in: [AssetVisibility.Locked, AssetVisibility.Timeline] } };
      await expect(sut.searchMetadata(AuthFactory.create(), { size: 250, filter })).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('should reject a shared link whose filter is not confined to albums everywhere', async () => {
      const auth = AuthFactory.from().sharedLink().build();
      const albumId = newUuid();

      await expect(sut.searchMetadata(auth, { size: 250, filter: {} })).rejects.toThrowError(
        new BadRequestException('Shared link access is only allowed in combination with an albumIds filter'),
      );

      await expect(
        sut.searchMetadata(auth, {
          size: 250,
          filter: { or: [{ albumIds: { any: [albumId] } }, { city: { eq: 'Oslo' } }] },
        }),
      ).rejects.toThrowError(
        new BadRequestException('Shared link access is only allowed in combination with an albumIds filter'),
      );
    });

    it('should allow a shared link when every branch is confined to a covered album', async () => {
      const auth = AuthFactory.from().sharedLink().build();
      const albumId = newUuid();

      mocks.access.album.checkSharedLinkAccess.mockResolvedValue(new Set([albumId]));
      mocks.search.searchMetadataV3.mockResolvedValue({ hasNextPage: false, items: [] });

      await expect(
        sut.searchMetadata(auth, { size: 250, filter: { or: [{ albumIds: { any: [albumId] } }] } }),
      ).resolves.toBeDefined();
      expect(mocks.search.searchMetadataV3).toHaveBeenCalled();
    });
  });

  describe('searchSmart', () => {
    beforeEach(() => {
      mocks.search.searchSmart.mockResolvedValue({ hasNextPage: false, items: [] });
      mocks.machineLearning.encodeText.mockResolvedValue('[1, 2, 3]');
    });

    it('should raise a BadRequestException if machine learning is disabled', async () => {
      mocks.systemMetadata.get.mockResolvedValue({
        machineLearning: { enabled: false },
      });

      await expect(sut.searchSmart(authStub.user1, { size: 100, query: 'test' })).rejects.toThrowError(
        new BadRequestException('Smart search is not enabled'),
      );
    });

    it('should raise a BadRequestException if smart search is disabled', async () => {
      mocks.systemMetadata.get.mockResolvedValue({
        machineLearning: { clip: { enabled: false } },
      });

      await expect(sut.searchSmart(authStub.user1, { size: 100, query: 'test' })).rejects.toThrowError(
        new BadRequestException('Smart search is not enabled'),
      );
    });

    it('should work', async () => {
      await sut.searchSmart(authStub.user1, { size: 100, query: 'test' });

      expect(mocks.machineLearning.encodeText).toHaveBeenCalledWith(
        'test',
        expect.objectContaining({ modelName: expect.any(String) }),
      );
      expect(mocks.search.searchSmart).toHaveBeenCalledWith(
        { page: 1, size: 100 },
        {
          query: 'test',
          size: 100,
          embedding: '[1, 2, 3]',
          userIds: [authStub.user1.user.id],
          viewingUserId: authStub.user1.user.id,
          visibility: 'not-locked',
        },
      );
    });

    it('should consider page and size parameters', async () => {
      await sut.searchSmart(authStub.user1, { query: 'test', page: 2, size: 50 });

      expect(mocks.machineLearning.encodeText).toHaveBeenCalledWith(
        'test',
        expect.objectContaining({ modelName: expect.any(String) }),
      );
      expect(mocks.search.searchSmart).toHaveBeenCalledWith(
        { page: 2, size: 50 },
        expect.objectContaining({ query: 'test', embedding: '[1, 2, 3]', userIds: [authStub.user1.user.id] }),
      );
    });

    it('should use clip model specified in config', async () => {
      mocks.systemMetadata.get.mockResolvedValue({
        machineLearning: { clip: { modelName: 'ViT-B-16-SigLIP__webli' } },
      });

      await sut.searchSmart(authStub.user1, { size: 100, query: 'test' });

      expect(mocks.machineLearning.encodeText).toHaveBeenCalledWith(
        'test',
        expect.objectContaining({ modelName: 'ViT-B-16-SigLIP__webli' }),
      );
    });

    it('should use language specified in request', async () => {
      await sut.searchSmart(authStub.user1, { size: 100, query: 'test', language: 'de' });

      expect(mocks.machineLearning.encodeText).toHaveBeenCalledWith(
        'test',
        expect.objectContaining({ language: 'de' }),
      );
    });
  });
});
