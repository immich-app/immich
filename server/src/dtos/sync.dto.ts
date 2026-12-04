import { createZodDto } from '@immich/nestjs-standard-schema/zod';
import z from 'zod';
import { ExtraModel } from 'src/decorators.js';
import { AssetEditActionSchema } from 'src/dtos/editing.dto.js';
import {
  AlbumUserRoleSchema,
  AssetOrderSchema,
  AssetTypeSchema,
  AssetVisibilitySchema,
  MemoryTypeSchema,
  SyncEntityType,
  SyncEntityTypeSchema,
  SyncRequestTypeSchema,
  UserAvatarColorSchema,
  UserMetadataKeySchema,
} from 'src/enum.js';
import { isoDatetimeToDate } from 'src/validation.js';

const SyncUserV1Schema = z
  .object({
    id: z.uuidv4().describe('User ID'),
    name: z.string().describe('User name'),
    email: z.string().describe('User email'),
    avatarColor: UserAvatarColorSchema.nullish(),
    deletedAt: isoDatetimeToDate.nullable().describe('User deleted at'),
    hasProfileImage: z.boolean().describe('User has profile image'),
    profileChangedAt: isoDatetimeToDate.describe('User profile changed at'),
  })
  .meta({ id: 'SyncUserV1' });

const SyncAuthUserV1Schema = SyncUserV1Schema.merge(
  z.object({
    isAdmin: z.boolean().describe('User is admin'),
    pinCode: z.string().nullable().describe('User pin code'),
    oauthId: z.string().describe('User OAuth ID'),
    storageLabel: z.string().nullable().describe('User storage label'),
    quotaSizeInBytes: z.int().nullable().describe('Quota size in bytes'),
    quotaUsageInBytes: z.int().describe('Quota usage in bytes'),
  }),
).meta({ id: 'SyncAuthUserV1' });

const SyncAuthUserV2Schema = SyncAuthUserV1Schema.extend({
  oauthId: z.string().nullable().describe('User OAuth ID'),
}).meta({ id: 'SyncAuthUserV2' });

@ExtraModel()
class SyncUserV1 extends createZodDto(SyncUserV1Schema) {}

@ExtraModel()
class SyncAuthUserV1 extends createZodDto(SyncAuthUserV1Schema) {}

@ExtraModel()
class SyncAuthUserV2 extends createZodDto(SyncAuthUserV2Schema) {}

@ExtraModel()
class SyncUserDeleteV1 extends createZodDto({ userId: z.uuidv4().describe('User ID') }) {}

@ExtraModel()
class SyncPartnerV1 extends createZodDto({
  sharedById: z.uuidv4().describe('Shared by ID'),
  sharedWithId: z.uuidv4().describe('Shared with ID'),
  inTimeline: z.boolean().describe('In timeline'),
}) {}

@ExtraModel()
class SyncPartnerDeleteV1 extends createZodDto({
  sharedById: z.uuidv4().describe('Shared by ID'),
  sharedWithId: z.uuidv4().describe('Shared with ID'),
}) {}

@ExtraModel()
export class SyncAssetV1 extends createZodDto({
  id: z.uuidv4().describe('Asset ID'),
  ownerId: z.uuidv4().describe('Owner ID'),
  originalFileName: z.string().describe('Original file name'),
  thumbhash: z.string().nullable().describe('Thumbhash'),
  checksum: z.string().describe('Checksum'),
  fileCreatedAt: isoDatetimeToDate.nullable().describe('File created at'),
  fileModifiedAt: isoDatetimeToDate.nullable().describe('File modified at'),
  createdAt: isoDatetimeToDate.nullable().describe('Uploaded to Immich at'),
  localDateTime: isoDatetimeToDate.nullable().describe('Local date time'),
  duration: z.string().nullable().describe('Duration'),
  type: AssetTypeSchema,
  deletedAt: isoDatetimeToDate.nullable().describe('Deleted at'),
  isFavorite: z.boolean().describe('Is favorite'),
  visibility: AssetVisibilitySchema,
  livePhotoVideoId: z.string().nullable().describe('Live photo video ID'),
  stackId: z.string().nullable().describe('Stack ID'),
  libraryId: z.string().nullable().describe('Library ID'),
  width: z.int().nullable().describe('Asset width'),
  height: z.int().nullable().describe('Asset height'),
  isEdited: z.boolean().describe('Is edited'),
}) {}

