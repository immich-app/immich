Duration airPlayLifetime(Duration duration) {
  const minimum = Duration(minutes: 30);
  final requested = duration + const Duration(minutes: 15);
  return requested < minimum ? minimum : requested;
}

enum AirPlayQuality { transcoded, original }

Uri airPlayPlayback(Uri endpoint, {AirPlayQuality quality = AirPlayQuality.transcoded}) {
  final original = quality == AirPlayQuality.original;
  final path = original ? RegExp(r'/assets/[^/]+/original$') : RegExp(r'/assets/[^/]+/video/playback$');
  if (endpoint.scheme != 'https' ||
      endpoint.userInfo.isNotEmpty ||
      endpoint.host.isEmpty ||
      endpoint.hasFragment ||
      !path.hasMatch(endpoint.path)) {
    throw const FormatException('Invalid AirPlay source');
  }
  final clean = Uri.parse(endpoint.toString().split('?').first);
  return original ? clean.replace(queryParameters: {'edited': 'false'}) : clean;
}
