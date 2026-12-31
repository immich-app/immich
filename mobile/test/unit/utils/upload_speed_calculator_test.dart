import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/utils/upload_speed_calculator.dart';

void main() {
  group('UploadSpeedCalculator', () {
    for (final (bytes, label) in const [
      (500, '500 B/s'),
      (500_000, '500 KB/s'),
      (1_000_000, '1 MB/s'),
      (1_000_000_000, '1 GB/s'),
    ]) {
      test('shows $label and keeps the remaining time in seconds', () {
        var now = DateTime.utc(2026);
        final sut = UploadSpeedCalculator(now: () => now);
        final total = bytes * 101;
        sut.update(0, total);
        now = now.add(const Duration(seconds: 1));

        sut.update(bytes, total);

        expect(sut.speedAsString, label);
        expect(sut.timeRemaining, const Duration(seconds: 100));
      });
    }
  });
}
