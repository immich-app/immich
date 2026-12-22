import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "session" ADD "assetId" uuid;`.execute(db);
  await sql`CREATE INDEX "session_assetId_idx" ON "session" ("assetId");`.execute(db);
  await sql`ALTER TABLE "session" ADD CONSTRAINT "session_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "asset" ("id") ON UPDATE CASCADE ON DELETE CASCADE;`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "session" DROP CONSTRAINT "session_assetId_fkey";`.execute(db);
  await sql`DROP INDEX "session_assetId_idx";`.execute(db);
  await sql`ALTER TABLE "session" DROP COLUMN "assetId";`.execute(db);
}
