import 'package:immich_mobile/utils/semver.dart';
import 'package:openapi/api.dart';

class ServerVersion extends SemVer {
  final bool supportsPasskeys;
  final bool supportsSyncPendingReset;
  final bool supportsAlbumPinning;
  final bool supportsSyncAssetExifGeocode;

  const ServerVersion({
    required super.major,
    required super.minor,
    required super.patch,
    super.prerelease,
    this.supportsPasskeys = false,
    this.supportsSyncPendingReset = false,
    this.supportsAlbumPinning = false,
    this.supportsSyncAssetExifGeocode = false,
  });

  ServerVersion.fromDto(ServerVersionResponseDto dto)
    : supportsPasskeys = dto.featureLevel >= ServerFeatureLevel.Passkeys.toJson(),
      supportsSyncPendingReset = dto.featureLevel >= ServerFeatureLevel.SyncPendingReset.toJson(),
      supportsAlbumPinning = dto.featureLevel >= ServerFeatureLevel.AlbumPinning.toJson(),
      supportsSyncAssetExifGeocode = dto.featureLevel >= ServerFeatureLevel.SyncAssetExifGeocode.toJson(),
      super(major: dto.major, minor: dto.minor, patch: dto.patch_, prerelease: dto.prerelease);
}
