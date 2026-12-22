import 'dart:io';
import 'dart:typed_data';

import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:photo_manager/photo_manager.dart';

class LocalCastMediaRepository {
  static const _photoSize = ThumbnailSize(1920, 1080);
  static const _photoQuality = 85;

  const LocalCastMediaRepository();

  Future<Uint8List> getPhoto(LocalAsset asset) async {
    final entity = await _getEntity(asset);
    final photo = await entity.thumbnailDataWithOption(_photoOption);
    if (photo == null || photo.isEmpty) {
      throw StateError('Unable to render local photo ${asset.id} for casting');
    }
    return photo;
  }

  Future<(File, String)> getVideo(LocalAsset asset) async {
    final entity = await _getEntity(asset);
    final file = await entity.file;
    if (file == null) {
      throw StateError('Unable to read local video ${asset.id} for casting');
    }
    final mimeType = await entity.mimeTypeAsync;
    return (file, mimeType == null || mimeType == 'video/quicktime' ? 'video/mp4' : mimeType);
  }

  ThumbnailOption get _photoOption => Platform.isIOS
      ? ThumbnailOption.ios(
          size: _photoSize,
          quality: _photoQuality,
          deliveryMode: DeliveryMode.highQualityFormat,
          resizeMode: ResizeMode.exact,
        )
      : const ThumbnailOption(size: _photoSize, quality: _photoQuality);

  Future<AssetEntity> _getEntity(LocalAsset asset) async {
    final entity = await AssetEntity.fromId(asset.id);
    if (entity == null) {
      throw StateError('Local asset ${asset.id} is no longer available');
    }
    return entity;
  }
}
