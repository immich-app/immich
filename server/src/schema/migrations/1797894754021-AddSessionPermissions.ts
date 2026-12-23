import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "session" ADD "permissions" character varying[] NOT NULL DEFAULT ARRAY['all'];`.execute(db);
  await sql`ALTER TABLE "session" ALTER COLUMN "permissions" DROP DEFAULT;`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "session" DROP COLUMN "permissions";`.execute(db);
}
