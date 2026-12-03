import 'dart:ui';

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/external_display_photo.dart';
import 'package:immich_mobile/widgets/photo_view/photo_view.dart';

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
        photo?.remoteUrl,
        '${PresentationContext.serverEndpoint}/assets/${uploadedAsset.id}/thumbnail?size=preview&edited=true',
      );
      expect(photo?.localAssetId, isNull);
    });

    test('uses the device photo of an asset that is not uploaded', () {
      final deviceOnlyAsset = LocalAssetFactory.create();

      final photo = externalDisplayPhoto(deviceOnlyAsset);

      expect(photo?.localAssetId, deviceOnlyAsset.id);
      expect(photo?.remoteUrl, isNull);
    });

    test('has no photo past either end of the timeline', () {
      expect(externalDisplayPhoto(null), isNull);
    });
  });

  group('externalDisplayZoom', () {
    const photoSize = Size(4000, 3000);
    const fittedScale = 0.1;

    PhotoViewControllerValue viewerState({required double? scale, Offset position = Offset.zero}) =>
        PhotoViewControllerValue(position: position, scale: scale, rotation: 0, rotationFocusPoint: null);

    ExternalDisplayZoom zoomFor(PhotoViewControllerValue state) =>
        externalDisplayZoom(state, fittedScale: fittedScale, photoSize: photoSize);

    test('shows the whole photo before the viewer reports a scale', () {
      expect(zoomFor(viewerState(scale: null)), unzoomed);
    });

    test('shows the whole photo while a dismiss drag shrinks it', () {
      expect(zoomFor(viewerState(scale: 0.05, position: const Offset(0, 120))), unzoomed);
    });

    test('zooms by the ratio to the fitted scale', () {
      final zoomed = zoomFor(viewerState(scale: 0.3));

      expect(zoomed.zoom, closeTo(3, 1e-9));
      expect(zoomed.centerX, 0.5);
      expect(zoomed.centerY, 0.5);
    });

    test('centers on the photo point under the middle of the phone screen', () {
      final panned = zoomFor(viewerState(scale: 0.2, position: const Offset(-200, 150)));

      expect(panned.centerX, closeTo(0.75, 1e-9));
      expect(panned.centerY, closeTo(0.25, 1e-9));
    });

    test('keeps the center inside the photo', () {
      final overscrolled = zoomFor(viewerState(scale: 0.2, position: const Offset(900, -900)));

      expect(overscrolled.centerX, 0);
      expect(overscrolled.centerY, 1);
    });
  });
}
