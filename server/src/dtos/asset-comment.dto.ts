import { createZodDto } from '@immich/nestjs-standard-schema/zod';
import z from 'zod';
import { User } from 'src/database.js';
import { UserResponseSchema, mapUser } from 'src/dtos/user.dto.js';
import type { MaybeDehydrated } from 'src/types.js';
import { isoDatetimeToDate } from 'src/validation.js';

export const ASSET_COMMENT_MAX_LENGTH = 10_000;

export class AssetCommentCreateDto extends createZodDto(
  z
    .object({
      comment: z.string().trim().min(1).max(ASSET_COMMENT_MAX_LENGTH).describe('Comment text'),
    })
    .meta({ id: 'AssetCommentCreateDto' }),
) {}

export class AssetCommentParamDto extends createZodDto({
  id: z.uuidv4().describe('Asset ID'),
  commentId: z.uuid().describe('Comment ID'),
}) {}

export class AssetCommentResponseDto extends createZodDto(
  z
    .object({
      id: z.uuid().describe('Comment ID'),
      assetId: z.uuidv4().describe('Asset ID'),
      createdAt: isoDatetimeToDate.describe('Creation date'),
      comment: z.string().describe('Comment text'),
      user: UserResponseSchema,
    })
    .meta({ id: 'AssetCommentResponseDto' }),
) {}

type AssetCommentRow = {
  id: string;
  assetId: string;
  comment: string;
  createdAt: Date | string;
  user: MaybeDehydrated<User>;
};

export const mapAssetComment = (row: AssetCommentRow): AssetCommentResponseDto => ({
  id: row.id,
  assetId: row.assetId,
  createdAt: new Date(row.createdAt),
  comment: row.comment,
  user: mapUser(row.user),
});
