import {
  Check,
  Column,
  ForeignKeyColumn,
  Index,
  Int8,
  Table,
  Timestamp,
  UpdateDateColumn,
  type Generated,
} from '@immich/sql-tools';
import { LockableProperty } from 'src/database.js';
import { UpdateIdColumn, UpdatedAtTrigger } from 'src/decorators.js';
import { AssetTable } from 'src/schema/tables/asset.table.js';

@Table('asset_exif')
@Index({
  name: 'IDX_asset_exif_gist_earthcoord',
  using: 'gist',
  expression: 'll_to_earth_public(latitude, longitude)',
})
@Check({
  name: 'asset_exif_geocode_places_chk',
  expression: `num_nonnulls("geocodePlaceNames", "geocodePlaceCategories", "geocodePlaceDistancesM") = 0 OR (
    num_nonnulls("geocodePlaceNames", "geocodePlaceCategories", "geocodePlaceDistancesM") = 3 AND
    cardinality("geocodePlaceNames") <= 5 AND
    cardinality("geocodePlaceNames") = cardinality("geocodePlaceCategories") AND
    cardinality("geocodePlaceNames") = cardinality("geocodePlaceDistancesM") AND
    array_position("geocodePlaceNames", NULL) IS NULL AND
    array_position("geocodePlaceCategories", NULL) IS NULL AND
    array_position("geocodePlaceDistancesM", NULL) IS NULL)`,
})
@UpdatedAtTrigger('asset_exif_updatedAt')
export class AssetExifTable {
  @ForeignKeyColumn(() => AssetTable, { onDelete: 'CASCADE', primary: true })
  assetId!: string;

  @Column({ type: 'character varying', nullable: true })
  make!: string | null;

  @Column({ type: 'character varying', nullable: true })
  model!: string | null;

  @Column({ type: 'integer', nullable: true })
  exifImageWidth!: number | null;

  @Column({ type: 'integer', nullable: true })
  exifImageHeight!: number | null;

  @Column({ type: 'bigint', nullable: true })
  fileSizeInByte!: Int8 | null;

  @Column({ type: 'character varying', nullable: true })
  orientation!: string | null;

  @Column({ type: 'timestamp with time zone', nullable: true })
  dateTimeOriginal!: Timestamp | null;

  @Column({ type: 'timestamp with time zone', nullable: true })
  modifyDate!: Timestamp | null;

  @Column({ type: 'character varying', nullable: true })
  lensModel!: string | null;

  @Column({ type: 'double precision', nullable: true })
  fNumber!: number | null;

  @Column({ type: 'double precision', nullable: true })
  focalLength!: number | null;

  @Column({ type: 'integer', nullable: true })
  iso!: number | null;

  @Column({ type: 'double precision', nullable: true })
  latitude!: number | null;

  @Column({ type: 'double precision', nullable: true })
  longitude!: number | null;

  @Column({ type: 'character varying', nullable: true, index: true })
  city!: string | null;

  @Column({ type: 'character varying', nullable: true })
  state!: string | null;

  @Column({ type: 'character varying', nullable: true })
  country!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeLicence!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeDisplayName!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressLandmark!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressHouseNumber!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressRoad!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressCity!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressTown!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressVillage!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressHamlet!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressMunicipality!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressState!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressProvince!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressRegion!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressStateDistrict!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressCounty!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressDistrict!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressBorough!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressSuburb!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressQuarter!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressCityDistrict!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressNeighbourhood!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressCityBlock!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressLocality!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressIsolatedDwelling!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressFarm!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressSquare!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressPostcode!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressPostalCity!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressCountry!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeAddressCountryCode!: string | null;

  @Column({ type: 'text', array: true, nullable: true })
  geocodePlaceNames!: string[] | null;

  @Column({ type: 'text', array: true, nullable: true })
  geocodePlaceCategories!: string[] | null;

  @Column({ type: 'double precision', array: true, nullable: true })
  geocodePlaceDistancesM!: number[] | null;

  @Column({ type: 'text', nullable: true })
  geocodeWaterName!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeWaterClass!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeWaterType!: string | null;

  @Column({ type: 'boolean', nullable: true })
  geocodeWaterLandmark!: boolean | null;

  @Column({ type: 'text', nullable: true })
  geocodeIslandName!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeIslandClass!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeIslandType!: string | null;

  @Column({ type: 'boolean', nullable: true })
  geocodeIslandLandmark!: boolean | null;

  @Column({ type: 'text', nullable: true })
  geocodeCountryCode!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeLandmark!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeLandmarkSource!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodePreset!: string | null;

  @Column({ type: 'text', nullable: true })
  geocodeSelection!: string | null;

  @Column({ type: 'date', nullable: true })
  geocodeDatasetBuild!: Timestamp | null;

  @Column({ type: 'integer', nullable: true })
  geocodeDatasetVersion!: number | null;

  @Column({ type: 'text', default: '' })
  description!: Generated<string>; // or caption

  @Column({ type: 'double precision', nullable: true })
  fps!: number | null;

  @Column({ type: 'character varying', nullable: true })
  exposureTime!: string | null;

  @Column({ type: 'character varying', nullable: true, index: true })
  livePhotoCID!: string | null;

  @Column({ type: 'character varying', nullable: true })
  timeZone!: string | null;

  @Column({ type: 'character varying', nullable: true })
  projectionType!: string | null;

  @Column({ type: 'character varying', nullable: true })
  profileDescription!: string | null;

  @Column({ type: 'character varying', nullable: true })
  colorspace!: string | null;

  @Column({ type: 'integer', nullable: true })
  bitsPerSample!: number | null;

  @Column({ type: 'character varying', nullable: true, index: true })
  autoStackId!: string | null;

  @Column({ type: 'integer', nullable: true })
  rating!: number | null;

  @Column({ type: 'character varying', array: true, nullable: true })
  tags!: string[] | null;

  @UpdateDateColumn({ default: () => 'clock_timestamp()' })
  updatedAt!: Generated<Timestamp>;

  @UpdateIdColumn({ index: true })
  updateId!: Generated<string>;

  @Column({ type: 'character varying', array: true, nullable: true })
  lockedProperties!: Array<LockableProperty> | null;
}