@ExtraModel()
export class SyncAssetV2 extends createZodDto({
  id: z.uuidv4().describe('Asset ID'),
  ownerId: z.uuidv4().describe('Owner ID'),
  originalFileName: z.string().describe('Original file name'),
  thumbhash: z.string().nullable().describe('Thumbhash'),
  checksum: z.string().describe('Checksum'),
  fileCreatedAt: isoDatetimeToDate.nullable().describe('File created at'),
  fileModifiedAt: isoDatetimeToDate.nullable().describe('File modified at'),
  createdAt: isoDatetimeToDate.nullable().describe('Uploaded to Immich at'),
  localDateTime: isoDatetimeToDate.nullable().describe('Local date time'),
  duration: z.int32().min(0).nullable().describe('Duration'),
  type: AssetTypeSchema,
  deletedAt: isoDatetimeToDate.nullable().describe('Deleted at'),
  isFavorite: z.boolean().describe('Is favorite'),
  visibility: AssetVisibilitySchema,
  livePhotoVideoId: z.string().nullable().describe('Live photo video ID'),
  stackId: z.string().nullable().describe('Stack ID'),
  libraryId: z.string().nullable().describe('Library ID'),
  width: z.int().nullable().describe('Asset width'),
  height: z.int().nullable().describe('Asset height'),
  isEdited: z.boolean().describe('Is edited'),
}) {}

@ExtraModel()
class SyncAssetDeleteV1 extends createZodDto({ assetId: z.uuidv4().describe('Asset ID') }) {}

