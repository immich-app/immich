import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/platform/external_display_api.g.dart';
import 'package:immich_mobile/utils/image_url_builder.dart';
import 'package:openapi/api.dart' show AssetMediaSize;

ExternalDisplayPhoto externalDisplayPhoto(BaseAsset asset) {
  final remoteId = asset.remoteId;
  if (remoteId != null) {
    return ExternalDisplayPhoto(remoteUrl: getThumbnailUrlForRemoteId(remoteId, type: AssetMediaSize.preview));
  }
  return ExternalDisplayPhoto(localAssetId: asset.localId);
}
