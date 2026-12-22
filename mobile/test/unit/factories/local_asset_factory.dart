import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';

import '../../utils.dart';

class LocalAssetFactory {
  static LocalAsset create({String? id, String? name, String? remoteId, AssetType type = AssetType.image}) {
    final assetId = TestUtils.uuid(id);

    return LocalAsset(
      id: assetId,
      name: name ?? 'local_$assetId.jpg',
      remoteId: remoteId,
      type: type,
      createdAt: TestUtils.yesterday(),
      updatedAt: TestUtils.now(),
      playbackStyle: type == AssetType.video ? .video : .image,
      isEdited: false,
    );
  }
}
