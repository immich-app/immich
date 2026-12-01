import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`CREATE TABLE "smart_album_rule" (
  "albumId" uuid NOT NULL,
  "startDate" timestamp with time zone,
  "endDate" timestamp with time zone,
  "ownerIds" uuid[] NOT NULL DEFAULT '{}',
  "createdAt" timestamp with time zone NOT NULL DEFAULT now(),
  "updatedAt" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "smart_album_rule_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "album" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "smart_album_rule_pkey" PRIMARY KEY ("albumId")
);`.execute(db);
  await sql`CREATE OR REPLACE TRIGGER "smart_album_rule_updatedAt"
  BEFORE UPDATE ON "smart_album_rule"
  FOR EACH ROW
  EXECUTE FUNCTION updated_at();`.execute(db);
  await sql`INSERT INTO "migration_overrides" ("name", "value") VALUES ('trigger_smart_album_rule_updatedAt', '{"type":"trigger","name":"smart_album_rule_updatedAt","sql":"CREATE OR REPLACE TRIGGER \\"smart_album_rule_updatedAt\\"\\n  BEFORE UPDATE ON \\"smart_album_rule\\"\\n  FOR EACH ROW\\n  EXECUTE FUNCTION updated_at();"}'::jsonb);`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TRIGGER "smart_album_rule_updatedAt" ON "smart_album_rule";`.execute(db);
  await sql`DELETE FROM "migration_overrides" WHERE "name" = 'trigger_smart_album_rule_updatedAt';`.execute(db);
  await sql`DROP TABLE "smart_album_rule";`.execute(db);
}
