import { Insertable, Kysely, type Updateable } from 'kysely';
import { chunk } from 'lodash-es';
import { JOBS_LIBRARY_PAGINATION_SIZE } from 'src/constants.js';
import { mapAsset } from 'src/dtos/asset-response.dto.js';
import { AssetFileType, AssetOrder, AssetOrderBy, AssetStatus, AssetType, AssetVisibility } from 'src/enum.js';
import { AssetRepository } from 'src/repositories/asset.repository.js';
import { LibraryRepository } from 'src/repositories/library.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { DB } from 'src/schema/index.js';
import { down, up } from 'src/schema/migrations/1797041706799-AddAssetExifGeocode.js';
import type { AssetExifTable } from 'src/schema/tables/asset-exif.table.js';
import { AssetTable } from 'src/schema/tables/asset.table.js';
import { BaseService } from 'src/services/base.service.js';
import { asDateString } from 'src/utils/date.js';
import { emptyLocation, geocodeKeys, mapGeocode, mapStoredLocation } from 'src/utils/geocode.js';
import { geocoderStamp, reverseAnswer, reverseAnswerDto } from 'test/fixtures/geocoder.stub.js';
import { mediumFactory, newMediumService } from 'test/medium.factory.js';
import { factory } from 'test/small.factory.js';
import { getKyselyDB } from 'test/utils.js';

let defaultDatabase: Kysely<DB>;

const POSTGRES_INT_MAX = 2_147_483_647;

