import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "user" DISABLE TRIGGER "user_updatedAt";`.execute(db);
  await sql`UPDATE "user" SET "password" = NULL WHERE "password" = '';`.execute(db);
  await sql`ALTER TABLE "user" ENABLE TRIGGER "user_updatedAt";`.execute(db);
}

export async function down(): Promise<void> {}
