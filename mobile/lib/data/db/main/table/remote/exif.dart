import 'package:drift/drift.dart' hide Query;
import 'package:immich_mobile/data/db/main/table/remote/asset.dart';
import 'package:immich_mobile/data/db/main/table/remote/exif.drift.dart';
import 'package:immich_mobile/data/db/util/datetime_clamp_type.dart';
import 'package:immich_mobile/data/db/util/defaults_mixin.dart';
import 'package:immich_mobile/domain/models/exif.model.dart' as domain;
import 'package:immich_mobile/infrastructure/utils/exif.converter.dart';

@TableIndex.sql('CREATE INDEX IF NOT EXISTS idx_lat_lng ON remote_exif_entity (latitude, longitude)')
@TableIndex.sql('''
CREATE INDEX IF NOT EXISTS idx_remote_exif_city
ON remote_exif_entity (city) WHERE city IS NOT NULL
''')
class RemoteExifEntity extends Table with DriftDefaultsMixin {
  const RemoteExifEntity();

  TextColumn get assetId => text().references(RemoteAssetEntity, #id, onDelete: KeyAction.cascade)();

  TextColumn get city => text().nullable()();

  TextColumn get state => text().nullable()();

  TextColumn get country => text().nullable()();

  DateTimeColumn get dateTimeOriginal => customType(clampedDateTime).nullable()();

  TextColumn get description => text().nullable()();

  IntColumn get height => integer().nullable()();

  IntColumn get width => integer().nullable()();

  TextColumn get exposureTime => text().nullable()();

  RealColumn get fNumber => real().nullable()();

  IntColumn get fileSize => integer().nullable()();

  RealColumn get focalLength => real().nullable()();

  RealColumn get latitude => real().nullable()();

  RealColumn get longitude => real().nullable()();

  IntColumn get iso => integer().nullable()();

  TextColumn get make => text().nullable()();

  TextColumn get model => text().nullable()();

  TextColumn get lens => text().nullable()();

  TextColumn get orientation => text().nullable()();

  TextColumn get timeZone => text().nullable()();

  IntColumn get rating => integer().nullable()();

  TextColumn get projectionType => text().nullable()();

  TextColumn get geocodeLicence => text().nullable()();

  TextColumn get geocodeDisplayName => text().nullable()();

  TextColumn get geocodeAddressLandmark => text().nullable()();

  TextColumn get geocodeAddressHouseNumber => text().nullable()();

  TextColumn get geocodeAddressRoad => text().nullable()();

  TextColumn get geocodeAddressCity => text().nullable()();

  TextColumn get geocodeAddressTown => text().nullable()();

  TextColumn get geocodeAddressVillage => text().nullable()();

  TextColumn get geocodeAddressHamlet => text().nullable()();

  TextColumn get geocodeAddressMunicipality => text().nullable()();

  TextColumn get geocodeAddressState => text().nullable()();

  TextColumn get geocodeAddressProvince => text().nullable()();

  TextColumn get geocodeAddressRegion => text().nullable()();

  TextColumn get geocodeAddressStateDistrict => text().nullable()();

  TextColumn get geocodeAddressCounty => text().nullable()();

  TextColumn get geocodeAddressDistrict => text().nullable()();

  TextColumn get geocodeAddressBorough => text().nullable()();

  TextColumn get geocodeAddressSuburb => text().nullable()();

  TextColumn get geocodeAddressQuarter => text().nullable()();

  TextColumn get geocodeAddressCityDistrict => text().nullable()();

  TextColumn get geocodeAddressNeighbourhood => text().nullable()();

  TextColumn get geocodeAddressCityBlock => text().nullable()();

  TextColumn get geocodeAddressLocality => text().nullable()();

  TextColumn get geocodeAddressIsolatedDwelling => text().nullable()();

  TextColumn get geocodeAddressFarm => text().nullable()();

  TextColumn get geocodeAddressSquare => text().nullable()();

  TextColumn get geocodeAddressPostcode => text().nullable()();

  TextColumn get geocodeAddressPostalCity => text().nullable()();

  TextColumn get geocodeAddressCountry => text().nullable()();

  TextColumn get geocodeAddressCountryCode => text().nullable()();

  BlobColumn get geocodePlaceNames => blob().map(geocodeTextListConverter).nullable()();

  BlobColumn get geocodePlaceCategories => blob().map(geocodeTextListConverter).nullable()();

  BlobColumn get geocodePlaceDistancesM => blob().map(geocodeDistanceListConverter).nullable()();

  TextColumn get geocodeWaterName => text().nullable()();

  TextColumn get geocodeWaterClass => text().nullable()();

  TextColumn get geocodeWaterType => text().nullable()();

  BoolColumn get geocodeWaterLandmark => boolean().nullable()();

  TextColumn get geocodeIslandName => text().nullable()();

  TextColumn get geocodeIslandClass => text().nullable()();

  TextColumn get geocodeIslandType => text().nullable()();

  BoolColumn get geocodeIslandLandmark => boolean().nullable()();

  TextColumn get geocodeCountryCode => text().nullable()();

  TextColumn get geocodeLandmark => text().nullable()();

  TextColumn get geocodeLandmarkSource => text().nullable()();

  TextColumn get geocodePreset => text().nullable()();

  TextColumn get geocodeSelection => text().nullable()();

  TextColumn get geocodeDatasetBuild => text().nullable()();

  IntColumn get geocodeDatasetVersion => integer().nullable()();

  @override
  Set<Column> get primaryKey => {assetId};
}

final JsonTypeConverter2<List<String>, Uint8List, Object?> geocodeTextListConverter = TypeConverter.jsonb(
  fromJson: (json) => (json! as List).cast<String>(),
);

final JsonTypeConverter2<List<double>, Uint8List, Object?> geocodeDistanceListConverter = TypeConverter.jsonb(
  fromJson: (json) => [for (final distance in json! as List) (distance as num).toDouble()],
);

extension RemoteExifEntityDataDomainEx on RemoteExifEntityData {
  domain.ExifInfo toDto() => domain.ExifInfo(
    fileSize: fileSize,
    dateTimeOriginal: dateTimeOriginal,
    rating: rating,
    width: width,
    height: height,
    timeZone: timeZone,
    make: make,
    model: model,
    iso: iso,
    city: city,
    state: state,
    country: country,
    landmark: geocodeLandmark,
    address: geocodeDisplayName,
    isGeocoded: geocodeDatasetBuild != null,
    description: description,
    orientation: orientation,
    latitude: latitude,
    longitude: longitude,
    f: fNumber,
    mm: focalLength,
    lens: lens,
    isFlipped: ExifDtoConverter.isOrientationFlipped(orientation),
    exposureSeconds: ExifDtoConverter.exposureTimeToSeconds(exposureTime),
  );
}