@ExtraModel()
export class SyncAssetExifV1 extends createZodDto({
  assetId: z.uuidv4().describe('Asset ID'),
  description: z.string().nullable().describe('Description'),
  exifImageWidth: z.int().nullable().describe('Exif image width'),
  exifImageHeight: z.int().nullable().describe('Exif image height'),
  fileSizeInByte: z.int().nullable().describe('File size in byte'),
  orientation: z.string().nullable().describe('Orientation'),
  dateTimeOriginal: isoDatetimeToDate.nullable().describe('Date time original'),
  modifyDate: isoDatetimeToDate.nullable().describe('Modify date'),
  timeZone: z.string().nullable().describe('Time zone'),
  latitude: z.number().meta({ format: 'double' }).nullable().describe('Latitude'),
  longitude: z.number().meta({ format: 'double' }).nullable().describe('Longitude'),
  projectionType: z.string().nullable().describe('Projection type'),
  city: z.string().nullable().describe('City'),
  state: z.string().nullable().describe('State'),
  country: z.string().nullable().describe('Country'),
  make: z.string().nullable().describe('Make'),
  model: z.string().nullable().describe('Model'),
  lensModel: z.string().nullable().describe('Lens model'),
  fNumber: z.number().meta({ format: 'double' }).nullable().describe('F number'),
  focalLength: z.number().meta({ format: 'double' }).nullable().describe('Focal length'),
  iso: z.int().nullable().describe('ISO'),
  exposureTime: z.string().nullable().describe('Exposure time'),
  profileDescription: z.string().nullable().describe('Profile description'),
  rating: z.int().nullable().describe('Rating'),
  fps: z.number().meta({ format: 'double' }).nullable().describe('FPS'),
  geocodeLicence: z.string().nullish().describe('Geocoder answer licence'),
  geocodeDisplayName: z.string().nullish().describe('Geocoder full display address'),
  geocodeAddressLandmark: z.string().nullish().describe('Geocoder address landmark'),
  geocodeAddressHouseNumber: z.string().nullish().describe('Geocoder address house number'),
  geocodeAddressRoad: z.string().nullish().describe('Geocoder address road'),
  geocodeAddressCity: z.string().nullish().describe('Geocoder address city'),
  geocodeAddressTown: z.string().nullish().describe('Geocoder address town'),
  geocodeAddressVillage: z.string().nullish().describe('Geocoder address village'),
  geocodeAddressHamlet: z.string().nullish().describe('Geocoder address hamlet'),
  geocodeAddressMunicipality: z.string().nullish().describe('Geocoder address municipality'),
  geocodeAddressState: z.string().nullish().describe('Geocoder address state'),
  geocodeAddressProvince: z.string().nullish().describe('Geocoder address province'),
  geocodeAddressRegion: z.string().nullish().describe('Geocoder address region'),
  geocodeAddressStateDistrict: z.string().nullish().describe('Geocoder address state district'),
  geocodeAddressCounty: z.string().nullish().describe('Geocoder address county'),
  geocodeAddressDistrict: z.string().nullish().describe('Geocoder address district'),
  geocodeAddressBorough: z.string().nullish().describe('Geocoder address borough'),
  geocodeAddressSuburb: z.string().nullish().describe('Geocoder address suburb'),
  geocodeAddressQuarter: z.string().nullish().describe('Geocoder address quarter'),
  geocodeAddressCityDistrict: z.string().nullish().describe('Geocoder address city district'),
  geocodeAddressNeighbourhood: z.string().nullish().describe('Geocoder address neighbourhood'),
  geocodeAddressCityBlock: z.string().nullish().describe('Geocoder address city block'),
  geocodeAddressLocality: z.string().nullish().describe('Geocoder address locality'),
  geocodeAddressIsolatedDwelling: z.string().nullish().describe('Geocoder address isolated dwelling'),
  geocodeAddressFarm: z.string().nullish().describe('Geocoder address farm'),
  geocodeAddressSquare: z.string().nullish().describe('Geocoder address square'),
  geocodeAddressPostcode: z.string().nullish().describe('Geocoder address postcode'),
  geocodeAddressPostalCity: z.string().nullish().describe('Geocoder address postal city'),
  geocodeAddressCountry: z.string().nullish().describe('Geocoder address country as answered'),
  geocodeAddressCountryCode: z.string().nullish().describe('Geocoder address country code as answered'),
  geocodePlaceNames: z.array(z.string()).nullish().describe('Names of nearby places, in answer order'),
  geocodePlaceCategories: z.array(z.string()).nullish().describe('Categories of nearby places, in answer order'),
  geocodePlaceDistancesM: z
    .array(z.number().meta({ format: 'double' }))
    .nullish()
    .describe('Distances of nearby places in metres, in answer order'),
  geocodeWaterName: z.string().nullish().describe('Name of the water feature containing the point'),
  geocodeWaterClass: z.string().nullish().describe('OpenStreetMap key of the water feature'),
  geocodeWaterType: z.string().nullish().describe('OpenStreetMap value of the water feature'),
  geocodeWaterLandmark: z.boolean().nullish().describe('Whether the water feature can name the location'),
  geocodeIslandName: z.string().nullish().describe('Name of the island containing the point'),
  geocodeIslandClass: z.string().nullish().describe('OpenStreetMap key of the island'),
  geocodeIslandType: z.string().nullish().describe('OpenStreetMap value of the island'),
  geocodeIslandLandmark: z.boolean().nullish().describe('Whether the island can name the location'),
  geocodeCountryCode: z.string().nullish().describe('Display country code (ISO 3166-1 alpha-2)'),
  geocodeLandmark: z.string().nullish().describe('Landmark on the location line'),
  geocodeLandmarkSource: z.string().nullish().describe('Source of the landmark: poi, water or island'),
  geocodePreset: z.string().nullish().describe('Preset of the answering dataset'),
  geocodeSelection: z.string().nullish().describe('Fingerprint of the answering dataset selection'),
  geocodeDatasetBuild: z.iso.date().nullish().describe('Publication date of the answering dataset'),
  geocodeDatasetVersion: z.int().nullish().describe('Build version of the answering dataset'),
}) {}

@ExtraModel()
class SyncAssetMetadataV1 extends createZodDto({
  assetId: z.uuidv4().describe('Asset ID'),
  key: z.string().describe('Key'),
  value: z.record(z.string(), z.unknown()).describe('Value'),
}) {}

@ExtraModel()
class SyncAssetMetadataDeleteV1 extends createZodDto({
  assetId: z.uuidv4().describe('Asset ID'),
  key: z.string().describe('Key'),
}) {}

@ExtraModel()
export class SyncAssetEditV1 extends createZodDto({
  id: z.uuidv4().describe('Edit ID'),
  assetId: z.uuidv4().describe('Asset ID'),
  action: AssetEditActionSchema,
  parameters: z.record(z.string(), z.unknown()).describe('Edit parameters'),
  sequence: z.int().describe('Edit sequence'),
}) {}

