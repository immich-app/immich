import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { AssetResponseDto } from 'src/dtos/asset-response.dto.js';
import { ExifResponseSchema } from 'src/dtos/exif.dto.js';
import { AssetType, AssetVisibility } from 'src/enum.js';
import { getExifCount, suggestDuplicate, suggestDuplicateKeepAssetIds } from 'src/utils/duplicate.js';

type ExifInfoInput = Partial<z.infer<typeof ExifResponseSchema>>;
type AssetOverrides = Partial<Omit<AssetResponseDto, 'id' | 'exifInfo'>>;

const createAsset = (
  id: string,
  fileSizeInByte: number | null = null,
  exifFields: ExifInfoInput = {},
  overrides: AssetOverrides = {},
): AssetResponseDto => {
  const timestamp = '2024-01-01T00:00:00.000Z';
  return {
    id,
    type: AssetType.Image,
    thumbhash: null,
    localDateTime: timestamp,
    duration: 0,
    hasMetadata: true,
    width: 1920,
    height: 1080,
    createdAt: timestamp,
    ownerId: 'owner-1',
    originalPath: '/path/to/asset.jpg',
    originalFileName: 'asset.jpg',
    fileCreatedAt: timestamp,
    fileModifiedAt: timestamp,
    updatedAt: timestamp,
    isFavorite: false,
    isArchived: false,
    isTrashed: false,
    isOffline: false,
    isEdited: false,
    visibility: AssetVisibility.Timeline,
    checksum: 'checksum',
    ...overrides,
    exifInfo:
      fileSizeInByte !== null || Object.keys(exifFields).length > 0
        ? ExifResponseSchema.parse({ fileSizeInByte, ...exifFields })
        : undefined,
  };
};

