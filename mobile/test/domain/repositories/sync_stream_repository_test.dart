import 'dart:convert';

import 'package:drift/drift.dart' as drift;
import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/data/db/main/table/local/album.drift.dart';
import 'package:immich_mobile/data/db/main/table/remote/album.drift.dart';
import 'package:immich_mobile/data/db/main/table/remote/asset.drift.dart';
import 'package:immich_mobile/data/db/main/table/remote/exif.drift.dart';
import 'package:immich_mobile/domain/models/album/album.model.dart';
import 'package:immich_mobile/domain/models/album/local_album.model.dart';
import 'package:immich_mobile/infrastructure/repositories/sync_stream.repository.dart';
import 'package:immich_mobile/utils/datetime_helpers.dart';
import 'package:openapi/api.dart';

SyncUserV1 _createUser({String id = 'user-1'}) {
  return SyncUserV1(
    id: id,
    name: 'Test User',
    email: 'test@test.com',
    deletedAt: null,
    avatarColor: const Optional.absent(),
    hasProfileImage: false,
    profileChangedAt: DateTime(2024, 1, 1),
  );
}

SyncAssetV1 _createAsset({
  required String id,
  required String checksum,
  required String fileName,
  int? width,
  int? height,
  String? libraryId,
  bool isFavorite = false,
  DateTime? localDateTime,
  bool withoutDates = false,
}) {
  return SyncAssetV1(
    id: id,
    checksum: checksum,
    originalFileName: fileName,
    type: AssetTypeEnum.IMAGE,
    ownerId: 'user-1',
    isFavorite: isFavorite,
    fileCreatedAt: withoutDates ? null : DateTime(2024, 1, 1),
    fileModifiedAt: DateTime(2024, 1, 1),
    createdAt: DateTime(2024, 1, 1),
    localDateTime: withoutDates ? null : localDateTime ?? DateTime(2024, 1, 1),
    visibility: AssetVisibility.timeline,
    width: width,
    height: height,
    deletedAt: null,
    duration: null,
    libraryId: libraryId,
    livePhotoVideoId: null,
    stackId: null,
    thumbhash: null,
    isEdited: false,
  );
}

SyncAssetV2 _createAssetV2({
  required String id,
  required String checksum,
  required String fileName,
  DateTime? localDateTime,
  bool withoutDates = false,
}) {
  return SyncAssetV2(
    id: id,
    checksum: checksum,
    originalFileName: fileName,
    type: AssetTypeEnum.IMAGE,
    ownerId: 'user-1',
    isFavorite: false,
    fileCreatedAt: withoutDates ? null : DateTime(2024, 1, 1),
    fileModifiedAt: DateTime(2024, 1, 1),
    createdAt: DateTime(2024, 1, 1),
    localDateTime: withoutDates ? null : localDateTime ?? DateTime(2024, 1, 1),
    visibility: AssetVisibility.timeline,
    width: null,
    height: null,
    deletedAt: null,
    duration: 0,
    libraryId: null,
    livePhotoVideoId: null,
    stackId: null,
    thumbhash: null,
    isEdited: false,
  );
}

SyncAssetExifV1 _createExif({
  required String assetId,
  required int width,
  required int height,
  required String orientation,
}) {
  return SyncAssetExifV1(
    assetId: assetId,
    exifImageWidth: width,
    exifImageHeight: height,
    orientation: orientation,
    city: null,
    country: null,
    dateTimeOriginal: null,
    description: null,
    exposureTime: null,
    fNumber: null,
    fileSizeInByte: null,
    focalLength: null,
    fps: null,
    iso: null,
    latitude: null,
    lensModel: null,
    longitude: null,
    make: null,
    model: null,
    modifyDate: null,
    profileDescription: null,
    projectionType: null,
    rating: null,
    state: null,
    timeZone: null,
  );
}

