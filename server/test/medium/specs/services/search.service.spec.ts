import { Kysely } from 'kysely';
import { defaults } from 'src/dtos/config.dto.js';
import { SearchSuggestionType } from 'src/dtos/search.dto.js';
import { AlbumUserRole, AssetOrder, AssetType, AssetVisibility, GeoSummaryGroup, SearchOrderField } from 'src/enum.js';
import { AccessRepository } from 'src/repositories/access.repository.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { DatabaseRepository } from 'src/repositories/database.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { PartnerRepository } from 'src/repositories/partner.repository.js';
import { PersonRepository } from 'src/repositories/person.repository.js';
import { SearchRepository } from 'src/repositories/search.repository.js';
import { DB } from 'src/schema/index.js';
import { SearchService } from 'src/services/search.service.js';
import { SmartCursor, encodeOffsetCursor } from 'src/utils/search-cursor.js';
import { newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

const unitVector = (index: number) => JSON.stringify(Array.from({ length: 512 }, (_, i) => (i === index ? 1 : 0)));

// unit vectors at increasing angles from unitVector(0), so every asset has a distinct distance to it
const angledVector = (step: number) =>
  JSON.stringify(
    Array.from({ length: 512 }, (_, i) => (i === 0 ? Math.cos(step * 0.3) : i === 1 ? Math.sin(step * 0.3) : 0)),
  );

const landmarkNames = (items: Array<{ landmark: string; city: string | null; state: string | null }>) =>
  items.map(({ landmark, city, state }) => `${landmark}, ${city}, ${state}`);

// eslint-disable-next-line unicorn/no-unnecessary-parameters
const setup = (db?: Kysely<DB>) => {
  return newMediumService(SearchService, {
    database: db || defaultDatabase,
    real: [
      AccessRepository,
      AssetRepository,
      DatabaseRepository,
      SearchRepository,
      PartnerRepository,
      PersonRepository,
    ],
    mock: [LoggingRepository],
  });
};

const collectIds = async <C>(page: (cursor?: C) => Promise<{ ids: string[]; next?: C }>) => {
  const ids: string[] = [];
  let cursor: C | undefined;
  do {
    const { ids: pageIds, next } = await page(cursor);
    ids.push(...pageIds);
    cursor = next;
  } while (cursor);
  return ids;
};

const collectPages = (
  search: (cursor?: string) => Promise<{ assets: { items: { id: string }[]; nextCursor: string | null } }>,
) =>
  collectIds(async (cursor?: string) => {
    const { assets } = await search(cursor);
    return { ids: assets.items.map(({ id }) => id), next: assets.nextCursor ?? undefined };
  });

const collectSmartPages = (
  search: (cursor?: SmartCursor) => Promise<{ items: (SmartCursor & { id: string })[]; hasNextPage: boolean }>,
) =>
  collectIds(async (cursor?: SmartCursor) => {
    const { items, hasNextPage } = await search(cursor);
    return { ids: items.map(({ id }) => id), next: hasNextPage ? items.at(-1) : undefined };
  });

const seedSmartSearch = async ({ ctx }: ReturnType<typeof setup>, steps: number[]) => {
  const { user } = await ctx.newUser();
  const searchRepository = ctx.get(SearchRepository);
  const assetIds: string[] = [];
  for (const step of steps) {
    const { asset } = await ctx.newAsset({ ownerId: user.id });
    await searchRepository.upsert(asset.id, angledVector(step));
    assetIds.push(asset.id);
  }

  const options = { filter: {}, embedding: unitVector(0) };
  const scope = { userIds: [user.id], lockedOwnerId: user.id };
  return { searchRepository, assetIds, options, scope };
};

const geocoderSetup = () => {
  const context = setup();
  const config = structuredClone(defaults);
  config.reverseGeocoding.geocoder.enabled = true;
  vi.spyOn(context.sut, 'getConfig').mockResolvedValue(config);
  return context;
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe(SearchService.name, () => {
  it('should work', () => {
    const { sut } = setup();
    expect(sut).toBeDefined();
  });

  it('should return assets', async () => {
    const { sut, ctx } = setup();
    const { user } = await ctx.newUser();

    const assets = [];
    const sizes = [12_334, 599, 123_456];

    for (let i = 0; i < sizes.length; i++) {
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      await ctx.newExif({ assetId: asset.id, fileSizeInByte: sizes[i] });
      assets.push(asset);
    }

    const auth = factory.auth({ user: { id: user.id } });

    await expect(sut.searchLargeAssets(auth, { size: 250 })).resolves.toEqual([
      expect.objectContaining({ id: assets[2].id }),
      expect.objectContaining({ id: assets[0].id }),
      expect.objectContaining({ id: assets[1].id }),
    ]);
  });

  it('should match a path in another script regardless of case', async () => {
    const { sut, ctx } = setup();
    const { user } = await ctx.newUser();
    const { asset } = await ctx.newAsset({ ownerId: user.id, originalPath: '/photos/Москва/IMG.jpg' });
    const auth = factory.auth({ user: { id: user.id } });

    const response = await sut.searchMetadata(auth, { size: 250, originalPath: 'москва' });

    expect(response.assets.items).toEqual([expect.objectContaining({ id: asset.id })]);
  });

  it('should not return hidden assets', async () => {
    const { sut, ctx } = setup();
    const { user } = await ctx.newUser();

    const { asset: visibleAsset } = await ctx.newAsset({ ownerId: user.id });
    await ctx.newExif({ assetId: visibleAsset.id, fileSizeInByte: 1000 });
    const { asset: hiddenAsset } = await ctx.newAsset({ ownerId: user.id, visibility: AssetVisibility.Hidden });
    await ctx.newExif({ assetId: hiddenAsset.id, fileSizeInByte: 2000 });

    const auth = factory.auth({ user: { id: user.id } });

    await expect(sut.searchLargeAssets(auth, { size: 250 })).resolves.toEqual([
      expect.objectContaining({ id: visibleAsset.id }),
    ]);
  });

  describe('searchStatistics', () => {
    it('should return statistics when filtering by personIds', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      const { person } = await ctx.newPerson({ ownerId: user.id });
      await ctx.newAssetFace({ assetId: asset.id, personGroupId: person.personGroupId });

      const auth = factory.auth({ user: { id: user.id } });

      const result = await sut.searchStatistics(auth, { personIds: [person.personGroupId] });

      expect(result).toEqual({ total: 1 });
    });

    it('should return zero when no assets match the personIds filter', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { person } = await ctx.newPerson({ ownerId: user.id });

      const auth = factory.auth({ user: { id: user.id } });

      const result = await sut.searchStatistics(auth, { personIds: [person.personGroupId] });

      expect(result).toEqual({ total: 0 });
    });

    it('should not return locked assets of partner in elevated session', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { user: partner } = await ctx.newUser();

      await ctx.newPartner({ sharedById: partner.id, sharedWithId: user.id });

      await ctx.newAsset({ ownerId: partner.id, visibility: AssetVisibility.Locked });

      const auth = factory.auth({ user: { id: user.id }, session: { hasElevatedPermission: true } });

      const result = await sut.searchStatistics(auth, { visibility: AssetVisibility.Locked });

      expect(result).toEqual({ total: 0 });
    });

    it('should not return locked assets of partner in elevated session without a visibility filter', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { user: partner } = await ctx.newUser();

      await ctx.newPartner({ sharedById: partner.id, sharedWithId: user.id });

      await ctx.newAsset({ ownerId: user.id, visibility: AssetVisibility.Locked });
      await ctx.newAsset({ ownerId: partner.id, visibility: AssetVisibility.Locked });
      await ctx.newAsset({ ownerId: partner.id });

      const auth = factory.auth({ user: { id: user.id }, session: { hasElevatedPermission: true } });

      await expect(sut.searchStatistics(auth, {})).resolves.toEqual({ total: 2 });

      const response = await sut.searchMetadata(auth, { size: 250, withStacked: false });
      expect(response.assets.items.map(({ ownerId, visibility }) => ({ ownerId, visibility }))).toEqual(
        expect.arrayContaining([
          { ownerId: user.id, visibility: AssetVisibility.Locked },
          { ownerId: partner.id, visibility: AssetVisibility.Timeline },
        ]),
      );
      expect(response.assets.items).toHaveLength(2);
    });
  });

  describe('withStacked option', () => {
    it('should exclude stacked assets when withStacked is false', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();

      const { asset: primaryAsset } = await ctx.newAsset({ ownerId: user.id });
      const { asset: stackedAsset } = await ctx.newAsset({ ownerId: user.id });
      const { asset: unstackedAsset } = await ctx.newAsset({ ownerId: user.id });

      await ctx.newStack({ ownerId: user.id }, [primaryAsset.id, stackedAsset.id]);

      const auth = factory.auth({ user: { id: user.id } });

      const response = await sut.searchMetadata(auth, { size: 250, withStacked: false });

      expect(response.assets.items.length).toBe(1);
      expect(response.assets.items[0].id).toBe(unstackedAsset.id);
    });

    describe('visibility', () => {
      it('should filter out locked assets in a default session', async () => {
        const { sut, ctx } = setup();
        const { user } = await ctx.newUser();

        await ctx.newAsset({ ownerId: user.id, visibility: AssetVisibility.Locked });

        const auth = factory.auth({ user: { id: user.id } });

        const response = await sut.searchMetadata(auth, { size: 250, withStacked: false });

        expect(response.assets.items.length).toBe(0);
      });

      it('should return locked assets in an elevated session', async () => {
        const { sut, ctx } = setup();
        const { user } = await ctx.newUser();

        await ctx.newAsset({ ownerId: user.id, visibility: AssetVisibility.Locked });

        const auth = factory.auth({ user: { id: user.id }, session: { hasElevatedPermission: true } });

        const response = await sut.searchMetadata(auth, { size: 250, withStacked: false });

        expect(response.assets.items.length).toBe(1);
      });
    });
  });

  describe('albumIds option', () => {
    it('should return assets from shared album', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { user: otherUser } = await ctx.newUser();

      const { asset } = await ctx.newAsset({ ownerId: otherUser.id });
      const { album } = await ctx.newAlbum({ ownerId: otherUser.id });
      await ctx.newAlbumAsset({ albumId: album.id, assetId: asset.id });
      await ctx.newAlbumUser({ albumId: album.id, userId: user.id, role: AlbumUserRole.Editor });

      const auth = factory.auth({ user: { id: user.id } });

      const response = await sut.searchMetadata(auth, { size: 250, albumIds: [album.id] });

      expect(response.assets.items.length).toBe(1);
    });

    it('should not return assets for album, a user is not in, when partner sharing is enabled', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { user: otherUser } = await ctx.newUser();

      await ctx.newPartner({ sharedById: otherUser.id, sharedWithId: user.id });

      const { asset } = await ctx.newAsset({ ownerId: otherUser.id });
      const { album } = await ctx.newAlbum({ ownerId: otherUser.id });
      await ctx.newAlbumAsset({ albumId: album.id, assetId: asset.id });

      const auth = factory.auth({ user: { id: user.id } });

      await expect(sut.searchMetadata(auth, { size: 250, albumIds: [album.id] })).rejects.toThrow(
        'Not found or no album.read access',
      );
    });
  });

  describe('getGeoSummary', () => {
    const everyGroup = [GeoSummaryGroup.Countries, GeoSummaryGroup.Cities, GeoSummaryGroup.Landmarks];

    it('should keep cities of the same name in different states apart', async () => {
      const { sut, ctx } = geocoderSetup();
      const { user } = await ctx.newUser();
      const auth = factory.auth({ user: { id: user.id } });
      const states = ['Illinois', 'Illinois', 'Missouri'];
      const assets = [];
      for (const state of states) {
        const { asset } = await ctx.newAsset({ ownerId: user.id });
        await ctx.newExif({ assetId: asset.id, city: 'Springfield', state, country: 'United States of America' });
        assets.push(asset);
      }

      const summary = await sut.getGeoSummary(auth, { groups: everyGroup });

      expect(summary).toEqual({
        geocoded: false,
        countries: [{ country: 'United States of America', assetCount: 3, coverAssetId: expect.any(String) }],
        cities: [
          {
            country: 'United States of America',
            state: 'Illinois',
            city: 'Springfield',
            assetCount: 2,
            coverAssetId: expect.any(String),
          },
          {
            country: 'United States of America',
            state: 'Missouri',
            city: 'Springfield',
            assetCount: 1,
            coverAssetId: assets[2].id,
          },
        ],
        landmarks: [],
      });
      expect([assets[0].id, assets[1].id]).toContain(summary.cities[0].coverAssetId);
    });

    it('should list cities in name order and countries with the most assets first', async () => {
      const { sut, ctx } = geocoderSetup();
      const { user } = await ctx.newUser();
      const auth = factory.auth({ user: { id: user.id } });
      const places = [
        { city: 'Zurich', country: 'Switzerland' },
        { city: 'Zurich', country: 'Switzerland' },
        { city: 'Aarau', country: 'Switzerland' },
        { city: 'Berlin', country: 'Germany' },
      ];
      for (const { city, country } of places) {
        const { asset } = await ctx.newAsset({ ownerId: user.id });
        await ctx.newExif({ assetId: asset.id, city, country });
      }

      const { countries, cities } = await sut.getGeoSummary(auth, { groups: everyGroup });

      expect(cities.map(({ city, assetCount }) => ({ city, assetCount }))).toEqual([
        { city: 'Aarau', assetCount: 1 },
        { city: 'Berlin', assetCount: 1 },
        { city: 'Zurich', assetCount: 2 },
      ]);
      expect(countries.map(({ country }) => country)).toEqual(['Switzerland', 'Germany']);
    });

    it('should keep only the first groups of each list up to the limit', async () => {
      const { sut, ctx } = geocoderSetup();
      const { user } = await ctx.newUser();
      const auth = factory.auth({ user: { id: user.id } });
      for (const country of ['France', 'Spain', 'Spain', 'Italy', 'Italy', 'Italy']) {
        const { asset } = await ctx.newAsset({ ownerId: user.id });
        await ctx.newExif({ assetId: asset.id, city: country, country });
      }

      const { countries, cities } = await sut.getGeoSummary(auth, { groups: everyGroup, limit: 2 });

      expect(countries.map(({ country }) => country)).toEqual(['Italy', 'Spain']);
      expect(cities.map(({ city }) => city)).toEqual(['France', 'Italy']);
    });

    it('should count videos but list only groups with an image and cover them with one', async () => {
      const { sut, ctx } = geocoderSetup();
      const { user } = await ctx.newUser();
      const auth = factory.auth({ user: { id: user.id } });
      const places = [
        { city: 'Lyon', type: AssetType.Image },
        { city: 'Lyon', type: AssetType.Video },
        { city: 'Nice', type: AssetType.Video },
      ];
      const assets = [];
      for (const { city, type } of places) {
        const { asset } = await ctx.newAsset({ ownerId: user.id, type });
        await ctx.newExif({ assetId: asset.id, city, country: 'France' });
        assets.push(asset);
      }

      const { countries, cities } = await sut.getGeoSummary(auth, { groups: everyGroup });

      expect(countries).toEqual([{ country: 'France', assetCount: 3, coverAssetId: assets[0].id }]);
      expect(cities).toEqual([
        { country: 'France', state: null, city: 'Lyon', assetCount: 2, coverAssetId: assets[0].id },
      ]);
    });

    it('should group landmarks by country code, state and city', async () => {
      const { sut, ctx } = geocoderSetup();
      const { user } = await ctx.newUser();
      const auth = factory.auth({ user: { id: user.id } });
      const states = ['Illinois', 'Missouri', 'Missouri'];
      const assets = [];
      for (const state of states) {
        const { asset } = await ctx.newAsset({ ownerId: user.id });
        await ctx.newExif({
          assetId: asset.id,
          city: 'Springfield',
          state,
          country: 'United States of America',
          geocodeCountryCode: 'US',
          geocodeLandmark: 'Old Mill',
          geocodeLandmarkSource: 'poi',
          geocodeDatasetBuild: '2026-12-01',
          geocodeDatasetVersion: 1,
        });
        assets.push(asset);
      }

      const summary = await sut.getGeoSummary(auth, { groups: [GeoSummaryGroup.Landmarks] });

      expect(summary).toEqual({
        geocoded: true,
        countries: [],
        cities: [],
        landmarks: [
          {
            countryCode: 'US',
            state: 'Missouri',
            city: 'Springfield',
            landmark: 'Old Mill',
            assetCount: 2,
            coverAssetId: expect.any(String),
          },
          {
            countryCode: 'US',
            state: 'Illinois',
            city: 'Springfield',
            landmark: 'Old Mill',
            assetCount: 1,
            coverAssetId: assets[0].id,
          },
        ],
      });
      expect([assets[1].id, assets[2].id]).toContain(summary.landmarks[0].coverAssetId);
    });

    it('should count timeline assets of the user and of partners shown in the timeline only', async () => {
      const { sut, ctx } = geocoderSetup();
      const { user } = await ctx.newUser();
      const { user: partner } = await ctx.newUser();
      const { user: hiddenPartner } = await ctx.newUser();
      const { user: stranger } = await ctx.newUser();
      await ctx.newPartner({ sharedById: partner.id, sharedWithId: user.id, inTimeline: true });
      await ctx.newPartner({ sharedById: hiddenPartner.id, sharedWithId: user.id, inTimeline: false });
      const auth = factory.auth({ user: { id: user.id } });
      const counted = [{ ownerId: user.id }, { ownerId: partner.id }];
      const ignored = [
        { ownerId: user.id, visibility: AssetVisibility.Archive },
        { ownerId: user.id, visibility: AssetVisibility.Locked },
        { ownerId: user.id, deletedAt: new Date() },
        { ownerId: hiddenPartner.id },
        { ownerId: stranger.id },
      ];
      for (const dto of [...counted, ...ignored]) {
        const { asset } = await ctx.newAsset(dto);
        await ctx.newExif({ assetId: asset.id, city: 'Lyon', state: 'Rhône', country: 'France' });
      }

      const { countries, cities } = await sut.getGeoSummary(auth, { groups: everyGroup });

      expect(countries).toEqual([expect.objectContaining({ country: 'France', assetCount: 2 })]);
      expect(cities).toEqual([expect.objectContaining({ city: 'Lyon', assetCount: 2 })]);
    });
  });

  describe('getLandmarks', () => {
    type Landmark = { landmark: string; city: string; state: string; countryCode: string };

    const arch = { landmark: 'Arch', city: 'Saint Louis', state: 'Missouri', countryCode: 'US' };
    const millIllinois = { landmark: 'Old Mill', city: 'Springfield', state: 'Illinois', countryCode: 'US' };
    const millMissouri = { landmark: 'Old Mill', city: 'Springfield', state: 'Missouri', countryCode: 'US' };
    const abbeyParis = { landmark: 'Abbey', city: 'Paris', state: 'Île-de-France', countryCode: 'FR' };
    const abbeyLyon = { landmark: 'Abbey', city: 'Lyon', state: 'Auvergne-Rhône-Alpes', countryCode: 'FR' };
    const church = { landmark: 'Église Saint-Jean', city: 'Lyon', state: 'Auvergne-Rhône-Alpes', countryCode: 'FR' };
    const port = { landmark: 'Old Port', city: 'Marseille', state: "Provence-Alpes-Côte d'Azur", countryCode: 'FR' };

    const newLibrary = async (ctx: ReturnType<typeof setup>['ctx'], landmarks: Landmark[]) => {
      const { user } = await ctx.newUser();
      for (const { landmark, city, state, countryCode } of landmarks) {
        const { asset } = await ctx.newAsset({ ownerId: user.id });
        await ctx.newExif({
          assetId: asset.id,
          city,
          state,
          geocodeCountryCode: countryCode,
          geocodeLandmark: landmark,
        });
      }
      return factory.auth({ user: { id: user.id } });
    };

    it('should page through tied landmarks in a stable order up to a partial last page', async () => {
      const { sut, ctx } = geocoderSetup();
      const auth = await newLibrary(ctx, [millMissouri, abbeyParis, arch, millIllinois, abbeyLyon, arch]);

      const first = await sut.getLandmarks(auth, { size: 2 });
      const second = await sut.getLandmarks(auth, { size: 2, cursor: first.nextCursor! });
      const last = await sut.getLandmarks(auth, { size: 2, cursor: second.nextCursor! });

      expect(landmarkNames(first.items)).toEqual(landmarkNames([arch, abbeyLyon]));
      expect(landmarkNames(second.items)).toEqual(landmarkNames([abbeyParis, millIllinois]));
      expect(landmarkNames(last.items)).toEqual(landmarkNames([millMissouri]));
      expect([first.total, second.total, last.total]).toEqual([5, 5, 5]);
      expect(first.items[0]).toEqual({ ...arch, assetCount: 2, coverAssetId: expect.any(String) });
      expect(last.nextCursor).toBeNull();
    });

    it('should end on a full last page', async () => {
      const { sut, ctx } = geocoderSetup();
      const auth = await newLibrary(ctx, [abbeyParis, abbeyLyon, arch, millIllinois]);

      const first = await sut.getLandmarks(auth, { size: 2 });
      const last = await sut.getLandmarks(auth, { size: 2, cursor: first.nextCursor! });

      expect(landmarkNames(last.items)).toEqual(landmarkNames([arch, millIllinois]));
      expect(last.nextCursor).toBeNull();
    });

    it('should keep the total past the last page', async () => {
      const { sut, ctx } = geocoderSetup();
      const auth = await newLibrary(ctx, [abbeyParis, abbeyLyon]);

      const page = await sut.getLandmarks(auth, { size: 2, cursor: encodeOffsetCursor(4) });

      expect(page).toEqual({ items: [], total: 2, nextCursor: null });
    });

    it.each([
      { query: 'eglise', found: [church] },
      { query: 'LYON', found: [abbeyLyon, church] },
      { query: 'rhone', found: [abbeyLyon, church] },
      { query: 'saint-jean, lyon', found: [church] },
      { query: 'nowhere', found: [] },
    ])('should find $query in the landmark, city or state ignoring case and accents', async ({ query, found }) => {
      const { sut, ctx } = geocoderSetup();
      const auth = await newLibrary(ctx, [church, abbeyLyon, port, abbeyParis]);

      const page = await sut.getLandmarks(auth, { query, size: 10 });

      expect(landmarkNames(page.items)).toEqual(landmarkNames(found));
      expect(page.total).toBe(found.length);
    });
  });

  describe('getSearchSuggestions', () => {
    it('should filter out empty search suggestions', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();

      const { asset } = await ctx.newAsset({ ownerId: user.id });
      await ctx.newExif({ assetId: asset.id, make: 'Canon' });

      const { asset: assetWithEmptyMake } = await ctx.newAsset({ ownerId: user.id });
      await ctx.newExif({ assetId: assetWithEmptyMake.id, make: '' });

      const auth = factory.auth({ user: { id: user.id } });
      const suggestions = await sut.getSearchSuggestions(auth, {
        type: SearchSuggestionType.CAMERA_MAKE,
        includeNull: true,
      });

      expect(suggestions).toEqual(['Canon', null]);
    });
  });

  describe('searchRandom', () => {
    it('should filter out locked assets in a default session', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();

      await ctx.newAsset({ ownerId: user.id, visibility: AssetVisibility.Locked });

      const auth = factory.auth({ user: { id: user.id } });

      const response = await sut.searchRandom(auth, { size: 250 });

      expect(response.length).toBe(0);
    });
  });

  describe('new search shape', () => {
    it('should filter by an exif field and return a cursor-less single page', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      await ctx.newExif({ assetId: asset.id, city: 'Oslo' });
      const { asset: other } = await ctx.newAsset({ ownerId: user.id });
      await ctx.newExif({ assetId: other.id, city: 'Bergen' });

      const auth = factory.auth({ user: { id: user.id } });
      const response = await sut.searchMetadata(auth, { size: 250, filter: { city: { eq: 'Oslo' } } });

      expect(response.assets.items).toEqual([expect.objectContaining({ id: asset.id })]);
      expect(response.assets.nextPage).toBeNull();
      expect(response.assets.nextCursor).toBeNull();
    });

    it('should combine OR branches', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { asset: oslo } = await ctx.newAsset({ ownerId: user.id });
      await ctx.newExif({ assetId: oslo.id, city: 'Oslo' });
      const { asset: favorite } = await ctx.newAsset({ ownerId: user.id, isFavorite: true });
      await ctx.newAsset({ ownerId: user.id });

      const auth = factory.auth({ user: { id: user.id } });
      const response = await sut.searchMetadata(auth, {
        size: 250,
        filter: { or: [{ city: { eq: 'Oslo' } }, { isFavorite: { eq: true } }] },
      });

      expect(response.assets.items.map(({ id }) => id).toSorted()).toEqual([oslo.id, favorite.id].toSorted());
    });

    it('should scope a top-level album constraint to the album', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { user: otherUser } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: otherUser.id });
      const { album } = await ctx.newAlbum({ ownerId: user.id });
      await ctx.newAlbumAsset({ albumId: album.id, assetId: asset.id });

      const auth = factory.auth({ user: { id: user.id } });
      const response = await sut.searchMetadata(auth, { size: 250, filter: { albumIds: { any: [album.id] } } });

      expect(response.assets.items).toEqual([expect.objectContaining({ id: asset.id })]);
    });

    it('should scope an album-constrained branch to the album', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { user: otherUser } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: otherUser.id });
      const { album } = await ctx.newAlbum({ ownerId: user.id });
      await ctx.newAlbumAsset({ albumId: album.id, assetId: asset.id });

      const auth = factory.auth({ user: { id: user.id } });
      const response = await sut.searchMetadata(auth, {
        size: 250,
        filter: { or: [{ albumIds: { any: [album.id] } }] },
      });

      expect(response.assets.items).toEqual([expect.objectContaining({ id: asset.id })]);
    });

    it('should keep the ownership scope for branches without an album constraint', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { user: otherUser } = await ctx.newUser();
      const { asset: ownOslo } = await ctx.newAsset({ ownerId: user.id });
      await ctx.newExif({ assetId: ownOslo.id, city: 'Oslo' });
      const { asset: foreignOslo } = await ctx.newAsset({ ownerId: otherUser.id });
      await ctx.newExif({ assetId: foreignOslo.id, city: 'Oslo' });
      const { asset: albumAsset } = await ctx.newAsset({ ownerId: otherUser.id });
      const { album } = await ctx.newAlbum({ ownerId: user.id });
      await ctx.newAlbumAsset({ albumId: album.id, assetId: albumAsset.id });

      const auth = factory.auth({ user: { id: user.id } });
      const response = await sut.searchMetadata(auth, {
        size: 250,
        filter: { or: [{ albumIds: { any: [album.id] } }, { city: { eq: 'Oslo' } }] },
      });

      // the album branch searches the album, the city branch stays confined to the caller's own assets
      expect(response.assets.items.map(({ id }) => id).toSorted()).toEqual([ownOslo.id, albumAsset.id].toSorted());
    });

    it('should reject an inaccessible album anywhere in the filter', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { user: otherUser } = await ctx.newUser();
      const { album } = await ctx.newAlbum({ ownerId: otherUser.id });

      const auth = factory.auth({ user: { id: user.id } });

      await expect(
        sut.searchMetadata(auth, { size: 250, filter: { or: [{ albumIds: { none: [album.id] } }] } }),
      ).rejects.toThrow('Not found or no album.read access');
    });

    it('should return locked assets only to an elevated session that asks for them', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { asset: timeline } = await ctx.newAsset({ ownerId: user.id });
      const { asset: locked } = await ctx.newAsset({ ownerId: user.id, visibility: AssetVisibility.Locked });

      const unelevated = await sut.searchMetadata(factory.auth({ user: { id: user.id } }), { size: 250, filter: {} });
      expect(unelevated.assets.items).toEqual([expect.objectContaining({ id: timeline.id })]);

      const elevatedAuth = factory.auth({ user: { id: user.id }, session: { hasElevatedPermission: true } });
      const elevated = await sut.searchMetadata(elevatedAuth, {
        size: 250,
        filter: { visibility: { eq: AssetVisibility.Locked } },
      });
      expect(elevated.assets.items).toEqual([expect.objectContaining({ id: locked.id })]);
    });

    it('should exclude partner assets from a locked-only search', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { user: partner } = await ctx.newUser();
      await ctx.newPartner({ sharedById: partner.id, sharedWithId: user.id });
      const { asset: ownLocked } = await ctx.newAsset({ ownerId: user.id, visibility: AssetVisibility.Locked });
      await ctx.newAsset({ ownerId: partner.id, visibility: AssetVisibility.Locked });

      const auth = factory.auth({ user: { id: user.id }, session: { hasElevatedPermission: true } });
      const response = await sut.searchMetadata(auth, {
        size: 250,
        filter: { visibility: { eq: AssetVisibility.Locked } },
      });

      expect(response.assets.items).toEqual([expect.objectContaining({ id: ownLocked.id })]);
    });

    it('should never return partner locked assets, even for locked-matching mixed filters', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const { user: partner } = await ctx.newUser();
      await ctx.newPartner({ sharedById: partner.id, sharedWithId: user.id });
      const { asset: ownLocked } = await ctx.newAsset({ ownerId: user.id, visibility: AssetVisibility.Locked });
      const { asset: partnerTimeline } = await ctx.newAsset({ ownerId: partner.id });
      await ctx.newAsset({ ownerId: partner.id, visibility: AssetVisibility.Locked });

      const auth = factory.auth({ user: { id: user.id }, session: { hasElevatedPermission: true } });
      const response = await sut.searchMetadata(auth, {
        size: 250,
        filter: { visibility: { in: [AssetVisibility.Locked, AssetVisibility.Timeline] } },
      });

      const ids = response.assets.items.map(({ id }) => id);
      expect(ids.toSorted()).toEqual([ownLocked.id, partnerTimeline.id].toSorted());
    });

    it('should paginate with an opaque cursor', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      for (let i = 0; i < 3; i++) {
        await ctx.newAsset({ ownerId: user.id });
      }

      const auth = factory.auth({ user: { id: user.id } });

      const firstPage = await sut.searchMetadata(auth, { filter: {}, size: 2 });
      expect(firstPage.assets.items.length).toBe(2);
      expect(firstPage.assets.nextPage).toBeNull();
      expect(firstPage.assets.nextCursor).toEqual(expect.any(String));

      const secondPage = await sut.searchMetadata(auth, { cursor: firstPage.assets.nextCursor!, size: 2 });
      expect(secondPage.assets.items.length).toBe(1);
      expect(secondPage.assets.nextCursor).toBeNull();

      const ids = [...firstPage.assets.items, ...secondPage.assets.items].map(({ id }) => id);
      expect(new Set(ids).size).toBe(3);
    });

    it('should not repeat rows when an asset is added between pages', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const assetIds: string[] = [];
      for (const day of ['01', '02', '03']) {
        const { asset } = await ctx.newAsset({ ownerId: user.id, fileCreatedAt: new Date(`2024-05-${day}T10:00:00Z`) });
        assetIds.push(asset.id);
      }

      const auth = factory.auth({ user: { id: user.id } });

      const firstPage = await sut.searchMetadata(auth, { filter: {}, size: 2 });
      expect(firstPage.assets.items.map(({ id }) => id)).toEqual([assetIds[2], assetIds[1]]);

      await ctx.newAsset({ ownerId: user.id, fileCreatedAt: new Date('2024-05-04T10:00:00Z') });

      const secondPage = await sut.searchMetadata(auth, { cursor: firstPage.assets.nextCursor!, size: 2 });
      expect(secondPage.assets.items.map(({ id }) => id)).toEqual([assetIds[0]]);
      expect(secondPage.assets.nextCursor).toBeNull();
    });

    it('should page into the null tail of a nullable order field', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const assetIds: string[] = [];
      for (const rating of [5, 3, null, null]) {
        const { asset } = await ctx.newAsset({ ownerId: user.id });
        await ctx.newExif({ assetId: asset.id, rating });
        assetIds.push(asset.id);
      }

      const auth = factory.auth({ user: { id: user.id } });
      const ids = await collectPages((cursor) =>
        sut.searchMetadata(auth, {
          filter: {},
          size: 1,
          cursor,
          orderBy: { field: SearchOrderField.Rating, direction: AssetOrder.Desc },
        }),
      );

      expect(ids.slice(0, 2)).toEqual([assetIds[0], assetIds[1]]);
      expect(ids.slice(2).toSorted()).toEqual([assetIds[2], assetIds[3]].toSorted());
    });

    it('should order by fileSizeInBytes', async () => {
      const { sut, ctx } = setup();
      const { user } = await ctx.newUser();
      const sizes = [12_334, 599, 123_456];
      const assetIds: string[] = [];
      for (const fileSizeInByte of sizes) {
        const { asset } = await ctx.newAsset({ ownerId: user.id });
        await ctx.newExif({ assetId: asset.id, fileSizeInByte });
        assetIds.push(asset.id);
      }

      const auth = factory.auth({ user: { id: user.id } });
      const response = await sut.searchMetadata(auth, {
        size: 250,
        orderBy: { field: SearchOrderField.FileSizeInBytes, direction: AssetOrder.Asc },
      });

      expect(response.assets.items.map(({ id }) => id)).toEqual([assetIds[1], assetIds[0], assetIds[2]]);
    });

    it('should page smart search results by embedding distance', async () => {
      const { searchRepository, assetIds, options, scope } = await seedSmartSearch(setup(), [0, 1, 2, 3, 4]);
      const ids = await collectSmartPages((cursor) =>
        searchRepository.searchSmartV3({ take: 2, cursor }, options, scope),
      );

      expect(ids).toEqual(assetIds);
    });

    it('should keep paging smart search after the last asset is deleted', async () => {
      const context = setup();
      const { searchRepository, assetIds, options, scope } = await seedSmartSearch(context, [0, 1, 2, 3, 4]);
      const { items } = await searchRepository.searchSmartV3({ take: 2 }, options, scope);
      await context.ctx.database.deleteFrom('asset').where('id', '=', items[1].id).execute();

      const next = await searchRepository.searchSmartV3({ take: 2, cursor: items[1] }, options, scope);
      expect(next.items.map(({ id }) => id)).toEqual(assetIds.slice(2, 4));
    });
  });
});
