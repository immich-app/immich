import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/utils/bytes_units.dart';

void main() {
  group('formatBytes', () {
    for (final (bytes, expected) in const [
      (0, '0 B'),
      (999, '999 B'),
      (1000, '1.0 KB'),
      (1_000_000, '1.0 MB'),
      (1_000_000_000, '1.0 GB'),
      (1_000_000_000_000, '1.0 TB'),
      (1_099_511_627_776, '1.1 TB'),
      (1_000_000_000_000_000, '1.0 PB'),
      (1_000_000_000_000_000_000, '1.0 EB'),
    ]) {
      test('shows $bytes bytes as $expected', () {
        expect(formatBytes(bytes), expected);
      });
    }
  });

  group('formatHumanReadableBytes', () {
    test('keeps the requested decimal places for upload sizes', () {
      expect(formatHumanReadableBytes(1_099_511_627_776, 2), '1.10 TB');
    });

    test('supports the same large units as disk sizes', () {
      expect(formatHumanReadableBytes(1_000_000_000_000_000_000, 2), '1.00 EB');
    });
  });
}
