import { Kysely } from 'kysely';
import { AssetFileType, AssetType } from 'src/enum.js';
import { AssetJobRepository } from 'src/repositories/asset-job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { DB } from 'src/schema/index.js';
import { BaseService } from 'src/services/base.service.js';
import { mapGeocode, selectionFingerprint } from 'src/utils/geocode.js';
import { geocoderStamp, reverseAnswer } from 'test/fixtures/geocoder.stub.js';
import { newMediumService } from 'test/medium.factory.js';
import { getKyselyDB } from 'test/utils.js';

const consume = async <T>(generator: AsyncIterableIterator<T>) => {
  const values: T[] = await Array.fromAsync(generator);

  return values;
};

let defaultDatabase: Kysely<DB>;

// eslint-disable-next-line unicorn/no-unnecessary-parameters
const setup = (db?: Kysely<DB>) => {
  const { ctx } = newMediumService(BaseService, {
    database: db || defaultDatabase,
    real: [],
    mock: [LoggingRepository],
  });
  return { ctx, sut: ctx.get(AssetJobRepository) };
};

beforeAll(async () => {
  defaultDatabase = await getKyselyDB();
});

describe(AssetJobRepository.name, () => {
  describe('streamForThumbnailJob', () => {
    it('should work', async () => {
      const { sut } = setup();
      const stream = sut.streamForThumbnailJob({ force: false, fullsizeEnabled: false });
      await expect(stream.next()).resolves.toEqual({ done: true, value: undefined });
    });

    it('should queue an asset with missing thumbnails', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      await ctx.newJobStatus({ assetId: asset.id, metadataExtractedAt: new Date() });

      const stream = sut.streamForThumbnailJob({ force: false, fullsizeEnabled: false });
      await expect(consume(stream)).resolves.toEqual([expect.objectContaining({ id: asset.id })]);
    });

    it('should skip assets without missing thumbnails', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id, thumbhash: Buffer.from('fake-thumbhash-buffer') });
      await ctx.newJobStatus({ assetId: asset.id, metadataExtractedAt: new Date() });
      await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Thumbnail, path: 'thumbnail.jpg' });
      await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Preview, path: 'preview.jpg' });

      const stream = sut.streamForThumbnailJob({ force: false, fullsizeEnabled: false });
      await expect(consume(stream)).resolves.not.toEqual(
        expect.arrayContaining([expect.objectContaining({ id: asset.id })]),
      );
    });

    it('should queue assets with a missing full size', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({
        ownerId: user.id,
        thumbhash: Buffer.from('fake-thumbhash-buffer'),
        originalFileName: 'photo.cr2',
      });
      await ctx.newJobStatus({ assetId: asset.id, metadataExtractedAt: new Date() });
      await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Thumbnail, path: 'thumbnail.jpg' });
      await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Preview, path: 'preview.jpg' });

      const stream = sut.streamForThumbnailJob({ force: false, fullsizeEnabled: true });
      await expect(consume(stream)).resolves.toEqual(
        expect.arrayContaining([expect.objectContaining({ id: asset.id })]),
      );
    });

    it('should skip assets with after they have full size previews', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id, thumbhash: Buffer.from('fake-thumbhash-buffer') });
      await ctx.newJobStatus({ assetId: asset.id, metadataExtractedAt: new Date() });
      await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Thumbnail, path: 'thumbnail.jpg' });
      await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Preview, path: 'preview.jpg' });
      await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.FullSize, path: 'fullsize.jpg' });

      const stream = sut.streamForThumbnailJob({ force: false, fullsizeEnabled: true });
      await expect(consume(stream)).resolves.not.toEqual(
        expect.arrayContaining([expect.objectContaining({ id: asset.id })]),
      );
    });

    it('should skip assets with web-compatible originals', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({
        ownerId: user.id,
        thumbhash: Buffer.from('fake-thumbhash-buffer'),
        originalFileName: 'photo.jpg',
      });
      await ctx.newJobStatus({ assetId: asset.id, metadataExtractedAt: new Date() });
      await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Thumbnail, path: 'thumbnail.jpg' });
      await ctx.newAssetFile({ assetId: asset.id, type: AssetFileType.Preview, path: 'preview.jpg' });

      const stream = sut.streamForThumbnailJob({ force: false, fullsizeEnabled: true });
      await expect(consume(stream)).resolves.not.toEqual(
        expect.arrayContaining([expect.objectContaining({ id: asset.id })]),
      );
    });
  });

  it('should count photos with coordinates and legacy place names', async () => {
    const { sut, ctx } = setup();
    const { user } = await ctx.newUser();
    const before = await sut.countLegacyGeocodedPhotos();
    for (const fields of [
      { latitude: 0, longitude: 0, city: 'Toronto' },
      { latitude: 0, longitude: 0, city: null },
      { latitude: null, longitude: 0, city: 'Toronto' },
      { latitude: 0, longitude: 0, city: 'Toronto', geocodeDatasetBuild: geocoderStamp.buildDate },
    ]) {
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      await ctx.newExif({ assetId: asset.id, ...fields });
    }
    const { asset: video } = await ctx.newAsset({ ownerId: user.id, type: AssetType.Video });
    await ctx.newExif({ assetId: video.id, latitude: 0, longitude: 0, state: 'Ontario' });
    const legacy = await consume(sut.streamForGeocoding({ preset: 'cities', selection: 'test' }, true, true));
    expect(legacy).toHaveLength(before.count + 2);
    expect(legacy).toContainEqual({ id: video.id });
    expect(await sut.countLegacyGeocodedPhotos()).toEqual({ count: legacy.length });
  });

  describe('streamForGeocoding', () => {
    it('should treat answers from another selection as missing', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const target = { preset: geocoderStamp.preset, selection: selectionFingerprint(geocoderStamp.selection) };
      const add = async (stamp: typeof geocoderStamp | null, gps = true) => {
        const { asset } = await ctx.newAsset({ ownerId: user.id });
        const point = gps ? { latitude: 39, longitude: -108 } : { latitude: null, longitude: null };
        await ctx.newExif({ assetId: asset.id, ...point, ...mapGeocode({}, stamp) });
        return asset.id;
      };
      const current = await add(geocoderStamp);
      const otherRegion = await add({ ...geocoderStamp, selection: { ...geocoderStamp.selection, region: 'seed' } });
      const otherPreset = await add({ ...geocoderStamp, preset: 'standard' });
      const unanswered = await add(null);
      const noGps = await add(null, false);
      const created = new Set([current, otherRegion, otherPreset, unanswered, noGps]);
      const scan = async (force: boolean) => {
        const rows = await consume(sut.streamForGeocoding(target, force));
        return rows.map(({ id }) => id).filter((id) => created.has(id));
      };

      expect(await scan(false)).toEqual([otherRegion, otherPreset, unanswered].toSorted());
      expect(await scan(true)).toEqual([current, otherRegion, otherPreset, unanswered].toSorted());
    });
  });

  describe('getForGenerateThumbnailJob', () => {
    it('should leave geocoder answers out of the exif it loads', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });
      await ctx.newExif({
        assetId: asset.id,
        latitude: 39,
        longitude: -108,
        ...mapGeocode(reverseAnswer, geocoderStamp),
      });

      const job = await sut.getForGenerateThumbnailJob(asset.id);
      const { exifInfo } = job!;
      expect(exifInfo).toMatchObject({ latitude: 39, longitude: -108 });
      expect(Object.keys(exifInfo).filter((key) => key.startsWith('geocode'))).toEqual([]);
    });
  });

  describe('getForOcr', () => {
    it('should not return the edited preview file', async () => {
      const { ctx, sut } = setup();
      const { user } = await ctx.newUser();
      const { asset } = await ctx.newAsset({ ownerId: user.id });

      await ctx.newAssetFile({
        assetId: asset.id,
        type: AssetFileType.Preview,
        path: 'preview_edited.jpg',
        isEdited: true,
      });
      await ctx.newAssetFile({
        assetId: asset.id,
        type: AssetFileType.Preview,
        path: 'preview_unedited.jpg',
        isEdited: false,
      });

      const result = await sut.getForOcr(asset.id);

      expect(result).toEqual(
        expect.objectContaining({
          previewFile: 'preview_unedited.jpg',
        }),
      );
    });
  });
});
