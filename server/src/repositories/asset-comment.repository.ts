import { Injectable } from '@nestjs/common';
import { sql, type Kysely, type NotNull } from 'kysely';
import { jsonObjectFrom } from 'kysely/helpers/postgres';
import { InjectKysely } from 'nestjs-kysely';
import { columns } from 'src/database.js';
import { DB } from 'src/schema/index.js';
import { asUuid } from 'src/utils/database.js';

@Injectable()
export class AssetCommentRepository {
  constructor(@InjectKysely() private db: Kysely<DB>) {}

  async createTable() {
    await sql`CREATE TABLE IF NOT EXISTS "fork_asset_comment" (
      "id" uuid NOT NULL DEFAULT immich_uuid_v7(),
      "assetId" uuid NOT NULL,
      "userId" uuid NOT NULL,
      "comment" text NOT NULL,
      "createdAt" timestamp with time zone NOT NULL DEFAULT now(),
      CONSTRAINT "fork_asset_comment_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "fork_asset_comment_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "asset" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
      CONSTRAINT "fork_asset_comment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user" ("id") ON UPDATE CASCADE ON DELETE CASCADE
    )`.execute(this.db);
    await sql`CREATE INDEX IF NOT EXISTS "fork_asset_comment_assetId_createdAt_idx" ON "fork_asset_comment" ("assetId", "createdAt")`.execute(
      this.db,
    );
    await sql`CREATE INDEX IF NOT EXISTS "fork_asset_comment_userId_idx" ON "fork_asset_comment" ("userId")`.execute(this.db);
  }

  getByAssetId(assetId: string) {
    return this.db
      .selectFrom('fork_asset_comment')
      .innerJoin('user', (join) => join.onRef('user.id', '=', 'fork_asset_comment.userId').on('user.deletedAt', 'is', null))
      .select(['fork_asset_comment.id', 'fork_asset_comment.assetId', 'fork_asset_comment.comment', 'fork_asset_comment.createdAt'])
      .select((eb) =>
        jsonObjectFrom(eb.selectFrom('user as u').whereRef('u.id', '=', 'fork_asset_comment.userId').select(columns.user))
          .$notNull()
          .as('user'),
      )
      .where('fork_asset_comment.assetId', '=', asUuid(assetId))
      .orderBy('fork_asset_comment.createdAt', 'asc')
      .orderBy('fork_asset_comment.id', 'asc')
      .execute();
  }

  get(id: string) {
    return this.db
      .selectFrom('fork_asset_comment')
      .innerJoin('asset', 'asset.id', 'fork_asset_comment.assetId')
      .select(['fork_asset_comment.id', 'fork_asset_comment.assetId', 'fork_asset_comment.userId', 'asset.ownerId as assetOwnerId'])
      .where('fork_asset_comment.id', '=', asUuid(id))
      .executeTakeFirst();
  }

  async getAssetOwnerId(assetId: string) {
    const row = await this.db
      .selectFrom('asset')
      .select('ownerId')
      .where('id', '=', asUuid(assetId))
      .executeTakeFirst();
    return row?.ownerId;
  }

  create(values: { assetId: string; userId: string; comment: string }) {
    return this.db
      .insertInto('fork_asset_comment')
      .values(values)
      .returning(['id', 'assetId', 'comment', 'createdAt'])
      .returning((eb) =>
        jsonObjectFrom(eb.selectFrom('user').whereRef('user.id', '=', 'fork_asset_comment.userId').select(columns.user)).as(
          'user',
        ),
      )
      .$narrowType<{ user: NotNull }>()
      .executeTakeFirstOrThrow();
  }

  async delete(id: string) {
    await this.db.deleteFrom('fork_asset_comment').where('id', '=', asUuid(id)).execute();
  }
}
