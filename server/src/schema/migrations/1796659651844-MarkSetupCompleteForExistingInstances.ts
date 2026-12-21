import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    INSERT INTO "system_metadata" ("key", "value")
    SELECT 'setup', '{"isComplete":true}'::jsonb
    WHERE EXISTS (SELECT FROM "user")
    ON CONFLICT ("key") DO NOTHING
  `.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DELETE FROM "system_metadata" WHERE "key" = 'setup'`.execute(db);
}
