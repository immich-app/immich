import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`CREATE OR REPLACE FUNCTION asset_ocr_set_is_pending_reset()
  RETURNS TRIGGER
  LANGUAGE PLPGSQL
  AS $$
    BEGIN
      INSERT INTO session_sync_checkpoint ("sessionId", "type", "ack", "isPendingReset")
      SELECT "id", 'AssetOcrV1', 'AssetOcrV1|00000000-0000-0000-0000-000000000000', true
      FROM session
      FOR KEY SHARE SKIP LOCKED
      ON CONFLICT ("sessionId", "type") DO UPDATE SET "isPendingReset" = true;
      RETURN NULL;
    END
  $$;`.execute(db);
  await sql`UPDATE "migration_overrides" SET "value" = '{"type":"function","name":"asset_ocr_set_is_pending_reset","sql":"CREATE OR REPLACE FUNCTION asset_ocr_set_is_pending_reset()\\n  RETURNS TRIGGER\\n  LANGUAGE PLPGSQL\\n  AS $$\\n    BEGIN\\n      INSERT INTO session_sync_checkpoint (\\"sessionId\\", \\"type\\", \\"ack\\", \\"isPendingReset\\")\\n      SELECT \\"id\\", ''AssetOcrV1'', ''AssetOcrV1|00000000-0000-0000-0000-000000000000'', true\\n      FROM session\\n      FOR KEY SHARE SKIP LOCKED\\n      ON CONFLICT (\\"sessionId\\", \\"type\\") DO UPDATE SET \\"isPendingReset\\" = true;\\n      RETURN NULL;\\n    END\\n  $$;"}'::jsonb WHERE "name" = 'function_asset_ocr_set_is_pending_reset';`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`CREATE OR REPLACE FUNCTION asset_ocr_set_is_pending_reset()
  RETURNS TRIGGER
  LANGUAGE PLPGSQL
  AS $$
    BEGIN
      UPDATE session_sync_checkpoint
      SET "isPendingReset" = true
      WHERE type = 'AssetOcrV1';
      RETURN NULL;
    END
  $$;`.execute(db);
  await sql`UPDATE "migration_overrides" SET "value" = '{"type":"function","name":"asset_ocr_set_is_pending_reset","sql":"CREATE OR REPLACE FUNCTION asset_ocr_set_is_pending_reset()\\n  RETURNS TRIGGER\\n  LANGUAGE PLPGSQL\\n  AS $$\\n    BEGIN\\n      UPDATE session_sync_checkpoint\\n      SET \\"isPendingReset\\" = true\\n      WHERE type = ''AssetOcrV1'';\\n      RETURN NULL;\\n    END\\n  $$;"}'::jsonb WHERE "name" = 'function_asset_ocr_set_is_pending_reset';`.execute(db);
}
