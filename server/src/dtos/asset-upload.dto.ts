import { createZodDto } from '@immich/nestjs-standard-schema/zod';
import { HttpException, HttpStatus, UnsupportedMediaTypeException } from '@nestjs/common';
import { DisplayString, parseDictionary, type Dictionary } from 'structured-headers';
import z from 'zod';
import { AssetVisibilitySchema, ImmichHeader } from 'src/enum.js';
import { isoDatetimeToDate } from 'src/validation.js';

const MIN_RUFH_INTEROP_VERSION = 6;
const MAX_RUFH_INTEROP_VERSION = 11;

enum Header {
  ContentEncoding = 'content-encoding',
  ContentLength = 'content-length',
  ContentType = 'content-type',
  InteropVersion = 'upload-draft-interop-version',
  ReprDigest = 'repr-digest',
  UploadComplete = 'upload-complete',
  UploadLength = 'upload-length',
  UploadOffset = 'upload-offset',
}

const UploadAssetDataSchema = z.object({
  fileCreatedAt: isoDatetimeToDate,
  fileModifiedAt: isoDatetimeToDate,
  originalFileName: z.string().min(1),
  isFavorite: z.boolean().optional(),
  visibility: AssetVisibilitySchema.optional(),
  livePhotoVideoId: z.uuidv4().optional(),
  iCloudId: z.string().min(1).optional(),
});

const structuredDictionary = z.string().transform((value, ctx) => {
  try {
    return parseDictionary(value);
  } catch {
    ctx.addIssue({ code: 'custom', message: 'must be a valid structured dictionary' });
    return z.NEVER;
  }
});

const assetData = structuredDictionary.pipe(
  z.preprocess((dict: Dictionary) => {
    const filename = dict.get('filename')?.[0];
    return {
      originalFileName: filename instanceof DisplayString ? filename.toString() : filename,
      fileCreatedAt: dict.get('file-created-at')?.[0],
      fileModifiedAt: dict.get('file-modified-at')?.[0],
      isFavorite: dict.get('is-favorite')?.[0],
      visibility: dict.get('visibility')?.[0]?.toString(),
      livePhotoVideoId: dict.get('live-photo-video-id')?.[0],
      iCloudId: dict.get('icloud-id')?.[0],
    };
  }, UploadAssetDataSchema),
);

const checksum = structuredDictionary.transform((dict, ctx) => {
  const value = dict.get('sha')?.[0];
  if (value instanceof ArrayBuffer && value.byteLength === 20) {
    return Buffer.from(value);
  }
  ctx.addIssue({ code: 'custom', message: `Invalid ${Header.ReprDigest} header` });
  return z.NEVER;
});

const sfItem = <T>(pattern: RegExp, parse: (value: string) => T) =>
  z.string().transform((field) => {
    const value = field.split(';', 1)[0];
    // need to treat invalid values as absent
    return pattern.test(value) ? parse(value) : undefined;
  });

const sfBoolean = sfItem(/^\?[01]$/, (value) => value === '?1').meta({ enum: ['?0', '?1'] });
const sfInteger = sfItem(/^\d{1,15}$/, Number).meta({ type: 'integer', minimum: 0 });

const interopVersion = sfInteger.meta({
  minimum: MIN_RUFH_INTEROP_VERSION,
  maximum: MAX_RUFH_INTEROP_VERSION,
  description:
    'Indicates the draft version of the RUFH protocol implemented by the client. Clients of the final RFC omit it.',
});

const uploadComplete = sfBoolean.describe('Structured boolean indicating whether this request completes the file.');

const uploadLength = sfInteger.optional();

const getContentLength = (headers: Record<string, unknown>) => {
  const value = headers[Header.ContentLength];
  if (value === undefined) {
    throw new HttpException(`${Header.ContentLength} is required`, HttpStatus.LENGTH_REQUIRED);
  }
  return Number(value);
};

const StartUploadSchema = z
  .looseObject({
    [Header.InteropVersion]: interopVersion.optional(),
    [ImmichHeader.AssetData]: assetData.meta({
      description: `RFC 9651 structured dictionary containing asset metadata with the following keys:
- file-created-at (string, required): ISO 8601 date string
- file-modified-at (string, required): ISO 8601 date string
- filename (string or display string, required): Original filename; non-ASCII names must be sent as a display string
- is-favorite (boolean, optional): Favorite status
- visibility (token, optional): timeline, archive, hidden or locked
- live-photo-video-id (string, optional): Live photo ID for assets from iOS devices
- icloud-id (string, optional): iCloud identifier for assets from iOS devices`,
      example: 'filename="photo.jpg", file-created-at="2024-01-01T00:00:00Z", file-modified-at="2024-01-01T00:00:00Z"',
    }),
    [Header.ReprDigest]: checksum.describe(
      'RFC 9651 structured dictionary containing an `sha` (bytesequence) checksum used to detect duplicate files and validate data integrity.',
    ),
    [Header.UploadLength]: uploadLength,
    [Header.UploadComplete]: uploadComplete.optional(),
  })
  .transform((headers) => {
    const contentLength = getContentLength(headers);
    const complete = headers[Header.UploadComplete];
    const version = headers[Header.InteropVersion];
    // treat a missing version as the final RFC; unsupported versions get a conventional upload (draft Appendix B)
    const isSupported =
      version === undefined || (version >= MIN_RUFH_INTEROP_VERSION && version <= MAX_RUFH_INTEROP_VERSION);
    // only offer resumption if the request includes Upload-Complete
    const isResumable = isSupported && complete !== undefined;
    const isComplete = !isSupported || (complete ?? true);
    return {
      contentLength,
      isResumable,
      version,
      assetData: headers[ImmichHeader.AssetData],
      checksum: headers[Header.ReprDigest],
      uploadLength: headers[Header.UploadLength] ?? (isComplete ? contentLength : undefined),
      isComplete,
    };
  })
  .meta({ id: 'StartUploadDto' });

export class StartUploadDto extends createZodDto(StartUploadSchema) {}

const ResumeUploadSchema = z
  .looseObject({
    [Header.UploadLength]: uploadLength,
    [Header.UploadOffset]: sfInteger
      .pipe(z.number())
      .describe(
        'Non-negative byte offset indicating the starting position of the data in the request body within the entire file.',
      ),
    [Header.UploadComplete]: uploadComplete.pipe(z.boolean()),
  })
  .transform((headers) => {
    const contentLength = getContentLength(headers);
    if (headers[Header.ContentEncoding] !== undefined) {
      throw new UnsupportedMediaTypeException(`${Header.ContentEncoding} is not allowed when appending`);
    }
    if (!/^application\/partial-upload\s*(;|$)/i.test(String(headers[Header.ContentType]))) {
      throw new UnsupportedMediaTypeException(
        `${Header.ContentType} must be application/partial-upload when appending`,
      );
    }

    return {
      contentLength,
      uploadLength: headers[Header.UploadLength],
      uploadOffset: headers[Header.UploadOffset],
      uploadComplete: headers[Header.UploadComplete],
    };
  })
  .meta({ id: 'ResumeUploadDto' });

export class ResumeUploadDto extends createZodDto(ResumeUploadSchema) {}