@ExtraModel()
class SyncAssetEditDeleteV1 extends createZodDto({ editId: z.uuidv4().describe('Edit ID') }) {}

@ExtraModel()
class SyncAlbumDeleteV1 extends createZodDto({ albumId: z.uuidv4().describe('Album ID') }) {}

@ExtraModel()
class SyncAlbumUserDeleteV1 extends createZodDto({
  albumId: z.uuidv4().describe('Album ID'),
  userId: z.uuidv4().describe('User ID'),
}) {}

@ExtraModel()
class SyncAlbumUserV1 extends createZodDto({
  albumId: z.uuidv4().describe('Album ID'),
  userId: z.uuidv4().describe('User ID'),
  role: AlbumUserRoleSchema,
}) {}

@ExtraModel()
class SyncAlbumV1 extends createZodDto({
  id: z.uuidv4().describe('Album ID'),
  ownerId: z.uuidv4().describe('Owner ID'),
  name: z.string().describe('Album name'),
  description: z.string().describe('Album description'),
  createdAt: isoDatetimeToDate.describe('Created at'),
  updatedAt: isoDatetimeToDate.describe('Updated at'),
  thumbnailAssetId: z.string().nullable().describe('Thumbnail asset ID'),
  isActivityEnabled: z.boolean().describe('Is activity enabled'),
  order: AssetOrderSchema,
}) {}

@ExtraModel()
class SyncAlbumV2 extends createZodDto({
  id: z.uuidv4().describe('Album ID'),
  name: z.string().describe('Album name'),
  description: z.string().describe('Album description'),
  createdAt: isoDatetimeToDate.describe('Created at'),
  updatedAt: isoDatetimeToDate.describe('Updated at'),
  thumbnailAssetId: z.string().nullable().describe('Thumbnail asset ID'),
  isActivityEnabled: z.boolean().describe('Is activity enabled'),
  order: AssetOrderSchema,
}) {}

@ExtraModel()
class SyncAlbumV3 extends createZodDto({
  id: z.uuidv4().describe('Album ID'),
  name: z.string().describe('Album name'),
  description: z.string().describe('Album description'),
  createdAt: isoDatetimeToDate.describe('Created at'),
  updatedAt: isoDatetimeToDate.describe('Updated at'),
  thumbnailAssetId: z.string().nullable().describe('Thumbnail asset ID'),
  isActivityEnabled: z.boolean().describe('Is activity enabled'),
  order: AssetOrderSchema,
  isPinned: z.boolean().describe('Is album pinned'),
}) {}

export function syncAlbumV3ToV2(albumV3: SyncAlbumV3): SyncAlbumV2 {
  return {
    createdAt: albumV3.createdAt,
    description: albumV3.description,
    id: albumV3.id,
    isActivityEnabled: albumV3.isActivityEnabled,
    name: albumV3.name,
    order: albumV3.order,
    thumbnailAssetId: albumV3.thumbnailAssetId,
    updatedAt: albumV3.updatedAt,
  };
}

@ExtraModel()
class SyncAlbumToAssetV1 extends createZodDto({
  albumId: z.uuidv4().describe('Album ID'),
  assetId: z.uuidv4().describe('Asset ID'),
}) {}

@ExtraModel()
class SyncAlbumToAssetDeleteV1 extends createZodDto({
  albumId: z.uuidv4().describe('Album ID'),
  assetId: z.uuidv4().describe('Asset ID'),
}) {}

const SyncMemoryV1Schema = z
  .object({
    id: z.uuidv4().describe('Memory ID'),
    createdAt: isoDatetimeToDate.describe('Created at'),
    updatedAt: isoDatetimeToDate.describe('Updated at'),
    deletedAt: isoDatetimeToDate.nullable().describe('Deleted at'),
    ownerId: z.uuidv4().describe('Owner ID'),
    type: MemoryTypeSchema.extract(['OnThisDay']).meta({ id: 'MemoryTypeV1' }),
    data: z.record(z.string(), z.unknown()).describe('Data'),
    isSaved: z.boolean().describe('Is saved'),
    memoryAt: isoDatetimeToDate.describe('Memory at'),
    seenAt: isoDatetimeToDate.nullable().describe('Seen at'),
    showAt: isoDatetimeToDate.nullable().describe('Show at'),
    hideAt: isoDatetimeToDate.nullable().describe('Hide at'),
  })
  .meta({ id: 'SyncMemoryV1' });

