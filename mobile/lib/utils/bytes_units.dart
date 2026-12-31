import 'package:immich_mobile/constants/constants.dart';

String formatBytes(int bytes) => formatHumanReadableBytes(bytes, bytes < kBytesPerKilobyte ? 0 : 1);

String formatHumanReadableBytes(num bytes, int decimals) {
  if (bytes <= 0) {
    return '0 B';
  }

  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB'];
  var magnitude = 0;
  var size = bytes.toDouble();
  while (size >= kBytesPerKilobyte && magnitude < units.length - 1) {
    magnitude++;
    size /= kBytesPerKilobyte;
  }

  return '${size.toStringAsFixed(decimals)} ${units[magnitude]}';
}
