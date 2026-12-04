import { Kysely, sql } from 'kysely';
import { DB } from 'src/schema/index.js';
import { down, up } from 'src/schema/migrations/1797041968653-RemoveGeodataTables.js';
import { getKyselyDB } from 'test/utils.js';

let database: Kysely<DB>;

const geodataTables = async () => {
  const { rows } = await sql<{ name: string }>`
    SELECT tablename AS name FROM pg_tables
    WHERE schemaname = 'public' AND (tablename LIKE 'geodata_places%' OR tablename LIKE 'naturalearth_countries%')
    ORDER BY tablename
  `.execute(database);
  return rows.map(({ name }) => name);
};

const geodataIndexes = async () => {
  const { rows } = await sql<{ name: string }>`
    SELECT indexname AS name FROM pg_indexes WHERE tablename = 'geodata_places' ORDER BY indexname
  `.execute(database);
  return rows.map(({ name }) => name);
};

const geodataOverrides = async () => {
  const { rows } = await sql<{ name: string }>`
    SELECT name FROM migration_overrides WHERE name LIKE 'index_%geodata%' ORDER BY name
  `.execute(database);
  return rows.map(({ name }) => name);
};

const importState = async () => {
  const { rows } = await sql`SELECT value FROM system_metadata WHERE key = 'reverse-geocoding-state'`.execute(database);
  return rows;
};

const importGeoNames = async () => {
  await sql`
    INSERT INTO geodata_places (id, name, longitude, latitude, "countryCode", "modificationDate", "admin1Name")
    VALUES (2988507, 'Paris', 2.3488, 48.85341, 'FR', '2024-01-01', 'Île-de-France')
  `.execute(database);
  await sql`
    INSERT INTO naturalearth_countries (admin, admin_a3, type, coordinates)
    VALUES ('France', 'FRA', 'Country', '((0,0),(0,1),(1,1),(1,0))')
  `.execute(database);
  await sql`CREATE TABLE geodata_places_tmp (LIKE geodata_places INCLUDING ALL EXCLUDING INDEXES)`.execute(database);
  await sql`
    CREATE TABLE naturalearth_countries_tmp (LIKE naturalearth_countries INCLUDING ALL EXCLUDING INDEXES)
  `.execute(database);
  await sql`
    INSERT INTO system_metadata (key, value)
    VALUES ('reverse-geocoding-state', '{"lastUpdate":"2026-11-18T20:15:37+00:00","lastImportFileName":"cities500.txt"}')
  `.execute(database);
};

beforeEach(async () => {
  database = await getKyselyDB();
});

afterEach(async () => {
  await database.destroy();
});

describe('RemoveGeodataTables', () => {
  it('leaves a new database without the GeoNames tables, index overrides or import state', async () => {
    await expect(geodataTables()).resolves.toEqual([]);
    await expect(geodataOverrides()).resolves.toEqual([]);
    await expect(importState()).resolves.toEqual([]);
  });

  it('restores empty GeoNames tables for an older server to import into', async () => {
    await down(database);

    await expect(geodataTables()).resolves.toEqual(['geodata_places', 'naturalearth_countries']);
    await expect(geodataIndexes()).resolves.toEqual([
      'IDX_geodata_gist_earthcoord',
      'geodata_places_pkey',
      'idx_geodata_places_admin1_name',
      'idx_geodata_places_admin2_name',
      'idx_geodata_places_alternate_names',
      'idx_geodata_places_name',
    ]);
    await expect(geodataOverrides()).resolves.toEqual([
      'index_IDX_geodata_gist_earthcoord',
      'index_idx_geodata_places_admin1_name',
      'index_idx_geodata_places_admin2_name',
      'index_idx_geodata_places_alternate_names',
      'index_idx_geodata_places_name',
    ]);
    await expect(importState()).resolves.toEqual([]);
    await importGeoNames();
    const { rows } = await sql<{ name: string }>`
      SELECT name FROM geodata_places
      WHERE earth_box(ll_to_earth_public(48.85, 2.35), 25000) @> ll_to_earth_public(latitude, longitude)
        AND f_unaccent(name) %>> f_unaccent('paris')
    `.execute(database);
    expect(rows).toEqual([{ name: 'Paris' }]);
  });

  it('drops the imported GeoNames data, interrupted imports and the import state on upgrade', async () => {
    await down(database);
    await importGeoNames();

    await up(database);

    await expect(geodataTables()).resolves.toEqual([]);
    await expect(geodataOverrides()).resolves.toEqual([]);
    await expect(importState()).resolves.toEqual([]);
  });
});