const SyncMemoryV2Schema = SyncMemoryV1Schema.extend({
  type: MemoryTypeSchema,
}).meta({ id: 'SyncMemoryV2' });

const SyncAssetFaceV1Schema = z
  .object({
    id: z.uuidv4().describe('Asset face ID'),
    assetId: z.uuidv4().describe('Asset ID'),
    personId: z.string().nullable().describe('Person ID'),
    imageWidth: z.int().describe('Image width'),
    imageHeight: z.int().describe('Image height'),
    boundingBoxX1: z.int().describe('Bounding box X1'),
    boundingBoxY1: z.int().describe('Bounding box Y1'),
    boundingBoxX2: z.int().describe('Bounding box X2'),
    boundingBoxY2: z.int().describe('Bounding box Y2'),
    sourceType: z.string().describe('Source type'),
  })
  .meta({ id: 'SyncAssetFaceV1' });

// same shape as V2, but scoped to the whole cluster group instead of the user's own assets
const SyncAssetFaceV3Schema = SyncAssetFaceV1Schema.extend({
  deletedAt: isoDatetimeToDate.nullable().describe('Face deleted at'),
  isVisible: z.boolean().describe('Is the face visible in the asset'),
}).meta({ id: 'SyncAssetFaceV3' });

const SyncPendingResetV1Schema = z
  .object({ type: SyncRequestTypeSchema.describe('Sync request type to reset') })
  .meta({ id: 'SyncPendingResetV1' });

@ExtraModel()
class SyncMemoryV1 extends createZodDto(SyncMemoryV1Schema) {}

@ExtraModel()
class SyncMemoryV2 extends createZodDto(SyncMemoryV2Schema) {}

@ExtraModel()
class SyncMemoryDeleteV1 extends createZodDto({ memoryId: z.uuidv4().describe('Memory ID') }) {}

@ExtraModel()
class SyncMemoryAssetV1 extends createZodDto({
  memoryId: z.uuidv4().describe('Memory ID'),
  assetId: z.uuidv4().describe('Asset ID'),
}) {}

@ExtraModel()
class SyncMemoryAssetDeleteV1 extends createZodDto({
  memoryId: z.uuidv4().describe('Memory ID'),
  assetId: z.uuidv4().describe('Asset ID'),
}) {}

@ExtraModel()
class SyncAssetOcrV1 extends createZodDto({
  id: z.uuidv4().describe('OCR entry ID'),
  assetId: z.uuidv4().describe('Asset ID'),

  x1: z.number().meta({ format: 'double' }).describe('Top-left X coordinate (normalized 0–1)'),
  y1: z.number().meta({ format: 'double' }).describe('Top-left Y coordinate (normalized 0–1)'),
  x2: z.number().meta({ format: 'double' }).describe('Top-right X coordinate (normalized 0–1)'),
  y2: z.number().meta({ format: 'double' }).describe('Top-right Y coordinate (normalized 0–1)'),
  x3: z.number().meta({ format: 'double' }).describe('Bottom-right X coordinate (normalized 0–1)'),
  y3: z.number().meta({ format: 'double' }).describe('Bottom-right Y coordinate (normalized 0–1)'),
  x4: z.number().meta({ format: 'double' }).describe('Bottom-left X coordinate (normalized 0–1)'),
  y4: z.number().meta({ format: 'double' }).describe('Bottom-left Y coordinate (normalized 0–1)'),

  boxScore: z.number().meta({ format: 'double' }).describe('Confidence score of the bounding box'),
  textScore: z.number().meta({ format: 'double' }).describe('Confidence score of the recognized text'),
  text: z.string().describe('Recognized text content'),
  isVisible: z.boolean().describe('Whether the OCR entry is visible'),
}) {}

@ExtraModel()
class SyncAssetOcrDeleteV1 extends createZodDto({
  id: z.string().describe('Audit row ID of the deleted OCR entry'),
  assetId: z.string().describe('Original asset ID of the deleted OCR entry'),
  deletedAt: isoDatetimeToDate.describe('Timestamp when the OCR entry was deleted'),
}) {}