const setup = () => {
  const { ctx } = newMediumService(BaseService, {
    database: defaultDatabase,
    real: [],
    mock: [LoggingRepository],
  });
  return { ctx, sut: ctx.get(AssetRepository) };
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

const newExternalLibrary = async (ctx: ReturnType<typeof setup>['ctx']) => {
  const { user } = await ctx.newUser();
  return ctx
    .get(LibraryRepository)
    .create({ ownerId: user.id, name: 'library', importPaths: [], exclusionPatterns: [] });
};

const collectPaths = async (assets: AsyncIterable<{ originalPath: string }[]>) => {
  const batches: string[][] = [];
  for await (const batch of assets) {
    batches.push(batch.map(({ originalPath }) => originalPath));
  }
  return batches;
};

// Metadata extraction is repeatable: probing improves, files get repaired,
// and a re-run has to be able to correct what an earlier run stored.
const audioRow = (assetId: string, n: number) => ({
  assetId,
  bitrate: 100_000 + n,
  index: n,
  profile: n,
  codecName: `codec-${n}`,
});

const videoRow = (assetId: string, n: number) => ({
  assetId,
  bitrate: 200_000 + n,
  frameCount: 300 + n,
  timeBase: 600 + n,
  timeBaseNum: 1 + n,
  index: n,
  profile: n,
  level: n,
  colorPrimaries: n,
  colorTransfer: n,
  colorMatrix: n,
  dvProfile: n,
  dvLevel: n,
  dvBlSignalCompatibilityId: n,
  codecName: `vcodec-${n}`,
  formatName: `format-${n}`,
  formatLongName: `format long ${n}`,
  pixelFormat: `pixfmt-${n}`,
  isFragmented: n % 2 === 0,
});

const keyframeRow = (assetId: string, n: number) => ({
  assetId,
  pts: [n],
  accDuration: [n],
  ownDuration: [n],
  totalDuration: 1000 + n,
  packetCount: 10 + n,
  outputFrames: 20 + n,
});

describe(AssetRepository.name, () => {
  describe('deleteFile', () => {
    it('should delete only the requested asset and file type', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      const { asset: other } = await ctx.newAsset({ ownerId: user.id });
      await sut.upsertFiles([
        { assetId: asset.id, type: AssetFileType.Sidecar, path: '/photos/photo.jpg.xmp' },
        { assetId: asset.id, type: AssetFileType.Thumbnail, path: '/photos/thumbnail.jpg' },
        { assetId: other.id, type: AssetFileType.Sidecar, path: '/photos/other.jpg.xmp' },
      ]);

      await sut.deleteFile({ assetId: asset.id, type: AssetFileType.Sidecar });

      await expect(
        ctx.database
          .selectFrom('asset_file')
          .where('assetId', 'in', [asset.id, other.id])
          .select('path')
          .orderBy('path')
          .execute(),
      ).resolves.toEqual([{ path: '/photos/other.jpg.xmp' }, { path: '/photos/thumbnail.jpg' }]);
    });
  });

  describe('getTimeBucket', () => {
    it('should order assets by local day first and fileCreatedAt within each day', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const auth = factory.auth({ user: { id: user.id } });

      const [{ asset: previousLocalDayAsset }, { asset: nextLocalDayEarlierAsset }, { asset: nextLocalDayLaterAsset }] =
        await Promise.all([
          ctx.newAsset({
            ownerId: user.id,
            fileCreatedAt: new Date('2026-03-09T00:30:00.000Z'),
            localDateTime: new Date('2026-03-08T22:30:00.000Z'),
          }),
          ctx.newAsset({
            ownerId: user.id,
            fileCreatedAt: new Date('2026-03-08T23:30:00.000Z'),
            localDateTime: new Date('2026-03-09T01:30:00.000Z'),
          }),
          ctx.newAsset({
            ownerId: user.id,
            fileCreatedAt: new Date('2026-03-08T23:45:00.000Z'),
            localDateTime: new Date('2026-03-09T01:45:00.000Z'),
          }),
        ]);

      await Promise.all([
        ctx.newExif({ assetId: previousLocalDayAsset.id, timeZone: 'UTC-2' }),
        ctx.newExif({ assetId: nextLocalDayEarlierAsset.id, timeZone: 'UTC+2' }),
        ctx.newExif({ assetId: nextLocalDayLaterAsset.id, timeZone: 'UTC+2' }),
      ]);

      const descendingBucket = await sut.getTimeBucket(
        '2026-03-01',
        { order: AssetOrder.Desc, userIds: [user.id], visibility: AssetVisibility.Timeline },
        auth,
      );
      expect(JSON.parse(descendingBucket.assets)).toEqual(
        expect.objectContaining({
          id: [nextLocalDayLaterAsset.id, nextLocalDayEarlierAsset.id, previousLocalDayAsset.id],
        }),
      );

      const ascendingBucket = await sut.getTimeBucket(
        '2026-03-01',
        { order: AssetOrder.Asc, userIds: [user.id], visibility: AssetVisibility.Timeline },
        auth,
      );
      expect(JSON.parse(ascendingBucket.assets)).toEqual(
        expect.objectContaining({
          id: [previousLocalDayAsset.id, nextLocalDayEarlierAsset.id, nextLocalDayLaterAsset.id],
        }),
      );
    });

    it('should order assets by originalFileName when fileCreatedAt is the same (takenAt)', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const auth = factory.auth({ user: { id: user.id } });

      // create all the fake photos
      const [
        { asset: time1DSC0001Asset },
        { asset: time1DSC0002Asset },
        { asset: time2DSC0003Asset },
        { asset: time2DSC0004Asset },
      ] = await Promise.all([
        // both at 12:30AM
        ctx.newAsset({
          ownerId: user.id,
          fileCreatedAt: new Date('2026-03-09T00:30:00.000Z'),
          localDateTime: new Date('2026-03-09T00:30:00.000Z'),
          originalFileName: 'DSC0001.jpg',
        }),
        ctx.newAsset({
          ownerId: user.id,
          fileCreatedAt: new Date('2026-03-09T00:30:00.000Z'),
          localDateTime: new Date('2026-03-09T00:30:00.000Z'),
          originalFileName: 'DSC0002.jpg',
        }),
        // both at 1:45AM
        ctx.newAsset({
          ownerId: user.id,
          fileCreatedAt: new Date('2026-03-09T01:45:00.000Z'),
          localDateTime: new Date('2026-03-09T01:45:00.000Z'),
          originalFileName: 'DSC0003.jpg',
        }),
        ctx.newAsset({
          ownerId: user.id,
          fileCreatedAt: new Date('2026-03-09T01:45:00.000Z'),
          localDateTime: new Date('2026-03-09T01:45:00.000Z'),
          originalFileName: 'DSC0004.jpg',
        }),
      ]);

      // even though im not gonna do anything with these it's required!
      await Promise.all([
        ctx.newExif({ assetId: time1DSC0001Asset.id, timeZone: 'UTC+2' }),
        ctx.newExif({ assetId: time1DSC0002Asset.id, timeZone: 'UTC+2' }),
        ctx.newExif({ assetId: time2DSC0003Asset.id, timeZone: 'UTC+2' }),
        ctx.newExif({ assetId: time2DSC0004Asset.id, timeZone: 'UTC+2' }),
      ]);

      // check the values given by the bucket when descending
      const descendingBucket = await sut.getTimeBucket(
        '2026-03-01',
        {
          order: AssetOrder.Desc,
          userIds: [user.id],
          visibility: AssetVisibility.Timeline,
          orderBy: AssetOrderBy.TakenAt,
        },
        auth,
      );
      // make sure they're ordered correctly
      expect(JSON.parse(descendingBucket.assets)).toEqual(
        expect.objectContaining({
          id: [time2DSC0004Asset.id, time2DSC0003Asset.id, time1DSC0002Asset.id, time1DSC0001Asset.id],
        }),
      );

      // now do the same when ascending
      const ascendingBucket = await sut.getTimeBucket(
        '2026-03-01',
        {
          order: AssetOrder.Asc,
          userIds: [user.id],
          visibility: AssetVisibility.Timeline,
          orderBy: AssetOrderBy.TakenAt,
        },
        auth,
      );
      expect(JSON.parse(ascendingBucket.assets)).toEqual(
        expect.objectContaining({
          id: [time1DSC0001Asset.id, time1DSC0002Asset.id, time2DSC0003Asset.id, time2DSC0004Asset.id],
        }),
      );
    });

    it('should order assets by originalFileName when fileCreatedAt is the same (createdAt)', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const auth = factory.auth({ user: { id: user.id } });

      // create all the fake photos
      const [
        { asset: time1DSC0001Asset },
        { asset: time1DSC0002Asset },
        { asset: time2DSC0003Asset },
        { asset: time2DSC0004Asset },
      ] = await Promise.all([
        // createdAt = uploadedAt, fileCreatedAt = file metadata
        // both at 12:30AM
        ctx.newAsset({
          ownerId: user.id,
          fileCreatedAt: new Date('2026-03-09T00:30:00.000Z'),
          localDateTime: new Date('2026-03-09T00:30:00.000Z'),
          createdAt: new Date('2026-03-09T00:30:00.000Z'),
          originalFileName: 'DSC0001.jpg',
        }),
        ctx.newAsset({
          ownerId: user.id,
          fileCreatedAt: new Date('2026-03-09T00:30:00.000Z'),
          localDateTime: new Date('2026-03-09T00:30:00.000Z'),
          createdAt: new Date('2026-03-09T00:30:00.000Z'),
          originalFileName: 'DSC0002.jpg',
        }),
        // both at 1:45AM
        ctx.newAsset({
          ownerId: user.id,
          fileCreatedAt: new Date('2026-03-09T01:45:00.000Z'),
          localDateTime: new Date('2026-03-09T01:45:00.000Z'),
          createdAt: new Date('2026-03-09T01:45:00.000Z'),
          originalFileName: 'DSC0003.jpg',
        }),
        ctx.newAsset({
          ownerId: user.id,
          fileCreatedAt: new Date('2026-03-09T01:45:00.000Z'),
          localDateTime: new Date('2026-03-09T01:45:00.000Z'),
          createdAt: new Date('2026-03-09T01:45:00.000Z'),
          originalFileName: 'DSC0004.jpg',
        }),
      ]);

      // even though im not gonna do anything with these it's required!
      await Promise.all([
        ctx.newExif({ assetId: time1DSC0001Asset.id, timeZone: 'UTC+2' }),
        ctx.newExif({ assetId: time1DSC0002Asset.id, timeZone: 'UTC+2' }),
        ctx.newExif({ assetId: time2DSC0003Asset.id, timeZone: 'UTC+2' }),
        ctx.newExif({ assetId: time2DSC0004Asset.id, timeZone: 'UTC+2' }),
      ]);

      // check the values given by the bucket when descending
      const descendingBucket = await sut.getTimeBucket(
        '2026-03-01',
        {
          order: AssetOrder.Desc,
          userIds: [user.id],
          visibility: AssetVisibility.Timeline,
          orderBy: AssetOrderBy.CreatedAt,
        },
        auth,
      );
      // make sure they're ordered correctly
      expect(JSON.parse(descendingBucket.assets)).toEqual(
        expect.objectContaining({
          id: [time2DSC0004Asset.id, time2DSC0003Asset.id, time1DSC0002Asset.id, time1DSC0001Asset.id],
        }),
      );

      // now do the same when ascending
      const ascendingBucket = await sut.getTimeBucket(
        '2026-03-01',
        {
          order: AssetOrder.Asc,
          userIds: [user.id],
          visibility: AssetVisibility.Timeline,
          orderBy: AssetOrderBy.CreatedAt,
        },
        auth,
      );
      expect(JSON.parse(ascendingBucket.assets)).toEqual(
        expect.objectContaining({
          id: [time1DSC0001Asset.id, time1DSC0002Asset.id, time2DSC0003Asset.id, time2DSC0004Asset.id],
        }),
      );
    });
  });

  describe('getById', () => {
    it('should map the stored geocoder answer for asset details', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      await ctx.newExif({
        assetId: asset.id,
        latitude: 39,
        longitude: -108,
        ...mapGeocode(reverseAnswer, geocoderStamp),
      });

      const detail = await sut.getById(asset.id, { exifInfo: true });
      expect(mapAsset(detail!).exifInfo?.location).toMatchObject({ datasetBuild: geocoderStamp.buildDate });
    });
  });

  describe('upsertExif', () => {
    it('preserves legacy rows across migration and rejects incomplete places', async () => {
      const { ctx } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      await ctx.database.transaction().execute(async (tx) => {
        await down(tx);
        await tx.insertInto('asset_exif').values({ assetId: asset.id, city: 'Legacy' }).execute();
        await up(tx);
        const row = await tx
          .selectFrom('asset_exif')
          .selectAll()
          .where('assetId', '=', asset.id)
          .executeTakeFirstOrThrow();
        expect(row.city).toBe('Legacy');
        for (const key of geocodeKeys) expect(row[key]).toBeNull();
      });
      const update = (fields: Updateable<AssetExifTable>) =>
        ctx.database.updateTable('asset_exif').set(fields).where('assetId', '=', asset.id).execute();
      await expect(update({ geocodePlaceNames: [] })).rejects.toThrow('asset_exif_geocode_places_chk');
      await expect(
        update({ geocodePlaceNames: ['A'], geocodePlaceCategories: [], geocodePlaceDistancesM: [] }),
      ).rejects.toThrow('asset_exif_geocode_places_chk');
      await expect(
        update({
          geocodePlaceNames: Array.from({ length: 6 }, () => 'A'),
          geocodePlaceCategories: Array.from({ length: 6 }, () => 'B'),
          geocodePlaceDistancesM: Array.from({ length: 6 }, () => 0),
        }),
      ).rejects.toThrow('asset_exif_geocode_places_chk');
    });

    it('round trips insert and conflict updates, preserves partial writes and invalidates moved points', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      const write = (fields: Omit<Insertable<AssetExifTable>, 'assetId'>, expectedUpdateId?: string) =>
        sut.upsertExif({
          exif: { assetId: asset.id, ...fields },
          lockedPropertiesBehavior: 'override',
          expectedUpdateId,
        });
      const read = () =>
        ctx.database.selectFrom('asset_exif').selectAll().where('assetId', '=', asset.id).executeTakeFirstOrThrow();
      for (const [answer, dto] of [
        [reverseAnswer, reverseAnswerDto],
        [{}, {}],
        [reverseAnswer, reverseAnswerDto],
      ] as const) {
        const location = mapGeocode(answer, geocoderStamp);
        await write({ latitude: 39, longitude: -108, ...location });
        const row = await read();
        expect(mapStoredLocation(row)?.answer).toStrictEqual(dto);
        expect({ ...row, geocodeDatasetBuild: asDateString(row.geocodeDatasetBuild) }).toMatchObject(location);
      }
      const previous = await read();
      await write(mapGeocode(reverseAnswer, { ...geocoderStamp, buildDate: '2026-12-03' }));
      expect(await read()).toMatchObject({ updateId: previous.updateId });
      await write({ description: 'Caption', longitude: -108 });
      expect(mapStoredLocation(await read())?.answer).toStrictEqual(reverseAnswerDto);
      await sut.updateAllExif([asset.id], { latitude: 39 });
      expect(await read()).toMatchObject({ geocodeLicence: reverseAnswer.licence });
      await sut.updateAllExif([asset.id], { latitude: 40 });
      expect(await read()).toMatchObject({ ...emptyLocation, latitude: 40, longitude: -108, description: 'Caption' });
      expect(await write(mapGeocode(reverseAnswer, geocoderStamp), previous.updateId)).toBe(false);
      await write(mapGeocode(reverseAnswer, geocoderStamp));
      await write({ longitude: null });
      expect(await read()).toMatchObject({ ...emptyLocation, longitude: null });
    });

    it('should replace stored audio metadata on a second extraction', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });

      await sut.upsertExif({
        exif: { assetId: asset.id, description: 'first' },
        audio: audioRow(asset.id, 2),
        lockedPropertiesBehavior: 'skip',
      });
      await sut.upsertExif({
        exif: { assetId: asset.id, description: 'second' },
        audio: audioRow(asset.id, 1),
        lockedPropertiesBehavior: 'skip',
      });

      await expect(
        ctx.database.selectFrom('asset_audio').selectAll().where('assetId', '=', asset.id).executeTakeFirstOrThrow(),
      ).resolves.toEqual(audioRow(asset.id, 1));
    });

    it('should replace stored video metadata on a second extraction', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });

      await sut.upsertExif({
        exif: { assetId: asset.id, description: 'first' },
        video: videoRow(asset.id, 2),
        lockedPropertiesBehavior: 'skip',
      });
      await sut.upsertExif({
        exif: { assetId: asset.id, description: 'second' },
        video: videoRow(asset.id, 1),
        lockedPropertiesBehavior: 'skip',
      });

      await expect(
        ctx.database.selectFrom('asset_video').selectAll().where('assetId', '=', asset.id).executeTakeFirstOrThrow(),
      ).resolves.toEqual(videoRow(asset.id, 1));
    });

    it('should replace stored keyframe metadata on a second extraction', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });

      await sut.upsertExif({
        exif: { assetId: asset.id, description: 'first' },
        keyframes: keyframeRow(asset.id, 2),
        lockedPropertiesBehavior: 'skip',
      });
      await sut.upsertExif({
        exif: { assetId: asset.id, description: 'second' },
        keyframes: keyframeRow(asset.id, 1),
        lockedPropertiesBehavior: 'skip',
      });

      await expect(
        ctx.database.selectFrom('asset_keyframe').selectAll().where('assetId', '=', asset.id).executeTakeFirstOrThrow(),
      ).resolves.toEqual(keyframeRow(asset.id, 1));
    });

    it('should store a video bitrate above the signed 32-bit integer range', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      const video = { ...videoRow(asset.id, 1), bitrate: POSTGRES_INT_MAX + 1 };

      await sut.upsertExif({
        exif: { assetId: asset.id, description: 'first' },
        video,
        lockedPropertiesBehavior: 'skip',
      });

      await expect(
        ctx.database.selectFrom('asset_video').selectAll().where('assetId', '=', asset.id).executeTakeFirstOrThrow(),
      ).resolves.toEqual(video);
    });

    it.each([
      { pts: [POSTGRES_INT_MAX + 1] },
      { accDuration: [POSTGRES_INT_MAX + 1] },
      { ownDuration: [POSTGRES_INT_MAX + 1] },
      { totalDuration: POSTGRES_INT_MAX + 1 },
    ])('should store keyframe %j above the signed 32-bit integer range', async (columnAboveIntegerRange) => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      const keyframes = { ...keyframeRow(asset.id, 1), ...columnAboveIntegerRange };

      await sut.upsertExif({
        exif: { assetId: asset.id, description: 'first' },
        keyframes,
        lockedPropertiesBehavior: 'skip',
      });

      await expect(
        ctx.database.selectFrom('asset_keyframe').selectAll().where('assetId', '=', asset.id).executeTakeFirstOrThrow(),
      ).resolves.toEqual(keyframes);
    });

    // A probe that could not read a stream sends no object at all, and that must
    // not be read as "delete what is already known".
    it('should leave stored media metadata alone when an extraction omits it', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });

      await sut.upsertExif({
        exif: { assetId: asset.id, description: 'first' },
        audio: audioRow(asset.id, 2),
        lockedPropertiesBehavior: 'skip',
      });
      await sut.upsertExif({
        exif: { assetId: asset.id, description: 'second' },
        lockedPropertiesBehavior: 'skip',
      });

      await expect(
        ctx.database.selectFrom('asset_audio').selectAll().where('assetId', '=', asset.id).executeTakeFirstOrThrow(),
      ).resolves.toEqual(audioRow(asset.id, 2));
    });
    it('should append to locked columns', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      await ctx.newExif({
        assetId: asset.id,
        dateTimeOriginal: '2023-11-19T18:11:00',
        lockedProperties: ['dateTimeOriginal'],
      });

      await expect(
        ctx.database
          .selectFrom('asset_exif')
          .select('lockedProperties')
          .where('assetId', '=', asset.id)
          .executeTakeFirstOrThrow(),
      ).resolves.toEqual({ lockedProperties: ['dateTimeOriginal'] });

      await sut.upsertExif({
        exif: { assetId: asset.id, lockedProperties: ['description'] },
        lockedPropertiesBehavior: 'append',
      });

      await expect(
        ctx.database
          .selectFrom('asset_exif')
          .select('lockedProperties')
          .where('assetId', '=', asset.id)
          .executeTakeFirstOrThrow(),
      ).resolves.toEqual({ lockedProperties: ['description', 'dateTimeOriginal'] });
    });

    it('should deduplicate locked columns', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      await ctx.newExif({
        assetId: asset.id,
        dateTimeOriginal: '2023-11-19T18:11:00',
        lockedProperties: ['dateTimeOriginal', 'description'],
      });

      await expect(
        ctx.database
          .selectFrom('asset_exif')
          .select('lockedProperties')
          .where('assetId', '=', asset.id)
          .executeTakeFirstOrThrow(),
      ).resolves.toEqual({ lockedProperties: ['dateTimeOriginal', 'description'] });

      await sut.upsertExif({
        exif: { assetId: asset.id, lockedProperties: ['description'] },
        lockedPropertiesBehavior: 'append',
      });

      await expect(
        ctx.database
          .selectFrom('asset_exif')
          .select('lockedProperties')
          .where('assetId', '=', asset.id)
          .executeTakeFirstOrThrow(),
      ).resolves.toEqual({ lockedProperties: ['description', 'dateTimeOriginal'] });
    });
  });

  describe('unlockProperties', () => {
    it('should unlock one property', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      await ctx.newExif({
        assetId: asset.id,
        dateTimeOriginal: '2023-11-19T18:11:00',
        lockedProperties: ['dateTimeOriginal', 'description'],
      });

      await expect(
        ctx.database
          .selectFrom('asset_exif')
          .select('lockedProperties')
          .where('assetId', '=', asset.id)
          .executeTakeFirstOrThrow(),
      ).resolves.toEqual({ lockedProperties: ['dateTimeOriginal', 'description'] });

      await sut.unlockProperties(asset.id, ['dateTimeOriginal']);

      await expect(
        ctx.database
          .selectFrom('asset_exif')
          .select('lockedProperties')
          .where('assetId', '=', asset.id)
          .executeTakeFirstOrThrow(),
      ).resolves.toEqual({ lockedProperties: ['description'] });
    });

    it('should unlock all properties', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      await ctx.newExif({
        assetId: asset.id,
        dateTimeOriginal: '2023-11-19T18:11:00',
        lockedProperties: ['dateTimeOriginal', 'description'],
      });

      await expect(
        ctx.database
          .selectFrom('asset_exif')
          .select('lockedProperties')
          .where('assetId', '=', asset.id)
          .executeTakeFirstOrThrow(),
      ).resolves.toEqual({ lockedProperties: ['dateTimeOriginal', 'description'] });

      await sut.unlockProperties(asset.id, ['description', 'dateTimeOriginal']);

      await expect(
        ctx.database
          .selectFrom('asset_exif')
          .select('lockedProperties')
          .where('assetId', '=', asset.id)
          .executeTakeFirstOrThrow(),
      ).resolves.toEqual({ lockedProperties: null });
    });
  });

  describe('findLivePhotoMatch', () => {
    type LibraryKind = 'upload' | 'external' | 'other external';

    const setupLivePhoto = async ({ still, motion }: { still: LibraryKind; motion: LibraryKind }) => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const newLibrary = () =>
        ctx
          .get(LibraryRepository)
          .create({ ownerId: user.id, name: 'library', importPaths: [], exclusionPatterns: [] });
      const [external, otherExternal] = await Promise.all([newLibrary(), newLibrary()]);
      const libraryIds = { upload: null, external: external.id, 'other external': otherExternal.id };
      const livePhotoCID = 'live-photo-cid';

      const [{ asset: stillAsset }, { asset: motionAsset }] = await Promise.all([
        ctx.newAsset({ ownerId: user.id, type: AssetType.Image, libraryId: libraryIds[still] }),
        ctx.newAsset({ ownerId: user.id, type: AssetType.Video, libraryId: libraryIds[motion] }),
      ]);
      await Promise.all([
        ctx.newExif({ assetId: stillAsset.id, livePhotoCID }),
        ctx.newExif({ assetId: motionAsset.id, livePhotoCID }),
      ]);

      const match = await sut.findLivePhotoMatch({
        ownerId: user.id,
        libraryId: libraryIds[still],
        livePhotoCID,
        otherAssetId: stillAsset.id,
        type: AssetType.Video,
      });

      return { match, motionAsset };
    };

    it.each<LibraryKind>(['upload', 'external'])(
      'should match a motion video in the same %s library',
      async (library) => {
        const { match, motionAsset } = await setupLivePhoto({ still: library, motion: library });

        expect(match).toEqual({ id: motionAsset.id, ownerId: motionAsset.ownerId });
      },
    );

    it.each<{ still: LibraryKind; motion: LibraryKind }>([
      { still: 'upload', motion: 'external' },
      { still: 'external', motion: 'upload' },
      { still: 'external', motion: 'other external' },
    ])('should not match a still in the $still library to a motion video in the $motion library', async (libraries) => {
      const { match } = await setupLivePhoto(libraries);

      expect(match).toBeUndefined();
    });
  });

  describe('createAll', () => {
    it('should return an empty array when given an empty input', async () => {
      const { sut } = setup();
      await expect(sut.createAll([])).resolves.toStrictEqual([]);
    });
  });

  describe('streamLibraryScan', () => {
    it('should stream the external assets of the library in UTF-8 byte order', async () => {
      const { ctx, sut } = setup();
      const [library, otherLibrary] = await Promise.all([newExternalLibrary(ctx), newExternalLibrary(ctx)]);
      const paths = [
        '/lib/a.jpg',
        '/lib/B.jpg',
        '/lib/a-b.jpg',
        '/lib/a/b.jpg',
        '/lib/\u{1F4F7}.jpg',
        '/lib/\u{FFFD}.jpg',
      ];
      for (const originalPath of paths) {
        await ctx.newAsset({ ownerId: library.ownerId, libraryId: library.id, isExternal: true, originalPath });
      }
      await ctx.newAsset({
        ownerId: otherLibrary.ownerId,
        libraryId: otherLibrary.id,
        isExternal: true,
        originalPath: '/lib/other.jpg',
      });
      await ctx.newAsset({
        ownerId: library.ownerId,
        libraryId: library.id,
        isExternal: false,
        originalPath: '/upload/motion.mp4',
      });

      await expect(collectPaths(sut.streamLibraryScan(library.id))).resolves.toEqual([
        paths.toSorted((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))),
      ]);
    });

    it('should stream the assets in batches of 10000', async () => {
      const { ctx, sut } = setup();
      const library = await newExternalLibrary(ctx);
      const assets = Array.from({ length: JOBS_LIBRARY_PAGINATION_SIZE + 1 }, (_, index) =>
        mediumFactory.assetInsert({
          ownerId: library.ownerId,
          libraryId: library.id,
          isExternal: true,
          originalPath: `/lib/${index}.jpg`,
        }),
      );
      for (const batch of chunk(assets, 1000)) {
        await sut.createAll(batch);
      }

      const batches = await collectPaths(sut.streamLibraryScan(library.id));

      expect(batches.map((batch) => batch.length)).toEqual([10_000, 1]);
    }, 60_000);

    it('should stream an asset created after the batch before it was read', async () => {
      const { ctx, sut } = setup();
      const library = await newExternalLibrary(ctx);
      const newExternalAsset = (originalPath: string) =>
        ctx.newAsset({ ownerId: library.ownerId, libraryId: library.id, isExternal: true, originalPath });
      await newExternalAsset('/lib/a.jpg');

      const paths: string[] = [];
      for await (const batch of sut.streamLibraryScan(library.id)) {
        if (paths.length === 0) {
          await newExternalAsset('/lib/b.jpg');
        }
        paths.push(...batch.map(({ originalPath }) => originalPath));
      }

      expect(paths).toEqual(['/lib/a.jpg', '/lib/b.jpg']);
    });
  });

  describe('setOffline', () => {
    it('should offline assets and keep the trash date of a trashed asset', async () => {
      const { ctx, sut } = setup();
      const library = await newExternalLibrary(ctx);
      const deletedAt = new Date('2020-01-01T00:00:00.000Z');
      const newExternalAsset = (originalPath: string, dto: Partial<Insertable<AssetTable>> = {}) =>
        ctx.newAsset({ ownerId: library.ownerId, libraryId: library.id, isExternal: true, originalPath, ...dto });
      const [{ asset: kept }, { asset: rejected }, { asset: trashed }, { asset: alreadyOffline }] = await Promise.all([
        newExternalAsset('/keep/a.jpg'),
        newExternalAsset('/reject/b.jpg'),
        newExternalAsset('/reject/c.jpg', { status: AssetStatus.Trashed, deletedAt }),
        newExternalAsset('/reject/d.jpg', { isOffline: true, deletedAt }),
      ]);

      await sut.setOffline([rejected.id, trashed.id, alreadyOffline.id], new Date(Date.now() + 60_000));

      await expect(sut.getById(kept.id)).resolves.toMatchObject({ isOffline: false, deletedAt: null });
      await expect(sut.getById(rejected.id)).resolves.toMatchObject({ isOffline: true, deletedAt: expect.any(Date) });
      await expect(sut.getById(trashed.id)).resolves.toMatchObject({
        isOffline: true,
        status: AssetStatus.Trashed,
        deletedAt,
      });
      await expect(sut.getById(alreadyOffline.id)).resolves.toMatchObject({ isOffline: true, deletedAt });
    });

    it('should leave an asset created after the given time online', async () => {
      const { ctx, sut } = setup();
      const library = await newExternalLibrary(ctx);
      const { asset } = await ctx.newAsset({
        ownerId: library.ownerId,
        libraryId: library.id,
        isExternal: true,
        originalPath: '/lib/a.jpg',
      });

      await sut.setOffline([asset.id], new Date(Date.now() - 60_000));

      await expect(sut.getById(asset.id)).resolves.toMatchObject({ isOffline: false, deletedAt: null });
    });
  });

  describe('setOnline', () => {
    it('should bring assets online and keep a trashed asset in the trash', async () => {
      const { ctx, sut } = setup();
      const library = await newExternalLibrary(ctx);
      const deletedAt = new Date('2020-01-01T00:00:00.000Z');
      const newOfflineAsset = (originalPath: string, dto: Partial<Insertable<AssetTable>> = {}) =>
        ctx.newAsset({
          ownerId: library.ownerId,
          libraryId: library.id,
          isExternal: true,
          isOffline: true,
          deletedAt,
          originalPath,
          ...dto,
        });
      const [{ asset: restored }, { asset: trashed }, { asset: untouched }] = await Promise.all([
        newOfflineAsset('/lib/a.jpg'),
        newOfflineAsset('/lib/b.jpg', { status: AssetStatus.Trashed }),
        newOfflineAsset('/lib/c.jpg'),
      ]);

      await sut.setOnline([restored.id, trashed.id]);

      await expect(sut.getById(restored.id)).resolves.toMatchObject({ isOffline: false, deletedAt: null });
      await expect(sut.getById(trashed.id)).resolves.toMatchObject({
        isOffline: false,
        status: AssetStatus.Trashed,
        deletedAt,
      });
      await expect(sut.getById(untouched.id)).resolves.toMatchObject({ isOffline: true, deletedAt });
    });
  });
});
