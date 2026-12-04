import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE IF EXISTS "geodata_places_tmp";`.execute(db);
  await sql`DROP TABLE IF EXISTS "naturalearth_countries_tmp";`.execute(db);
  await sql`DROP TABLE IF EXISTS "geodata_places";`.execute(db);
  await sql`DROP TABLE IF EXISTS "naturalearth_countries";`.execute(db);
  await sql`DELETE FROM "system_metadata" WHERE "key" = 'reverse-geocoding-state';`.execute(db);
  await sql`DELETE FROM "migration_overrides" WHERE "name" = 'index_IDX_geodata_gist_earthcoord';`.execute(db);
  await sql`DELETE FROM "migration_overrides" WHERE "name" = 'index_idx_geodata_places_name';`.execute(db);
  await sql`DELETE FROM "migration_overrides" WHERE "name" = 'index_idx_geodata_places_admin2_name';`.execute(db);
  await sql`DELETE FROM "migration_overrides" WHERE "name" = 'index_idx_geodata_places_admin1_name';`.execute(db);
  await sql`DELETE FROM "migration_overrides" WHERE "name" = 'index_idx_geodata_places_alternate_names';`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`CREATE TABLE "geodata_places" ("id" integer NOT NULL, "name" character varying(200) NOT NULL, "longitude" double precision NOT NULL, "latitude" double precision NOT NULL, "countryCode" character(2) NOT NULL, "admin1Code" character varying(20), "admin2Code" character varying(80), "modificationDate" date NOT NULL, "admin1Name" character varying, "admin2Name" character varying, "alternateNames" character varying, CONSTRAINT "geodata_places_pkey" PRIMARY KEY ("id"));`.execute(db);
  await sql`CREATE TABLE "naturalearth_countries" ("id" integer NOT NULL GENERATED ALWAYS AS IDENTITY, "admin" character varying(50) NOT NULL, "admin_a3" character varying(3) NOT NULL, "type" character varying(50) NOT NULL, "coordinates" polygon NOT NULL, CONSTRAINT "naturalearth_countries_pkey" PRIMARY KEY ("id") WITH (FILLFACTOR = 100));`.execute(db);
  await sql`CREATE INDEX "IDX_geodata_gist_earthcoord" ON "geodata_places" (ll_to_earth_public(latitude, longitude));`.execute(db);
  await sql`CREATE INDEX "idx_geodata_places_name" ON "geodata_places" USING gin (f_unaccent("name") gin_trgm_ops);`.execute(db);
  await sql`CREATE INDEX "idx_geodata_places_admin2_name" ON "geodata_places" USING gin (f_unaccent("admin2Name") gin_trgm_ops);`.execute(db);
  await sql`CREATE INDEX "idx_geodata_places_admin1_name" ON "geodata_places" USING gin (f_unaccent("admin1Name") gin_trgm_ops);`.execute(db);
  await sql`CREATE INDEX "idx_geodata_places_alternate_names" ON "geodata_places" USING gin (f_unaccent("alternateNames") gin_trgm_ops);`.execute(db);
  await sql`INSERT INTO "migration_overrides" ("name", "value") VALUES ('index_IDX_geodata_gist_earthcoord', '{"sql":"CREATE INDEX \\"IDX_geodata_gist_earthcoord\\" ON \\"geodata_places\\" (ll_to_earth_public(latitude, longitude));","name":"IDX_geodata_gist_earthcoord","type":"index"}'::jsonb);`.execute(db);
  await sql`INSERT INTO "migration_overrides" ("name", "value") VALUES ('index_idx_geodata_places_name', '{"sql":"CREATE INDEX \\"idx_geodata_places_name\\" ON \\"geodata_places\\" USING gin (f_unaccent(\\"name\\") gin_trgm_ops);","name":"idx_geodata_places_name","type":"index"}'::jsonb);`.execute(db);
  await sql`INSERT INTO "migration_overrides" ("name", "value") VALUES ('index_idx_geodata_places_admin2_name', '{"sql":"CREATE INDEX \\"idx_geodata_places_admin2_name\\" ON \\"geodata_places\\" USING gin (f_unaccent(\\"admin2Name\\") gin_trgm_ops);","name":"idx_geodata_places_admin2_name","type":"index"}'::jsonb);`.execute(db);
  await sql`INSERT INTO "migration_overrides" ("name", "value") VALUES ('index_idx_geodata_places_admin1_name', '{"sql":"CREATE INDEX \\"idx_geodata_places_admin1_name\\" ON \\"geodata_places\\" USING gin (f_unaccent(\\"admin1Name\\") gin_trgm_ops);","name":"idx_geodata_places_admin1_name","type":"index"}'::jsonb);`.execute(db);
  await sql`INSERT INTO "migration_overrides" ("name", "value") VALUES ('index_idx_geodata_places_alternate_names', '{"sql":"CREATE INDEX \\"idx_geodata_places_alternate_names\\" ON \\"geodata_places\\" USING gin (f_unaccent(\\"alternateNames\\") gin_trgm_ops);","name":"idx_geodata_places_alternate_names","type":"index"}'::jsonb);`.execute(db);
}
