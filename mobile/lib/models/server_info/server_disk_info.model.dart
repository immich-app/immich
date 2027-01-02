import 'package:flutter/foundation.dart';
import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:immich_mobile/utils/bytes_units.dart';
import 'package:openapi/api.dart';

part 'server_disk_info.model.freezed.dart';

@freezed
abstract class ServerDiskInfo with _$ServerDiskInfo {
  const factory ServerDiskInfo({
    required String diskAvailable,
    required String diskSize,
    required String diskUse,
    required double diskUsagePercentage,
  }) = _ServerDiskInfo;

  factory ServerDiskInfo.fromDto(ServerStorageResponseDto dto) => ServerDiskInfo(
    diskAvailable: formatBytes(dto.diskAvailableRaw),
    diskSize: formatBytes(dto.diskSizeRaw),
    diskUse: formatBytes(dto.diskUseRaw),
    diskUsagePercentage: dto.diskUsagePercentage,
  );
}
