import 'package:pigeon/pigeon.dart';

@ConfigurePigeon(
  PigeonOptions(
    dartOut: 'lib/platform/airplay_api.g.dart',
    swiftOut: 'ios/Runner/Core/AirPlay.g.swift',
    swiftOptions: SwiftOptions(includeErrorClass: false),
    dartOptions: DartOptions(),
    dartPackageName: 'immich_mobile',
  ),
)
class AirPlayVideoSession {
  final String token;
  final int lifetimeSeconds;
  final bool resume;

  const AirPlayVideoSession({required this.token, required this.lifetimeSeconds, required this.resume});
}

@HostApi()
abstract class AirPlayHostApi {
  bool canStart();

  void load(String url, {required int requestId, AirPlayVideoSession? video});

  void toggle();

  void stop();
}

@FlutterApi()
abstract class AirPlayFlutterApi {
  void onRouteAvailable();

  @async
  void onRenew(int requestId);

  @async
  void onStopped(int requestId);
}

@FlutterApi()
abstract class AirPlayPickerFlutterApi {
  void onSelected();
}
