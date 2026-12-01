import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE "album_user" ADD COLUMN "smartAlbumManaged" boolean NOT NULL DEFAULT false;`.execute(db);
  await sql`ALTER TABLE "smart_album_rule" ADD COLUMN "updateId" uuid NOT NULL DEFAULT immich_uuid_v7();`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE "smart_album_rule" DROP COLUMN "updateId";`.execute(db);
  await sql`ALTER TABLE "album_user" DROP COLUMN "smartAlbumManaged";`.execute(db);
}
