import 'dart:ui';

import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/platform/external_display_api.g.dart';
import 'package:immich_mobile/utils/image_url_builder.dart';
import 'package:immich_mobile/widgets/photo_view/photo_view.dart';
import 'package:openapi/api.dart' show AssetMediaSize;

ExternalDisplayPhoto? externalDisplayPhoto(BaseAsset? asset) {
  if (asset == null) {
    return null;
  }
  final remoteId = asset.remoteId;
  if (remoteId != null) {
    return ExternalDisplayPhoto(remoteUrl: getThumbnailUrlForRemoteId(remoteId, type: AssetMediaSize.preview));
  }
  return ExternalDisplayPhoto(localAssetId: asset.localId);
}

typedef ExternalDisplayZoom = ({double zoom, double centerX, double centerY});

const ExternalDisplayZoom unzoomed = (zoom: 1, centerX: 0.5, centerY: 0.5);

ExternalDisplayZoom externalDisplayZoom(
  PhotoViewControllerValue viewerState, {
  required double fittedScale,
  required Size photoSize,
}) {
  final scale = viewerState.scale ?? fittedScale;
  if (scale <= fittedScale) {
    return unzoomed;
  }
  return (
    zoom: scale / fittedScale,
    centerX: (0.5 - viewerState.position.dx / (scale * photoSize.width)).clamp(0.0, 1.0),
    centerY: (0.5 - viewerState.position.dy / (scale * photoSize.height)).clamp(0.0, 1.0),
  );
}