describe('duplicate utils', () => {
  describe('getExifCount', () => {
    it('should return 0 for asset without exifInfo', () => {
      const asset = createAsset('asset-1');
      asset.exifInfo = undefined;
      expect(getExifCount(asset)).toBe(0);
    });

    it('should return 0 for empty exifInfo', () => {
      const asset = createAsset('asset-1');
      asset.exifInfo = ExifResponseSchema.parse({});
      expect(getExifCount(asset)).toBe(0);
    });

    it('should count all truthy values in exifInfo', () => {
      const asset = createAsset('asset-1', 1000, {
        make: 'Canon',
        model: 'EOS 5D',
        dateTimeOriginal: '2024-01-01T00:00:00.000Z',
        timeZone: 'UTC',
        latitude: 40.7128,
        longitude: -74.006,
        city: 'New York',
        state: 'NY',
        country: 'USA',
        description: 'A photo',
        rating: 5,
      });
      // fileSizeInByte (1000) + 11 other truthy fields = 12
      expect(getExifCount(asset)).toBe(12);
    });

    it('should not count null, undefined, or empty string values', () => {
      const asset = createAsset('asset-1', 1000, {
        make: 'Canon',
        model: null,
        latitude: undefined,
        city: '',
        rating: null,
      });
      // fileSizeInByte (1000) + make ('Canon') = 2 truthy values
      expect(getExifCount(asset)).toBe(2);
    });
  });

  describe('suggestDuplicate', () => {
    it('should return undefined for empty list', () => {
      expect(suggestDuplicate([])).toBeUndefined();
    });

    it('should return the single asset for list with one asset', () => {
      const asset = createAsset('asset-1', 1000);
      expect(suggestDuplicate([asset])).toEqual(asset);
    });

    it('should prioritize higher pixel resolution over file size and EXIF count', () => {
      const fullRes = createAsset(
        'full-res',
        3_000_000,
        { exifImageWidth: 4032, exifImageHeight: 3024 },
        { width: 4032, height: 3024 },
      );
      const downscaled = createAsset(
        'downscaled',
        4_000_000,
        {
          exifImageWidth: 2048,
          exifImageHeight: 1536,
          make: 'Apple',
          model: 'iPhone',
          lensModel: 'Back camera',
          latitude: 40.7128,
          longitude: -74.006,
        },
        { width: 2048, height: 1536 },
      );

      expect(suggestDuplicate([downscaled, fullRes])?.id).toBe('full-res');
      expect(suggestDuplicate([fullRes, downscaled])?.id).toBe('full-res');
    });

    it('should fall back to asset dimensions when EXIF dimensions are missing or 0, and use edited dimensions when cropped', () => {
      const zeroDimensions = createAsset(
        'zero-dims',
        2_000_000,
        { exifImageWidth: 0, exifImageHeight: 0 },
        { width: null, height: null },
      );
      const assetLevelDimensions = createAsset(
        'asset-dims',
        1_500_000,
        { exifImageWidth: 0, exifImageHeight: null },
        { width: 3024, height: 4032 },
      );

      expect(suggestDuplicate([zeroDimensions, assetLevelDimensions])?.id).toBe('asset-dims');
      expect(suggestDuplicate([assetLevelDimensions, zeroDimensions])?.id).toBe('asset-dims');

      const anotherZero = createAsset('zero-dims-2', 3_000_000, {}, { width: 0, height: 0 });
      expect(suggestDuplicate([zeroDimensions, anotherZero])?.id).toBe('zero-dims-2');

      const croppedEdited = createAsset(
        'cropped-edited',
        4_000_000,
        { exifImageWidth: 4032, exifImageHeight: 3024 },
        { width: 1200, height: 900, isEdited: true },
      );
      const uneditedFullRes = createAsset(
        'unedited-full-res',
        3_500_000,
        { exifImageWidth: 4032, exifImageHeight: 3024 },
        { width: 4032, height: 3024, isEdited: false },
      );

      expect(suggestDuplicate([croppedEdited, uneditedFullRes])?.id).toBe('unedited-full-res');
      expect(suggestDuplicate([uneditedFullRes, croppedEdited])?.id).toBe('unedited-full-res');
    });

    it('should prioritize higher EXIF count when resolutions are equal even if the metadata-stripped copy is larger', () => {
      const originalWithExif = createAsset(
        'original-with-exif',
        3_000_000,
        {
          exifImageWidth: 4032,
          exifImageHeight: 3024,
          make: 'Apple',
          model: 'iPhone',
          lensModel: 'Back camera 4mm f/1.8',
          fNumber: 1.8,
          focalLength: 4,
          iso: 50,
          exposureTime: '1/120',
          dateTimeOriginal: '2023-05-01T10:00:00.000Z',
        },
        { width: 4032, height: 3024 },
      );
      const largerStrippedCopy = createAsset(
        'larger-stripped-copy',
        3_100_000,
        {
          exifImageWidth: 4032,
          exifImageHeight: 3024,
        },
        { width: 4032, height: 3024 },
      );

      expect(suggestDuplicate([largerStrippedCopy, originalWithExif])?.id).toBe('original-with-exif');
      expect(suggestDuplicate([originalWithExif, largerStrippedCopy])?.id).toBe('original-with-exif');
    });

    it('should return asset with largest file size when resolution and EXIF count are equal', () => {
      const small = createAsset('small', 1000);
      const large = createAsset('large', 5000);
      const medium = createAsset('medium', 3000);

      expect(suggestDuplicate([small, large, medium])?.id).toBe('large');
      expect(suggestDuplicate([large, small, medium])?.id).toBe('large');
      expect(suggestDuplicate([medium, small, large])?.id).toBe('large');
    });

    it('should handle assets with no exifInfo (treat as 0 file size)', () => {
      const noExif = createAsset('no-exif');
      noExif.exifInfo = undefined;
      const withExif = createAsset('with-exif', 1000);

      expect(suggestDuplicate([noExif, withExif])?.id).toBe('with-exif');
      expect(suggestDuplicate([withExif, noExif])?.id).toBe('with-exif');
    });

    it('should handle assets with exifInfo but no fileSizeInByte', () => {
      const noFileSize = createAsset('no-file-size');
      noFileSize.exifInfo = ExifResponseSchema.parse({});
      const withFileSize = createAsset('with-file-size', 1000);

      expect(suggestDuplicate([noFileSize, withFileSize])?.id).toBe('with-file-size');
      expect(suggestDuplicate([withFileSize, noFileSize])?.id).toBe('with-file-size');
    });
  });

  describe('suggestDuplicateKeepAssetIds', () => {
    it('should return empty array for empty list', () => {
      expect(suggestDuplicateKeepAssetIds([])).toEqual([]);
    });

    it('should return array with single asset ID', () => {
      const asset = createAsset('asset-1', 1000);
      expect(suggestDuplicateKeepAssetIds([asset])).toEqual(['asset-1']);
    });

    it('should return array with best asset ID', () => {
      const small = createAsset('small', 1000);
      const large = createAsset('large', 5000);

      expect(suggestDuplicateKeepAssetIds([small, large])).toEqual(['large']);
    });
  });
});
