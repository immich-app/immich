import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/utils/openapi_patching.dart';
import 'package:openapi/api.dart';

void main() {
  group('Test OpenApi Patching', () {
    test('upgradeDto', () {
      dynamic value;
      String targetType;

      targetType = 'UserPreferencesResponseDto';
      value = jsonDecode("""
{
  "download": {
    "archiveSize": 4294967296,
    "includeEmbeddedVideos": false
  }
}
""");

      upgradeDto(value, targetType);
      expect(value['tags'], TagsResponse(enabled: false, sidebarWeb: false).toJson());
      expect(value['download']['includeEmbeddedVideos'], false);
    });

    test('reads reverse geocoding settings from a server without dataset support', () {
      final config = AdminConfigReverseGeocodingDto.fromJson(<String, dynamic>{'enabled': true})!;
      expect(config.enabled, isTrue);
      expect(config.geocoder.enabled, isFalse);
      expect(config.geocoder.preset, GeocoderPreset.cities);
      expect(config.geocoder.updates, GeocoderUpdates.off);
      expect(config.geocoder.customize.region, isNull);
    });

    test('preserves older geocoder selection and configuration values', () {
      final selection = <String, dynamic>{'poi_tier': 'major'};
      upgradeDto(selection, 'GeocoderSelectionDto');
      expect(selection['poiTier'], 'major');
      final config = <String, dynamic>{'customise': {'region': 'test'}};
      upgradeDto(config, 'AdminConfigGeocoderDto');
      expect(config['customize']['region'], 'test');
      expect(config['updates'], 'off');
    });

    test('reads the geocoder status of a server without dataset credits', () {
      final status = <String, dynamic>{};
      upgradeDto(status, 'GeocoderStatusResponseDto');
      expect(status['credits'], isEmpty);
    });

    test('reads nightly settings with and without an explicit geocoder preference', () {
      final settings = <String, dynamic>{
        'clusterNewFaces': true,
        'databaseCleanup': true,
        'generateMemories': true,
        'missingThumbnails': true,
        'startTime': '00:00',
        'syncQuotaUsage': true,
      };
      expect(AdminConfigNightlyTasksDto.fromJson(settings)!.geocoderUpdate, isTrue);
      settings['geocoderUpdate'] = false;
      expect(AdminConfigNightlyTasksDto.fromJson(settings)!.geocoderUpdate, isFalse);
    });

    test('supplies idle geocoding counts and concurrency on older servers', () {
      final queues = <String, dynamic>{};
      upgradeDto(queues, 'QueuesResponseLegacyDto');
      final queue = QueueResponseLegacyDto.fromJson(queues['geocoding'])!;
      expect(queue.queueStatus.isActive, isFalse);
      expect(queue.jobCounts.waiting, 0);
      final jobs = <String, dynamic>{};
      upgradeDto(jobs, 'AdminConfigJobDto');
      expect(jobs['geocoding']['concurrency'], 1);
      jobs['geocoding'] = {'concurrency': 3};
      upgradeDto(jobs, 'AdminConfigJobDto');
      expect(jobs['geocoding']['concurrency'], 3);
    });

    test('addDefault', () {
      final dynamic value = jsonDecode("""
{
  "download": {
    "archiveSize": 4294967296,
    "includeEmbeddedVideos": false
  }
}
""");
      String keys = 'download.unknownKey';
      dynamic defaultValue = 69420;

      addDefault(value, keys, defaultValue);
      expect(value['download']['unknownKey'], 69420);

      keys = 'alpha.beta';
      defaultValue = 'gamma';
      addDefault(value, keys, defaultValue);
      expect(value['alpha']['beta'], 'gamma');
    });

    test('addDefault with null', () {
      final dynamic value = jsonDecode("""
{
  "download": {
    "archiveSize": 4294967296,
    "includeEmbeddedVideos": false
  }
}
""");
      expect(value['download']['unknownKey'], isNull);
    });
  });

  group('SyncAssetExifV1 geocoder fields', () {
    SyncAssetExifV1 decode(String geocodeFields) =>
        SyncAssetExifV1.fromJson(jsonDecode('{"assetId": "asset-1", "city": "Paris"$geocodeFields}'))!;

    test('decodes integral place distances as doubles', () {
      final exif = decode(', "geocodePlaceNames": ["A", "B"], "geocodePlaceDistancesM": [3, 1.25]');

      expect(exif.geocodePlaceNames.value, ['A', 'B']);
      expect(exif.geocodePlaceDistancesM.value, [3.0, 1.25]);
      expect(exif.geocodePlaceDistancesM.value!.first, isA<double>());
    });

    test('keeps explicit null place lists null', () {
      final exif = decode(
        ', "geocodePlaceNames": null, "geocodePlaceCategories": null, "geocodePlaceDistancesM": null, "geocodeLicence": null',
      );

      expect(exif.geocodePlaceNames.isPresent, isTrue);
      expect(exif.geocodePlaceNames.value, isNull);
      expect(exif.geocodePlaceCategories.value, isNull);
      expect(exif.geocodePlaceDistancesM.value, isNull);
      expect(exif.geocodeLicence.isPresent, isTrue);
      expect(exif.geocodeLicence.value, isNull);
    });

    test('leaves geocoder fields absent when an older server omits them', () {
      final exif = decode('');

      expect(exif.city, 'Paris');
      expect(exif.geocodeLandmark.isPresent, isFalse);
      expect(exif.geocodePlaceNames.isPresent, isFalse);
      expect(exif.geocodePlaceDistancesM.isPresent, isFalse);
      expect(exif.geocodeDatasetBuild.isPresent, isFalse);
    });

    test('ignores keys it does not know', () {
      final exif = decode(', "geocodeLandmark": "Big Ben", "geocodeFutureField": [1, 2]');

      expect(exif.geocodeLandmark.value, 'Big Ben');
      expect(exif.toJson().containsKey('geocodeFutureField'), isFalse);
    });

    test('decodes the stamp and landmark flags', () {
      final exif = decode(
        ', "geocodeDatasetBuild": "2026-12-02", "geocodeDatasetVersion": 3, "geocodeWaterLandmark": true, "geocodeIslandLandmark": false',
      );

      expect(exif.geocodeDatasetBuild.value, DateTime(2026, 12, 2));
      expect(exif.geocodeDatasetVersion.value, 3);
      expect(exif.geocodeWaterLandmark.value, isTrue);
      expect(exif.geocodeIslandLandmark.value, isFalse);
    });
  });
}
