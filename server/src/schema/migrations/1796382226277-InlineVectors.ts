import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "smart_search" SET (toast_tuple_target = 8160)`.execute(db);
  await sql`ALTER TABLE "face_search" SET (toast_tuple_target = 8160)`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "smart_search" RESET (toast_tuple_target)`.execute(db);
  await sql`ALTER TABLE "face_search" RESET (toast_tuple_target)`.execute(db);
}
