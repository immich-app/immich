import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`UPDATE "shared_link" SET "description" = NULL WHERE "description" = '';`.execute(db);
  await sql`UPDATE "shared_link" SET "password" = NULL WHERE "password" = '';`.execute(db);
}

export async function down(): Promise<void> {}
