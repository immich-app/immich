import { AssetResponseDto } from 'src/dtos/asset-response.dto.js';

/**
Counts all truthy values in the exifInfo object.
This matches the client implementation in web/src/lib/utils/exif-utils.ts

@param asset Asset with optional exifInfo
@returns Count of truthy EXIF values
*/
export const getExifCount = (asset: AssetResponseDto): number => {
  return Object.values(asset.exifInfo ?? {}).filter(Boolean).length;
};

const getResolution = (asset: AssetResponseDto): number => {
  const assetWidth = asset.width ?? 0;
  const assetHeight = asset.height ?? 0;
  if (asset.isEdited && assetWidth > 0 && assetHeight > 0) {
    return assetWidth * assetHeight;
  }

  const exifWidth = asset.exifInfo?.exifImageWidth ?? 0;
  const exifHeight = asset.exifInfo?.exifImageHeight ?? 0;
  if (exifWidth > 0 && exifHeight > 0) {
    return exifWidth * exifHeight;
  }

  if (assetWidth > 0 && assetHeight > 0) {
    return assetWidth * assetHeight;
  }

  return 0;
};

/**
Suggests the best duplicate asset to keep from a list of duplicates.

The best asset is determined by the following criteria:
 1. Highest image resolution (width * height)
 2. Largest count of EXIF data
 3. Largest image file size in bytes (as tie-breaker)

@param assets List of duplicate assets
@returns The best asset to keep, or undefined if empty list
*/
export const suggestDuplicate = (assets: AssetResponseDto[]): AssetResponseDto | undefined => {
  if (assets.length === 0) {
    return undefined;
  }

  return assets
    .toSorted(
      (a, b) =>
        getResolution(a) - getResolution(b) ||
        getExifCount(a) - getExifCount(b) ||
        (a.exifInfo?.fileSizeInByte ?? 0) - (b.exifInfo?.fileSizeInByte ?? 0),
    )
    .at(-1);
};

/**
Suggests the best duplicate asset IDs to keep from a list of duplicates.
Returns an array with a single asset ID (the best candidate), or empty if no assets.

@param assets List of duplicate assets
@returns Array of suggested asset IDs to keep (0 or 1 element)
*/
export const suggestDuplicateKeepAssetIds = (assets: AssetResponseDto[]): string[] => {
  const suggested = suggestDuplicate(assets);
  return suggested ? [suggested.id] : [];
};
