import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    INSERT INTO "system_metadata" ("key", "value")
    SELECT 'system-config', '{"machineLearning":{"clip":{"modelName":"ViT-B-32__openai"}}}'::jsonb
    WHERE EXISTS (SELECT FROM "user")
    ON CONFLICT ("key") DO UPDATE
    SET "value"['machineLearning']['clip']['modelName'] = '"ViT-B-32__openai"'
    WHERE "system_metadata"."value"['machineLearning']['clip']['modelName'] IS NULL
  `.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`
    UPDATE "system_metadata"
    SET "value" = "value" #- '{machineLearning,clip,modelName}'
    WHERE "key" = 'system-config'
    AND "value"['machineLearning']['clip']['modelName'] = '"ViT-B-32__openai"'
  `.execute(db);
}