const _geocode = <String, Object?>{
  'geocodeLicence': 'Data © OpenStreetMap contributors, ODbL 1.0',
  'geocodeDisplayName': 'Big Ben, Bridge Street, Westminster, London',
  'geocodeAddressRoad': 'Bridge Street',
  'geocodeAddressCity': 'London',
  'geocodeAddressCountryCode': 'gb',
  'geocodePlaceNames': ['Big Ben', 'Palace of Westminster'],
  'geocodePlaceCategories': ['tower', 'castle'],
  'geocodePlaceDistancesM': [3, 41.5],
  'geocodeWaterName': 'River Thames',
  'geocodeWaterClass': 'natural',
  'geocodeWaterType': 'water',
  'geocodeWaterLandmark': false,
  'geocodeIslandLandmark': null,
  'geocodeCountryCode': 'GB',
  'geocodeLandmark': 'Big Ben',
  'geocodeLandmarkSource': 'poi',
  'geocodePreset': 'cities',
  'geocodeSelection': 'selection',
  'geocodeDatasetBuild': '2026-12-02',
  'geocodeDatasetVersion': 3,
};

SyncAssetExifV1 _createGeocodedExif(String assetId, Map<String, Object?> geocode) {
  final exif = _createExif(assetId: assetId, width: 4, height: 3, orientation: '1').toJson();
  return SyncAssetExifV1.fromJson(jsonDecode(jsonEncode({...exif, 'city': 'London', ...geocode})))!;
}

