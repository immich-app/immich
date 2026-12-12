import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "asset_exif" ADD "geocodeLicence" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeDisplayName" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressLandmark" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressHouseNumber" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressRoad" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressCity" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressTown" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressVillage" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressHamlet" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressMunicipality" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressState" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressProvince" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressRegion" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressStateDistrict" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressCounty" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressDistrict" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressBorough" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressSuburb" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressQuarter" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressCityDistrict" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressNeighbourhood" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressCityBlock" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressLocality" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressIsolatedDwelling" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressFarm" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressSquare" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressPostcode" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressPostalCity" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressCountry" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeAddressCountryCode" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodePlaceNames" text[];`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodePlaceCategories" text[];`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodePlaceDistancesM" double precision[];`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeWaterName" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeWaterClass" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeWaterType" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeWaterLandmark" boolean;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeIslandName" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeIslandClass" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeIslandType" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeIslandLandmark" boolean;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeCountryCode" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeLandmark" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeLandmarkSource" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodePreset" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeSelection" text;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeDatasetBuild" date;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD "geocodeDatasetVersion" integer;`.execute(db);
  await sql`ALTER TABLE "asset_exif" ADD CONSTRAINT "asset_exif_geocode_places_chk" CHECK (num_nonnulls("geocodePlaceNames", "geocodePlaceCategories", "geocodePlaceDistancesM") = 0 OR (
    num_nonnulls("geocodePlaceNames", "geocodePlaceCategories", "geocodePlaceDistancesM") = 3 AND
    cardinality("geocodePlaceNames") <= 5 AND
    cardinality("geocodePlaceNames") = cardinality("geocodePlaceCategories") AND
    cardinality("geocodePlaceNames") = cardinality("geocodePlaceDistancesM") AND
    array_position("geocodePlaceNames", NULL) IS NULL AND
    array_position("geocodePlaceCategories", NULL) IS NULL AND
    array_position("geocodePlaceDistancesM", NULL) IS NULL));`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE "asset_exif" DROP CONSTRAINT "asset_exif_geocode_places_chk";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeLicence";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeDisplayName";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressLandmark";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressHouseNumber";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressRoad";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressCity";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressTown";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressVillage";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressHamlet";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressMunicipality";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressState";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressProvince";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressRegion";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressStateDistrict";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressCounty";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressDistrict";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressBorough";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressSuburb";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressQuarter";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressCityDistrict";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressNeighbourhood";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressCityBlock";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressLocality";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressIsolatedDwelling";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressFarm";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressSquare";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressPostcode";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressPostalCity";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressCountry";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeAddressCountryCode";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodePlaceNames";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodePlaceCategories";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodePlaceDistancesM";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeWaterName";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeWaterClass";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeWaterType";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeWaterLandmark";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeIslandName";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeIslandClass";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeIslandType";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeIslandLandmark";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeCountryCode";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeLandmark";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeLandmarkSource";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodePreset";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeSelection";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeDatasetBuild";`.execute(db);
  await sql`ALTER TABLE "asset_exif" DROP COLUMN "geocodeDatasetVersion";`.execute(db);
}
