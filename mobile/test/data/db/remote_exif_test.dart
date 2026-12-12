import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/table/remote/exif.dart';
import 'package:immich_mobile/data/db/main/table/remote/exif.drift.dart';

void main() {
  group('RemoteExifEntityData.toDto', () {
    test('carries the landmark and address of a geocoder answer', () {
      const exif = RemoteExifEntityData(
        assetId: 'asset-1',
        city: 'London',
        geocodeLandmark: 'Big Ben',
        geocodeDisplayName: 'Big Ben, Bridge Street, Westminster, London',
        geocodeDatasetBuild: '2026-12-02',
      );

      final details = exif.toDto();
      expect(details.landmark, 'Big Ben');
      expect(details.address, 'Big Ben, Bridge Street, Westminster, London');
      expect(details.isGeocoded, isTrue);
    });

    test('marks a row without a dataset stamp as not geocoded', () {
      const exif = RemoteExifEntityData(assetId: 'asset-1', city: 'London', state: 'England');

      final details = exif.toDto();
      expect(details.landmark, isNull);
      expect(details.address, isNull);
      expect(details.isGeocoded, isFalse);
    });
  });
}
