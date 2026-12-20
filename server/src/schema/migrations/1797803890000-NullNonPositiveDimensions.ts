import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`UPDATE "asset" SET "width" = NULL WHERE "width" <= 0`.execute(db);
  await sql`UPDATE "asset" SET "height" = NULL WHERE "height" <= 0`.execute(db);
  await sql`UPDATE "asset_exif" SET "exifImageWidth" = NULL WHERE "exifImageWidth" <= 0`.execute(db);
  await sql`UPDATE "asset_exif" SET "exifImageHeight" = NULL WHERE "exifImageHeight" <= 0`.execute(db);
}

export async function down(): Promise<void> {}
