import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "asset_video" ADD "timeBaseNum" integer NOT NULL DEFAULT 1;`.execute(db);
  await sql`ALTER TABLE "asset_video" ALTER COLUMN "timeBaseNum" DROP DEFAULT;`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "asset_video" DROP COLUMN "timeBaseNum";`.execute(db);
}
