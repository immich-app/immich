import 'package:immich_mobile/utils/semver.dart';
import 'package:openapi/api.dart';

class ServerVersion extends SemVer {
  final bool supportsPasskeys;
  final bool supportsSyncPendingReset;
  final bool supportsAlbumPinning;
  final bool supportsSyncAlbumsV4;

  const ServerVersion({
    required super.major,
    required super.minor,
    required super.patch,
    super.prerelease,
    this.supportsPasskeys = false,
    this.supportsSyncPendingReset = false,
    this.supportsAlbumPinning = false,
    this.supportsSyncAlbumsV4 = false,
  });

  ServerVersion.fromDto(ServerVersionResponseDto dto)
    : supportsPasskeys = dto.featureLevel >= ServerFeatureLevel.Passkeys.toJson(),
      supportsSyncPendingReset = dto.featureLevel >= ServerFeatureLevel.SyncPendingReset.toJson(),
      supportsAlbumPinning = dto.featureLevel >= ServerFeatureLevel.AlbumPinning.toJson(),
      supportsSyncAlbumsV4 = dto.featureLevel >= ServerFeatureLevel.SyncAlbumsV4.toJson(),
      super(major: dto.major, minor: dto.minor, patch: dto.patch_, prerelease: dto.prerelease);
}
