import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`CREATE TABLE "asset_ocr_model" (
  "assetId" uuid NOT NULL,
  "modelName" character varying NOT NULL,
  "optionsHash" character varying NOT NULL,
  "result" jsonb NOT NULL,
  CONSTRAINT "asset_ocr_model_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "asset" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT "asset_ocr_model_pkey" PRIMARY KEY ("assetId", "modelName")
);`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE "asset_ocr_model";`.execute(db);
}
