import 'package:pigeon/pigeon.dart';

class ExternalDisplayPhoto {
  final String? remoteUrl;
  final String? localAssetId;

  const ExternalDisplayPhoto({this.remoteUrl, this.localAssetId});
}

@ConfigurePigeon(
  PigeonOptions(
    dartOut: 'lib/platform/external_display_api.g.dart',
    swiftOut: 'ios/Runner/Core/ExternalDisplay.g.swift',
    swiftOptions: SwiftOptions(includeErrorClass: false),
    dartOptions: DartOptions(),
    dartPackageName: 'immich_mobile',
  ),
)
@HostApi()
abstract class ExternalDisplayApi {
  void showPhotos(ExternalDisplayPhoto? previous, ExternalDisplayPhoto? current, ExternalDisplayPhoto? next);

  void setPageOffset(double pageOffset);

  void setZoom(double zoom, double centerX, double centerY);
}
