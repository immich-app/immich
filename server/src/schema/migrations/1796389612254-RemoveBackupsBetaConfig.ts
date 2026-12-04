import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    UPDATE "system_metadata"
    SET "value" = "value" #- '{backup,beta}'
    WHERE "key" = 'system-config'
  `.execute(db);
}

export async function down(): Promise<void> {}
