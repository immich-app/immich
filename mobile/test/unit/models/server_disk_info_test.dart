import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/models/server_info/server_disk_info.model.dart';
import 'package:openapi/api.dart';

void main() {
  test('ServerDiskInfo shows decimal units even when the server reports binary labels', () {
    final dto = ServerStorageResponseDto(
      diskAvailable: '768.0 GiB',
      diskAvailableRaw: 824_633_720_832,
      diskSize: '1.0 TiB',
      diskSizeRaw: 1_099_511_627_776,
      diskUsagePercentage: 25,
      diskUse: '256.0 GiB',
      diskUseRaw: 274_877_906_944,
    );

    final info = ServerDiskInfo.fromDto(dto);

    expect(info.diskAvailable, '824.6 GB');
    expect(info.diskSize, '1.1 TB');
    expect(info.diskUse, '274.9 GB');
  });
}
