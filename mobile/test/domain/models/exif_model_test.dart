import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/exif.model.dart';

void main() {
  group('ExifInfo.locationName', () {
    test('joins city and state', () {
      expect(const ExifInfo(city: 'London', state: 'England').locationName, 'London, England');
    });

    test('is absent without both city and state', () {
      expect(const ExifInfo(city: 'London').locationName, isNull);
      expect(const ExifInfo(state: 'England').locationName, isNull);
    });
  });

  group('ExifInfo.hasGeocodedPlace', () {
    test('is true for a geocoded landmark', () {
      expect(const ExifInfo(isGeocoded: true, landmark: 'Big Ben').hasGeocodedPlace, isTrue);
    });

    test('is true for a geocoded address', () {
      expect(const ExifInfo(isGeocoded: true, address: 'Bridge Street, London').hasGeocodedPlace, isTrue);
    });

    test('is true for a geocoded location name', () {
      expect(const ExifInfo(isGeocoded: true, city: 'London', state: 'England').hasGeocodedPlace, isTrue);
    });

    test('is false for an empty geocoder answer', () {
      expect(const ExifInfo(isGeocoded: true, city: 'London').hasGeocodedPlace, isFalse);
    });

    test('is false for place names from before the geocoder', () {
      expect(const ExifInfo(city: 'London', state: 'England').hasGeocodedPlace, isFalse);
    });
  });
}
