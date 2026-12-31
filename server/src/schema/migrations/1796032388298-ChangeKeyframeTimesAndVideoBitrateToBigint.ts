import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "asset_video" ALTER COLUMN "bitrate" TYPE bigint;`.execute(db);
  await sql`
    ALTER TABLE "asset_keyframe"
    ALTER COLUMN "pts" TYPE bigint[],
    ALTER COLUMN "accDuration" TYPE bigint[],
    ALTER COLUMN "ownDuration" TYPE bigint[],
    ALTER COLUMN "totalDuration" TYPE bigint;
  `.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`
    ALTER TABLE "asset_keyframe"
    ALTER COLUMN "pts" TYPE integer[],
    ALTER COLUMN "accDuration" TYPE integer[],
    ALTER COLUMN "ownDuration" TYPE integer[],
    ALTER COLUMN "totalDuration" TYPE integer;
  `.execute(db);
  await sql`ALTER TABLE "asset_video" ALTER COLUMN "bitrate" TYPE integer;`.execute(db);
}
