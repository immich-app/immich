import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/external_display_photo.dart';

import '../factories/local_asset_factory.dart';
import '../factories/remote_asset_factory.dart';
import 'presentation_context.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late PresentationContext context;

  setUp(() async {
    context = await PresentationContext.create();
  });

  tearDown(() async {
    await context.dispose();
  });

  group('externalDisplayPhoto', () {
    test('uses the server preview of an uploaded asset', () {
      final uploadedAsset = RemoteAssetFactory.create();

      final photo = externalDisplayPhoto(uploadedAsset);

      expect(
        photo.remoteUrl,
        '${PresentationContext.serverEndpoint}/assets/${uploadedAsset.id}/thumbnail?size=preview&edited=true',
      );
      expect(photo.localAssetId, isNull);
    });

    test('uses the device photo of an asset that is not uploaded', () {
      final deviceOnlyAsset = LocalAssetFactory.create();

      final photo = externalDisplayPhoto(deviceOnlyAsset);

      expect(photo.localAssetId, deviceOnlyAsset.id);
      expect(photo.remoteUrl, isNull);
    });
  });
}
