import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/widgets/asset_viewer/detail_panel/exif_map.dart';

void main() {
  group('ExifMap.createAndroidGeoUri', () {
    test('uses RFC 5870 geo:lat,lon format without host slashes', () {
      final uri = ExifMap.createAndroidGeoUri(12.345678, -98.765432);

      expect(uri.scheme, 'geo');
      expect(uri.host, isEmpty);
      expect(uri.path, '12.345678,-98.765432');
      expect(uri.queryParameters, {'z': '16', 'q': '12.345678,-98.765432'});
      expect(uri.toString(), 'geo:12.345678,-98.765432?z=16&q=12.345678%2C-98.765432');
    });
  });
}