void main() {
  late Drift db;
  late SyncStreamRepository sut;

  setUp(() async {
    db = Drift(drift.DatabaseConnection(NativeDatabase.memory(), closeStreamsSynchronously: true));
    sut = SyncStreamRepository(db);
  });

  tearDown(() async {
    await db.close();
  });

  group('SyncStreamRepository - Dimension swapping based on orientation', () {
    test('swaps dimensions for asset with rotated orientation', () async {
      final flippedOrientations = ['5', '6', '7', '8', '90', '-90'];

      for (final orientation in flippedOrientations) {
        final assetId = 'asset-$orientation-degrees';

        await sut.updateUsersV1([_createUser()]);

        final asset = _createAsset(
          id: assetId,
          checksum: 'checksum-$orientation',
          fileName: 'rotated_$orientation.jpg',
        );
        await sut.updateAssetsV1([asset]);

        final exif = _createExif(
          assetId: assetId,
          width: 1920,
          height: 1080,
          orientation: orientation, // EXIF orientation value for 90 degrees CW
        );
        await sut.updateAssetsExifV1([exif]);

        final query = db.remoteAssetEntity.select()..where((tbl) => tbl.id.equals(assetId));
        final result = await query.getSingle();

        expect(result.width, equals(1080));
        expect(result.height, equals(1920));
      }
    });

    test('does not swap dimensions for asset with normal orientation', () async {
      final nonFlippedOrientations = ['1', '2', '3', '4'];
      for (final orientation in nonFlippedOrientations) {
        final assetId = 'asset-$orientation-degrees';

        await sut.updateUsersV1([_createUser()]);

        final asset = _createAsset(id: assetId, checksum: 'checksum-$orientation', fileName: 'normal_$orientation.jpg');
        await sut.updateAssetsV1([asset]);

        final exif = _createExif(
          assetId: assetId,
          width: 1920,
          height: 1080,
          orientation: orientation, // EXIF orientation value for normal
        );
        await sut.updateAssetsExifV1([exif]);

        final query = db.remoteAssetEntity.select()..where((tbl) => tbl.id.equals(assetId));
        final result = await query.getSingle();

        expect(result.width, equals(1920));
        expect(result.height, equals(1080));
      }
    });

    test('does not update dimensions if asset already has width and height', () async {
      const assetId = 'asset-with-dimensions';
      const existingWidth = 1920;
      const existingHeight = 1080;
      const exifWidth = 3840;
      const exifHeight = 2160;

      await sut.updateUsersV1([_createUser()]);

      final asset = _createAsset(
        id: assetId,
        checksum: 'checksum-with-dims',
        fileName: 'with_dimensions.jpg',
        width: existingWidth,
        height: existingHeight,
      );
      await sut.updateAssetsV1([asset]);

      final exif = _createExif(assetId: assetId, width: exifWidth, height: exifHeight, orientation: '6');
      await sut.updateAssetsExifV1([exif]);

      // Verify the asset still has original dimensions (not updated from EXIF)
      final query = db.remoteAssetEntity.select()..where((tbl) => tbl.id.equals(assetId));
      final result = await query.getSingle();

      expect(result.width, equals(existingWidth), reason: 'Width should remain as originally set');
      expect(result.height, equals(existingHeight), reason: 'Height should remain as originally set');
    });
  });

  group('SyncStreamRepository - geocoder exif fields', () {
    const assetId = 'asset-geocoded';

    Future<RemoteExifEntityData> storedExif() =>
        (db.remoteExifEntity.select()..where((row) => row.assetId.equals(assetId))).getSingle();

    setUp(() async {
      await sut.updateUsersV1([_createUser()]);
      await sut.updateAssetsV1([_createAsset(id: assetId, checksum: 'checksum-geocoded', fileName: 'geocoded.jpg')]);
    });

    test('stores a synced geocoder answer', () async {
      await sut.updateAssetsExifV1([_createGeocodedExif(assetId, _geocode)]);

      final exif = await storedExif();
      expect(exif.geocodeLicence, 'Data © OpenStreetMap contributors, ODbL 1.0');
      expect(exif.geocodeDisplayName, 'Big Ben, Bridge Street, Westminster, London');
      expect(exif.geocodeAddressRoad, 'Bridge Street');
      expect(exif.geocodeAddressHouseNumber, isNull);
      expect(exif.geocodePlaceNames, ['Big Ben', 'Palace of Westminster']);
      expect(exif.geocodePlaceCategories, ['tower', 'castle']);
      expect(exif.geocodePlaceDistancesM, [3.0, 41.5]);
      expect(exif.geocodeWaterName, 'River Thames');
      expect(exif.geocodeWaterLandmark, isFalse);
      expect(exif.geocodeIslandLandmark, isNull);
      expect(exif.geocodeCountryCode, 'GB');
      expect(exif.geocodeLandmark, 'Big Ben');
      expect(exif.geocodeLandmarkSource, 'poi');
      expect(exif.geocodePreset, 'cities');
      expect(exif.geocodeDatasetBuild, '2026-12-02');
      expect(exif.geocodeDatasetVersion, 3);
    });

    test('clears a stored answer when the server sends explicit nulls', () async {
      await sut.updateAssetsExifV1([_createGeocodedExif(assetId, _geocode)]);
      await sut.updateAssetsExifV1([
        _createGeocodedExif(assetId, {for (final key in _geocode.keys) key: null}),
      ]);

      final exif = await storedExif();
      expect(exif.geocodeLicence, isNull);
      expect(exif.geocodeDisplayName, isNull);
      expect(exif.geocodePlaceNames, isNull);
      expect(exif.geocodePlaceDistancesM, isNull);
      expect(exif.geocodeWaterLandmark, isNull);
      expect(exif.geocodeLandmark, isNull);
      expect(exif.geocodeDatasetBuild, isNull);
      expect(exif.geocodeDatasetVersion, isNull);
    });

    test('keeps a stored answer when the payload omits the geocoder fields', () async {
      await sut.updateAssetsExifV1([_createGeocodedExif(assetId, _geocode)]);
      await sut.updateAssetsExifV1([_createGeocodedExif(assetId, const {})]);

      final exif = await storedExif();
      expect(exif.city, 'London');
      expect(exif.geocodeLandmark, 'Big Ben');
      expect(exif.geocodePlaceDistancesM, [3.0, 41.5]);
      expect(exif.geocodeDatasetBuild, '2026-12-02');
    });

    test('stores no geocoder answer for a payload from an older server', () async {
      await sut.updateAssetsExifV1([_createGeocodedExif(assetId, const {})]);

      final exif = await storedExif();
      expect(exif.city, 'London');
      expect(exif.geocodeLandmark, isNull);
      expect(exif.geocodePlaceNames, isNull);
      expect(exif.geocodeDatasetBuild, isNull);
    });
  });

  group('SyncStreamRepository - reset()', () {
    test('nulls linkedRemoteAlbumId on localAlbumEntity so FK refs do not dangle', () async {
      const localAlbumId = 'local-1';
      const remoteAlbumId = 'remote-1';

      await db.remoteAlbumEntity.insertOne(
        RemoteAlbumEntityCompanion.insert(id: remoteAlbumId, name: 'Movies', order: AlbumAssetOrder.desc),
      );
      await db.localAlbumEntity.insertOne(
        LocalAlbumEntityCompanion.insert(
          id: localAlbumId,
          name: 'Movies',
          backupSelection: BackupSelection.selected,
          linkedRemoteAlbumId: const drift.Value(remoteAlbumId),
        ),
      );

      // sanity: link is set before reset
      final before = await (db.localAlbumEntity.select()..where((t) => t.id.equals(localAlbumId))).getSingle();
      expect(before.linkedRemoteAlbumId, equals(remoteAlbumId));

      await sut.reset();

      final after = await (db.localAlbumEntity.select()..where((t) => t.id.equals(localAlbumId))).getSingle();
      expect(
        after.linkedRemoteAlbumId,
        isNull,
        reason:
            'reset() runs with PRAGMA foreign_keys = OFF so the ON DELETE SET NULL cascade does not fire — the link must be nulled manually',
      );
      expect(after.name, equals('Movies'), reason: 'local album row itself must be preserved');
      expect(after.backupSelection, equals(BackupSelection.selected));

      final remoteRows = await db.remoteAlbumEntity.select().get();
      expect(remoteRows, isEmpty, reason: 'reset() still wipes remoteAlbumEntity');
    });

    test('preserves localAlbumEntity rows that have no linkedRemoteAlbumId', () async {
      const localAlbumId = 'local-unlinked';
      await db.localAlbumEntity.insertOne(
        LocalAlbumEntityCompanion.insert(id: localAlbumId, name: 'Camera', backupSelection: BackupSelection.none),
      );

      await sut.reset();

      final after = await (db.localAlbumEntity.select()..where((t) => t.id.equals(localAlbumId))).getSingle();
      expect(after.linkedRemoteAlbumId, isNull);
      expect(after.name, equals('Camera'));
      expect(after.backupSelection, equals(BackupSelection.none));
    });
  });

  group('SyncStreamRepository - updateAssets upsert dedupe (#22522 #27186)', () {
    Future<void> seedExif(String assetId) =>
        db.remoteExifEntity.insertOne(RemoteExifEntityCompanion.insert(assetId: assetId));

    Future<bool> exifExists(String assetId) async {
      final rows = await (db.remoteExifEntity.select()..where((t) => t.assetId.equals(assetId))).get();
      return rows.isNotEmpty;
    }

    test('same-id update keeps the child row and updates fields', () async {
      await sut.updateUsersV1([_createUser()]);
      final asset = _createAsset(id: 'a', checksum: 'AAA', fileName: 'photo.jpg');
      await sut.updateAssetsV1([asset]);
      await seedExif(asset.id);

      final renamed = _createAsset(id: asset.id, checksum: asset.checksum, fileName: 'renamed.jpg', isFavorite: true);
      await sut.updateAssetsV1([renamed]);

      expect(await exifExists(asset.id), isTrue, reason: 'DO UPDATE keeps the row, the child survives');
      final row = await (db.remoteAssetEntity.select()..where((t) => t.id.equals(asset.id))).getSingle();
      expect(row.name, renamed.originalFileName);
      expect(row.isFavorite, isTrue);
    });

    test('reupload with a new id replaces the stale row and cascades its child', () async {
      await sut.updateUsersV1([_createUser()]);
      final stale = _createAsset(id: 'stale', checksum: 'AAA', fileName: 'photo.jpg');
      await sut.updateAssetsV1([stale]);
      await seedExif(stale.id);

      final fresh = _createAsset(id: 'fresh', checksum: stale.checksum, fileName: stale.originalFileName);
      await sut.updateAssetsV1([fresh]);

      final rows = await db.remoteAssetEntity.select().get();
      expect(rows, hasLength(1), reason: 'no 2067, stale row replaced away');
      expect(rows.single.id, fresh.id);
      expect(await exifExists(stale.id), isFalse, reason: 'the stale child cascades with the replaced row');

      // same scenario through V2
      final staleV2 = _createAssetV2(id: 'stale2', checksum: 'BBB', fileName: 'photo2.jpg');
      await sut.updateAssetsV2([staleV2]);
      await seedExif(staleV2.id);
      final freshV2 = _createAssetV2(id: 'fresh2', checksum: staleV2.checksum, fileName: staleV2.originalFileName);
      await sut.updateAssetsV2([freshV2]);

      final rows2 = await db.remoteAssetEntity.select().get();
      expect(rows2.map((r) => r.id), containsAll([fresh.id, freshV2.id]));
      expect(await exifExists(staleV2.id), isFalse);
    });

    test('library variant replaces only the matching library row', () async {
      await sut.updateUsersV1([_createUser()]);
      final staleLib = _createAsset(id: 'stale-lib', checksum: 'AAA', fileName: 'photo.jpg', libraryId: 'lib-1');
      final keepNull = _createAsset(id: 'keep-null', checksum: staleLib.checksum, fileName: staleLib.originalFileName);
      await sut.updateAssetsV1([staleLib, keepNull]);

      final freshLib = _createAsset(
        id: 'fresh-lib',
        checksum: staleLib.checksum,
        fileName: staleLib.originalFileName,
        libraryId: staleLib.libraryId,
      );
      await sut.updateAssetsV1([freshLib]);

      final rows = await db.remoteAssetEntity.select().get();
      expect(rows.map((r) => r.id).toSet(), {
        freshLib.id,
        keepNull.id,
      }, reason: 'library NULL and NOT NULL match different partial indexes');
    });

    test('batch-internal duplicates keep the last payload asset', () async {
      await sut.updateUsersV1([_createUser()]);
      final first = _createAsset(id: 'first-id', checksum: 'AAA', fileName: 'photo.jpg');
      final last = _createAsset(id: 'last-id', checksum: first.checksum, fileName: first.originalFileName);
      final firstLib = _createAsset(
        id: 'first-lib',
        checksum: 'BBB',
        fileName: first.originalFileName,
        libraryId: 'lib-1',
      );
      final lastLib = _createAsset(
        id: 'last-lib',
        checksum: firstLib.checksum,
        fileName: firstLib.originalFileName,
        libraryId: firstLib.libraryId,
      );

      await sut.updateAssetsV1([first, last, firstLib, lastLib]);

      final rows = await db.remoteAssetEntity.select().get();
      expect(rows, hasLength(2), reason: 'REPLACE makes batch-internal duplicates last-wins, no crash');
      expect(rows.map((r) => r.id).toSet(), {last.id, lastLib.id});
    });
  });

  group('SyncStreamRepository - group_date without server dates', () {
    Future<RemoteAssetEntityData> row(String id) =>
        (db.remoteAssetEntity.select()..where((t) => t.id.equals(id))).getSingle();

    test('assets without dates group on the stored created_at', () async {
      await sut.updateUsersV1([_createUser()]);
      final known = _createAsset(id: 'known', checksum: 'AAA', fileName: 'a.jpg', localDateTime: DateTime(2024, 1, 5));
      await sut.updateAssetsV1([known]);

      await sut.updateAssetsV1([
        _createAsset(id: 'known', checksum: 'AAA', fileName: 'a.jpg', withoutDates: true),
        _createAsset(id: 'fresh', checksum: 'BBB', fileName: 'b.jpg', withoutDates: true),
      ]);

      final kept = await row('known');
      expect(kept.createdAt, known.fileCreatedAt);
      expect(kept.localDateTime, isNull);
      expect(kept.groupDate, '2024-01-01', reason: 'the local day is gone, created_at stays');
      final fresh = await row('fresh');
      expect(fresh.groupDate, timelineGroupDate(fresh.createdAt.toLocal()));

      // same scenario through V2
      await sut.updateAssetsV2([
        _createAssetV2(id: 'known2', checksum: 'CCC', fileName: 'c.jpg', localDateTime: DateTime(2024, 1, 5)),
      ]);
      await sut.updateAssetsV2([
        _createAssetV2(id: 'known2', checksum: 'CCC', fileName: 'c.jpg', withoutDates: true),
        _createAssetV2(id: 'fresh2', checksum: 'DDD', fileName: 'd.jpg', withoutDates: true),
      ]);

      expect((await row('known2')).groupDate, '2024-01-01');
      final freshV2 = await row('fresh2');
      expect(freshV2.groupDate, timelineGroupDate(freshV2.createdAt.toLocal()));
    });
  });

  group('SyncStreamRepository - deleteAssetOcrV1 (#32337)', () {
    test('removes OCR rows for deleted assets', () async {
      await sut.updateUsersV1([_createUser()]);
      final known1 = _createAsset(
        id: 'known1',
        checksum: 'AAA',
        fileName: 'a.jpg',
        localDateTime: DateTime(2024, 1, 5),
      );
      final known2 = _createAsset(
        id: 'known2',
        checksum: 'BBB',
        fileName: 'b.jpg',
        localDateTime: DateTime(2024, 1, 6),
      );
      await sut.updateAssetsV1([known1, known2]);

      await sut.updateAssetOcrV1([
        SyncAssetOcrV1(
          assetId: known1.id,
          boxScore: 0.9,
          id: 'ocr-1',
          isVisible: true,
          text: 'this text',
          textScore: 0.9,
          x1: 1,
          x2: 2,
          x3: 3,
          x4: 4,
          y1: 1,
          y2: 2,
          y3: 3,
          y4: 4,
        ),
        SyncAssetOcrV1(
          assetId: known2.id,
          boxScore: 0.8,
          id: 'ocr-2',
          isVisible: false,
          text: 'this text again',
          textScore: 0.8,
          x1: 1,
          x2: 2,
          x3: 3,
          x4: 4,
          y1: 1,
          y2: 2,
          y3: 3,
          y4: 4,
        ),
      ]);

      await sut.deleteAssetOcrV1([
        SyncAssetOcrDeleteV1(id: 'log-id', assetId: known1.id, deletedAt: DateTime(2024, 1, 5)),
      ]);

      final removedRows = await (db.assetOcrEntity.select()..where((t) => t.assetId.equals(known1.id))).get();
      expect(removedRows, isEmpty);
      final keepRows = await (db.assetOcrEntity.select()..where((t) => t.assetId.equals(known2.id))).get();
      expect(keepRows, hasLength(1));
    });
  });

  group('SyncStreamRepository - resetAssetOcrV1()', () {
    test('removes all OCR rows and leaves remote assets', () async {
      await sut.updateUsersV1([_createUser()]);
      final known1 = _createAsset(
        id: 'known1',
        checksum: 'AAA',
        fileName: 'a.jpg',
        localDateTime: DateTime(2024, 1, 5),
      );
      final known2 = _createAsset(
        id: 'known2',
        checksum: 'BBB',
        fileName: 'b.jpg',
        localDateTime: DateTime(2024, 1, 6),
      );
      await sut.updateAssetsV1([known1, known2]);

      await sut.updateAssetOcrV1([
        SyncAssetOcrV1(
          assetId: known1.id,
          boxScore: 0.9,
          id: 'ocr-1',
          isVisible: true,
          text: 'this text',
          textScore: 0.9,
          x1: 1,
          x2: 2,
          x3: 3,
          x4: 4,
          y1: 1,
          y2: 2,
          y3: 3,
          y4: 4,
        ),
        SyncAssetOcrV1(
          assetId: known2.id,
          boxScore: 0.8,
          id: 'ocr-2',
          isVisible: false,
          text: 'this text again',
          textScore: 0.8,
          x1: 1,
          x2: 2,
          x3: 3,
          x4: 4,
          y1: 1,
          y2: 2,
          y3: 3,
          y4: 4,
        ),
      ]);
      final filledTable = await db.assetOcrEntity.select().get();
      expect(filledTable, hasLength(2));

      await sut.resetAssetOcrV1();
      final emptyTable = await db.assetOcrEntity.select().get();
      expect(emptyTable, isEmpty);
      final remoteAssetRows = await db.remoteAssetEntity.select().get();
      expect(remoteAssetRows, hasLength(2));
    });
  });
}