@ExtraModel()
class SyncStackV1 extends createZodDto({
  id: z.uuidv4().describe('Stack ID'),
  createdAt: isoDatetimeToDate.describe('Created at'),
  updatedAt: isoDatetimeToDate.describe('Updated at'),
  primaryAssetId: z.uuidv4().describe('Primary asset ID'),
  ownerId: z.uuidv4().describe('Owner ID'),
}) {}

@ExtraModel()
class SyncStackDeleteV1 extends createZodDto({ stackId: z.uuidv4().describe('Stack ID') }) {}

@ExtraModel()
class SyncPersonV1 extends createZodDto({
  id: z.uuidv4().describe('Person ID'),
  createdAt: isoDatetimeToDate.describe('Created at'),
  updatedAt: isoDatetimeToDate.describe('Updated at'),
  ownerId: z.uuidv4().describe('Owner ID'),
  name: z.string().describe('Person name'),
  birthDate: isoDatetimeToDate.nullable().describe('Birth date'),
  isHidden: z.boolean().describe('Is hidden'),
  isFavorite: z.boolean().describe('Is favorite'),
  color: z.string().nullable().describe('Color'),
  faceAssetId: z.string().nullable().describe('Face asset ID'),
}) {}

@ExtraModel()
class SyncPersonDeleteV1 extends createZodDto({ personId: z.uuidv4().describe('Person ID') }) {}

@ExtraModel()
class SyncAssetFaceV1 extends createZodDto(SyncAssetFaceV1Schema) {}

@ExtraModel()
class SyncAssetFaceV3 extends createZodDto(SyncAssetFaceV3Schema) {}

@ExtraModel()
class SyncAssetFaceDeleteV1 extends createZodDto({ assetFaceId: z.uuidv4().describe('Asset face ID') }) {}

@ExtraModel()
class SyncUserMetadataV1 extends createZodDto({
  userId: z.uuidv4().describe('User ID'),
  key: UserMetadataKeySchema,
  value: z.record(z.string(), z.unknown()).describe('User metadata value'),
}) {}

@ExtraModel()
class SyncUserMetadataDeleteV1 extends createZodDto({
  userId: z.uuidv4().describe('User ID'),
  key: UserMetadataKeySchema,
}) {}

@ExtraModel()
class SyncAckV1 extends createZodDto({}) {}

@ExtraModel()
class SyncResetV1 extends createZodDto({}) {}

@ExtraModel()
class SyncCompleteV1 extends createZodDto({}) {}

@ExtraModel()
class SyncPendingResetV1 extends createZodDto(SyncPendingResetV1Schema) {}

