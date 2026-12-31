import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`UPDATE "api_key" SET "permissions" = array_remove("permissions", 'asset.replace')`.execute(db);
}

export async function down(): Promise<void> {}