export type SyncItem = {
  [SyncEntityType.AuthUserV1]: SyncAuthUserV1;
  [SyncEntityType.AuthUserV2]: SyncAuthUserV2;
  [SyncEntityType.UserV1]: SyncUserV1;
  [SyncEntityType.UserDeleteV1]: SyncUserDeleteV1;
  [SyncEntityType.PartnerV1]: SyncPartnerV1;
  [SyncEntityType.PartnerDeleteV1]: SyncPartnerDeleteV1;
  [SyncEntityType.AssetV2]: SyncAssetV2;
  [SyncEntityType.AssetDeleteV1]: SyncAssetDeleteV1;
  [SyncEntityType.AssetMetadataV1]: SyncAssetMetadataV1;
  [SyncEntityType.AssetMetadataDeleteV1]: SyncAssetMetadataDeleteV1;
  [SyncEntityType.AssetExifV1]: SyncAssetExifV1;
  [SyncEntityType.AssetOcrV1]: SyncAssetOcrV1;
  [SyncEntityType.AssetOcrDeleteV1]: SyncAssetOcrDeleteV1;
  [SyncEntityType.AssetEditV1]: SyncAssetEditV1;
  [SyncEntityType.AssetEditDeleteV1]: SyncAssetEditDeleteV1;
  [SyncEntityType.PartnerAssetV2]: SyncAssetV2;
  [SyncEntityType.PartnerAssetBackfillV2]: SyncAssetV2;
  [SyncEntityType.PartnerAssetDeleteV1]: SyncAssetDeleteV1;
  [SyncEntityType.PartnerAssetExifV1]: SyncAssetExifV1;
  [SyncEntityType.PartnerAssetExifBackfillV1]: SyncAssetExifV1;
  [SyncEntityType.AlbumV1]: SyncAlbumV1;
  [SyncEntityType.AlbumV2]: SyncAlbumV2;
  [SyncEntityType.AlbumV3]: SyncAlbumV3;
  [SyncEntityType.AlbumDeleteV1]: SyncAlbumDeleteV1;
  [SyncEntityType.AlbumUserV1]: SyncAlbumUserV1;
  [SyncEntityType.AlbumUserBackfillV1]: SyncAlbumUserV1;
  [SyncEntityType.AlbumUserDeleteV1]: SyncAlbumUserDeleteV1;
  [SyncEntityType.AlbumAssetCreateV2]: SyncAssetV2;
  [SyncEntityType.AlbumAssetUpdateV2]: SyncAssetV2;
  [SyncEntityType.AlbumAssetBackfillV2]: SyncAssetV2;
  [SyncEntityType.AlbumAssetExifCreateV1]: SyncAssetExifV1;
  [SyncEntityType.AlbumAssetExifUpdateV1]: SyncAssetExifV1;
  [SyncEntityType.AlbumAssetExifBackfillV1]: SyncAssetExifV1;
  [SyncEntityType.AlbumToAssetV1]: SyncAlbumToAssetV1;
  [SyncEntityType.AlbumToAssetBackfillV1]: SyncAlbumToAssetV1;
  [SyncEntityType.AlbumToAssetDeleteV1]: SyncAlbumToAssetDeleteV1;
  [SyncEntityType.MemoryV1]: SyncMemoryV1;
  [SyncEntityType.MemoryV2]: SyncMemoryV2;
  [SyncEntityType.MemoryDeleteV1]: SyncMemoryDeleteV1;
  [SyncEntityType.MemoryToAssetV1]: SyncMemoryAssetV1;
  [SyncEntityType.MemoryToAssetV2]: SyncMemoryAssetV1;
  [SyncEntityType.MemoryToAssetDeleteV1]: SyncMemoryAssetDeleteV1;
  [SyncEntityType.StackV1]: SyncStackV1;
  [SyncEntityType.StackDeleteV1]: SyncStackDeleteV1;
  [SyncEntityType.PartnerStackBackfillV1]: SyncStackV1;
  [SyncEntityType.PartnerStackDeleteV1]: SyncStackDeleteV1;
  [SyncEntityType.PartnerStackV1]: SyncStackV1;
  [SyncEntityType.PersonV1]: SyncPersonV1;
  [SyncEntityType.PersonDeleteV1]: SyncPersonDeleteV1;
  [SyncEntityType.AssetFaceV1]: SyncAssetFaceV1;
  [SyncEntityType.AssetFaceV2]: SyncAssetFaceV3;
  [SyncEntityType.AssetFaceV3]: SyncAssetFaceV3;
  [SyncEntityType.AssetFaceDeleteV1]: SyncAssetFaceDeleteV1;
  [SyncEntityType.UserMetadataV1]: SyncUserMetadataV1;
  [SyncEntityType.UserMetadataDeleteV1]: SyncUserMetadataDeleteV1;
  [SyncEntityType.SyncAckV1]: SyncAckV1;
  [SyncEntityType.SyncCompleteV1]: SyncCompleteV1;
  [SyncEntityType.SyncResetV1]: SyncResetV1;
  [SyncEntityType.SyncPendingResetV1]: SyncPendingResetV1;
};

export class SyncStreamDto extends createZodDto({
  types: z.array(SyncRequestTypeSchema).describe('Sync request types'),
  reset: z.boolean().optional().describe('Reset sync state'),
}) {}

export class SyncAckDto extends createZodDto({
  type: SyncEntityTypeSchema,
  ack: z.string().describe('Acknowledgment ID'),
}) {}

export class SyncAckSetDto extends createZodDto({
  acks: z.array(z.string()).max(1000).describe('Acknowledgment IDs (max 1000)'),
}) {}

export class SyncAckDeleteDto extends createZodDto({
  types: z.array(SyncEntityTypeSchema).optional().describe('Sync entity types to delete acks for'),
}) {}
