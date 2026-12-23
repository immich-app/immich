import 'dart:async';
import 'dart:io';

import 'package:cast/session.dart';
import 'package:flutter/services.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:http/http.dart' as http;
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/models/cast/cast_manager_state.dart';
import 'package:immich_mobile/models/sessions/session_create_response.model.dart';
import 'package:immich_mobile/providers/infrastructure/settings.provider.dart';
import 'package:immich_mobile/repositories/gcast.repository.dart';
import 'package:immich_mobile/repositories/sessions_api.repository.dart';
import 'package:immich_mobile/services/api.service.dart';
import 'package:immich_mobile/services/server_info.service.dart';
import 'package:immich_mobile/utils/image_url_builder.dart';
import 'package:logging/logging.dart';
// ignore: import_rule_openapi, we are only using the AssetMediaSize and Permission enums
import 'package:openapi/api.dart';

final gCastServiceProvider = Provider(
  (ref) => GCastService(ref.watch(gCastRepositoryProvider), ref.watch(sessionsAPIRepositoryProvider), () async {
    final config = ref.read(appConfigProvider);
    if (!config.castEnabled) {
      throw StateError('Google Cast is disabled');
    }
    final override = config.castReceiverAppId.trim();
    if (override.isNotEmpty) {
      return override;
    }
    final serverConfig = await ref.read(serverInfoServiceProvider).getServerConfig();
    return serverConfig?.castReceiverAppId.trim() ?? '';
  }),
);

typedef CastMimeTypeResolver = Future<String> Function(String url, String token);

Future<String> _resolveCastMimeType(String url, String token) async {
  final uri = Uri.parse(url);
  final authenticated = uri.replace(queryParameters: {...uri.queryParameters, 'sessionKey': token});
  final response = await http.head(authenticated, headers: ApiService.getRequestHeaders());
  final contentType = response.headers['content-type']?.split(';').first;
  if (response.statusCode < 200 || response.statusCode >= 300 || contentType == null) {
    throw StateError('Unable to resolve Cast media type (${response.statusCode})');
  }
  return contentType;
}

class _CastSessions {
  static const _sessionMargin = Duration(minutes: 15);
  static const _requestMargin = Duration(seconds: 10);
  static const _receiverCleanupPeriod = Duration(seconds: 10);

  final SessionsAPIRepository _api;
  final Map<String, Future<SessionCreateResponse>> _sessions = {};

  _CastSessions(this._api);

  Future<String> getToken(String assetId, {Duration mediaDuration = Duration.zero}) async {
    final existing = _sessions[assetId];
    if (existing != null) {
      final session = await existing;
      if (_outlasts(session, mediaDuration)) {
        return session.token;
      }
      _forget(assetId, existing);
      return getToken(assetId, mediaDuration: mediaDuration);
    }

    final created = _api.createSession(
      "Cast",
      "Google Cast",
      duration: (mediaDuration + _sessionMargin).inSeconds,
      permissions: const [Permission.assetPeriodView],
      assetId: assetId,
    );
    _sessions[assetId] = created;
    try {
      return (await created).token;
    } catch (_) {
      _forget(assetId, created);
      rethrow;
    }
  }

  void revokeExcept(Set<String> assetIds) {
    for (final assetId in _sessions.keys.toSet().difference(assetIds)) {
      final session = _sessions.remove(assetId)!;
      Timer(_receiverCleanupPeriod, () => unawaited(_revoke(session)));
    }
  }

  void clear() => _sessions.clear();

  bool _outlasts(SessionCreateResponse session, Duration mediaDuration) {
    final expiresAt = session.expiresAt;
    return expiresAt != null &&
        DateTime.parse(expiresAt).isAfter(DateTime.now().add(mediaDuration).add(_requestMargin));
  }

  void _forget(String assetId, Future<SessionCreateResponse> session) {
    if (identical(_sessions[assetId], session)) {
      unawaited(_sessions.remove(assetId));
    }
  }

  Future<void> _revoke(Future<SessionCreateResponse> session) async {
    try {
      await _api.deleteSession((await session).id);
    } catch (error, stack) {
      GCastService._log.fine('Unable to revoke Cast session', error, stack);
    }
  }
}

class GCastService {
  static final _log = Logger('GCastService');
  static const _volumeChannel = MethodChannel('app.immich/cast_volume');
  static const photoNamespace = 'urn:x-cast:app.immich.photos';
  final GCastRepository _gCastRepository;
  final _CastSessions _sessions;
  final Future<String> Function() _getReceiverAppId;
  final CastMimeTypeResolver _mimeTypeResolver;

  String? currentAssetId;
  String? _currentSourceUrl;
  String? _selectedSourceUrl;
  String? _pendingAssetId;
  String? _pendingSourceUrl;
  String? _pendingCastUrl;
  DateTime? _pendingSelectedAt;
  int? _pendingRequestId;
  int _nextRequestId = 0;
  bool isConnected = false;
  int? _sessionId;
  Timer? _mediaStatusPollingTimer;
  final Map<String, Future<String>> _mimeTypes = {};
  int _selectionGeneration = 0;
  RemoteAsset? _selectedVideo;
  bool _hlsAttempted = false;
  double _videoPosition = 0;
  String? _videoPlaybackUrl;
  RemoteAsset? _selectedPhoto;
  RemoteAsset? _previousPhoto;
  RemoteAsset? _nextPhoto;
  List<RemoteAsset> _nearbyPhotos = const [];
  Map<String, String> _photoTokens = {};
  double? _receiverVolumeLevel;
  double _receiverVolumeStep = 0.05;
  bool _receiverVolumeMuted = false;
  bool _receiverVolumeFixed = false;
  bool _castingVideo = false;
  bool _hardwareVolumeKeysActive = false;
  DateTime? _lastVolumeKeyAt;

  void Function(bool)? onConnectionState;

  void Function(Duration)? onCurrentTime;

  void Function(Duration)? onDuration;

  void Function(String)? onReceiverName;

  void Function(CastState)? onCastState;

  GCastService(
    this._gCastRepository,
    SessionsAPIRepository sessionsApiRepository,
    this._getReceiverAppId, {
    CastMimeTypeResolver? mimeTypeResolver,
  }) : _sessions = _CastSessions(sessionsApiRepository),
       _mimeTypeResolver = mimeTypeResolver ?? _resolveCastMimeType {
    _gCastRepository.onCastStatus = _onCastStatusCallback;
    _gCastRepository.onCastMessage = _onCastMessageCallback;
    if (Platform.isAndroid) {
      _volumeChannel.setMethodCallHandler((call) async {
        if (call.method == 'volumeKey' && call.arguments is int) {
          changeReceiverVolume(call.arguments as int);
        }
      });
    }
  }

  void _updateHardwareVolumeKeys() {
    if (!Platform.isAndroid) {
      return;
    }
    final active = isConnected && _castingVideo && _receiverVolumeLevel != null && !_receiverVolumeFixed;
    if (active == _hardwareVolumeKeysActive) {
      return;
    }
    _hardwareVolumeKeysActive = active;
    unawaited(
      _volumeChannel.invokeMethod<void>('setActive', active).catchError((Object error) {
        _log.fine('Unable to route volume keys to Cast', error);
      }),
    );
  }

  void changeReceiverVolume(int direction) {
    final level = _receiverVolumeLevel;
    if (!isConnected || !_castingVideo || _receiverVolumeFixed || level == null || direction == 0) {
      return;
    }
    final next = (level + _receiverVolumeStep * direction.sign).clamp(0.0, 1.0);
    if (next == level && !(direction > 0 && _receiverVolumeMuted)) {
      return;
    }
    try {
      _gCastRepository.sendMessage(CastSession.kNamespaceReceiver, {
        'type': 'SET_VOLUME',
        'volume': {'level': next, if (direction > 0 && _receiverVolumeMuted) 'muted': false},
      });
    } catch (error, stack) {
      _log.warning('Unable to change Cast receiver volume', error, stack);
      _castingVideo = false;
      _updateHardwareVolumeKeys();
      return;
    }
    _receiverVolumeLevel = next;
    _lastVolumeKeyAt = DateTime.now();
    if (direction > 0) {
      _receiverVolumeMuted = false;
    }
  }

  void _handleReceiverStatus(Map<String, dynamic> message) {
    final status = message['status'];
    if (status is! Map || status['volume'] is! Map) {
      return;
    }
    final volume = status['volume'] as Map;
    final level = volume['level'];
    // A delayed status for an earlier key press must not undo newer presses.
    if (level is num &&
        (_lastVolumeKeyAt == null ||
            DateTime.now().difference(_lastVolumeKeyAt!) > const Duration(milliseconds: 500))) {
      _receiverVolumeLevel = level.toDouble().clamp(0.0, 1.0);
    }
    final step = volume['stepInterval'];
    if (step is num && step > 0 && step <= 1) {
      _receiverVolumeStep = step.toDouble();
    }
    _receiverVolumeMuted = volume['muted'] == true;
    _receiverVolumeFixed = volume['controlType'] == 'FIXED';
    _updateHardwareVolumeKeys();
  }

  void _clearPending() {
    _pendingAssetId = null;
    _pendingSourceUrl = null;
    _pendingCastUrl = null;
    _pendingSelectedAt = null;
    _pendingRequestId = null;
  }

  void _onCastStatusCallback(CastSessionState state) {
    if (state == CastSessionState.closed) {
      onConnectionState?.call(false);
      isConnected = false;
      onReceiverName?.call("");
      currentAssetId = null;
      _currentSourceUrl = null;
      _selectedSourceUrl = null;
      _sessionId = null;
      _clearPending();
      _selectedVideo = null;
      _selectionGeneration++;
      _sessions.clear();
      _mediaStatusPollingTimer?.cancel();
      _selectedPhoto = null;
      _previousPhoto = null;
      _nextPhoto = null;
      _nearbyPhotos = const [];
      _castingVideo = false;
      _updateHardwareVolumeKeys();
      _receiverVolumeLevel = null;
      _receiverVolumeStep = 0.05;
      _receiverVolumeMuted = false;
      _receiverVolumeFixed = false;
      _lastVolumeKeyAt = null;
    }
  }

  void _onCastMessageCallback(Map<String, dynamic> message) {
    switch (message['type']) {
      case 'RECEIVER_STATUS':
        _handleReceiverStatus(message);
      case "MEDIA_STATUS":
        _handleMediaStatus(message);
      case "LOAD_FAILED":
        if (_pendingRequestId != null && message['requestId'] == _pendingRequestId) {
          if (_tryHlsFallback()) {
            return;
          }
          _clearPending();
          _mediaStatusPollingTimer?.cancel();
          _castingVideo = false;
          _updateHardwareVolumeKeys();
          onCastState?.call(CastState.idle);
        }
      case "PHOTO_READY":
        if (_pendingRequestId != null && message['requestId'] == _pendingRequestId) {
          currentAssetId = _pendingAssetId;
          _currentSourceUrl = _pendingSourceUrl;
          _clearPending();
          _mediaStatusPollingTimer?.cancel();
          _sessionId = null;
          onCurrentTime?.call(Duration.zero);
          onDuration?.call(Duration.zero);
          onCastState?.call(CastState.idle);
        }
      case "PHOTO_ERROR":
        if (_pendingRequestId != null && message['requestId'] == _pendingRequestId) {
          _clearPending();
          _mediaStatusPollingTimer?.cancel();
          onCastState?.call(CastState.idle);
        }
    }
  }

  void _handleMediaStatus(Map<String, dynamic> message) {
    // Stopping the previous video can report an error after a photo was selected.
    // Only the photo acknowledgement may complete that selection.
    if (_selectedPhoto != null || _selectedSourceUrl == null) {
      return;
    }
    final statusList = (message['status'] as List).whereType<Map<String, dynamic>>().toList();

    if (statusList.isEmpty) {
      return;
    }

    final status = statusList[0];
    final contentId = status['media']?['contentId'];
    final contentUrl = status['media']?['contentUrl'];
    if (_videoPlaybackUrl != null && contentUrl != null && contentUrl != _videoPlaybackUrl) {
      return;
    }
    if (_pendingCastUrl != null && contentId != null && contentId != _pendingCastUrl) {
      return;
    }
    if (contentId != null && contentId == _pendingCastUrl) {
      if (_pendingSelectedAt != null) {
        final elapsed = DateTime.now().difference(_pendingSelectedAt!).inMilliseconds;
        _log.fine('Cast selection to media status: $elapsed ms');
      }
      currentAssetId = _pendingAssetId;
      _currentSourceUrl = _pendingSourceUrl;
      _clearPending();
      if (_currentSourceUrl?.contains('/thumbnail?') ?? false) {
        _mediaStatusPollingTimer?.cancel();
      }
    }
    if (status['playerState'] != 'IDLE' && status['currentTime'] is num) {
      _videoPosition = (status['currentTime'] as num).toDouble();
    }
    if (status['playerState'] == 'IDLE' && status['idleReason'] == 'ERROR' && _tryHlsFallback()) {
      return;
    }
    switch (status['playerState']) {
      case "PLAYING":
        onCastState?.call(CastState.playing);
      case "PAUSED":
        onCastState?.call(CastState.paused);
      case "BUFFERING":
        onCastState?.call(CastState.buffering);
      case "IDLE":
        onCastState?.call(CastState.idle);
        if (status['idleReason'] == 'ERROR') {
          _clearPending();
          _mediaStatusPollingTimer?.cancel();
          _castingVideo = false;
          _updateHardwareVolumeKeys();
        }

        // stop polling for media status if the video finished playing
        if (status["idleReason"] == "FINISHED") {
          _mediaStatusPollingTimer?.cancel();
        }
    }

    if (status["media"] != null && status["media"]["duration"] != null) {
      final duration = Duration(milliseconds: (status["media"]["duration"] * 1000 ?? 0).toInt());
      onDuration?.call(duration);
    }

    if (status["mediaSessionId"] != null) {
      _sessionId = status["mediaSessionId"];
    }

    if (status["currentTime"] != null) {
      final currentTime = Duration(milliseconds: (status["currentTime"] * 1000 ?? 0).toInt());
      onCurrentTime?.call(currentTime);
    }
  }

  Future<void> connect(dynamic device) async {
    final appId = (await _getReceiverAppId()).trim();
    if (appId.isEmpty) {
      throw StateError('Configure an Immich Cast receiver application ID before casting');
    }
    await _gCastRepository.connect(device, appId);
    isConnected = true;
    _updateHardwareVolumeKeys();
    onConnectionState?.call(true);

    onReceiverName?.call(device.extras["fn"] ?? "Google Cast");
  }

  Future<void> disconnect() async {
    isConnected = false;
    onConnectionState?.call(false);
    _castingVideo = false;
    _updateHardwareVolumeKeys();
    _mediaStatusPollingTimer?.cancel();
    onReceiverName?.call("");
    currentAssetId = null;
    _currentSourceUrl = null;
    _selectedSourceUrl = null;
    _sessionId = null;
    _clearPending();
    _selectedVideo = null;
    _selectionGeneration++;
    _sessions.revokeExcept({});
    _selectedPhoto = null;
    _previousPhoto = null;
    _nextPhoto = null;
    _nearbyPhotos = const [];
    _receiverVolumeLevel = null;
    _receiverVolumeStep = 0.05;
    _receiverVolumeMuted = false;
    _receiverVolumeFixed = false;
    _lastVolumeKeyAt = null;
    await _gCastRepository.disconnect();
  }

  Future<String> _getMimeType(String url, String token) async {
    if (!_mimeTypes.containsKey(url) && _mimeTypes.length >= 256) {
      unawaited(_mimeTypes.remove(_mimeTypes.keys.first));
    }
    return await _mimeTypes.putIfAbsent(url, () async {
      try {
        return await _mimeTypeResolver(url, token);
      } catch (_) {
        unawaited(_mimeTypes.remove(url));
        rethrow;
      }
    });
  }

  String _getPhotoUrl(RemoteAsset asset, AssetMediaSize size) {
    final revision = asset.thumbHash ?? asset.updatedAt.millisecondsSinceEpoch.toString();
    return getThumbnailUrlForRemoteId(asset.id, type: size, edited: asset.isEdited, thumbhash: revision);
  }

  Future<void> loadMedia(RemoteAsset asset, bool reload) => _loadMedia(asset, reload);

  bool _tryHlsFallback() {
    final asset = _selectedVideo;
    if (!isConnected || asset == null || _hlsAttempted) {
      return false;
    }
    _hlsAttempted = true;
    onCastState?.call(CastState.buffering);
    final loading = _loadMedia(asset, true, hls: true);
    final generation = _selectionGeneration;
    unawaited(
      loading.catchError((Object error, StackTrace stack) {
        _log.warning('Unable to cast HLS video', error, stack);
        if (generation == _selectionGeneration) {
          _clearPending();
          _mediaStatusPollingTimer?.cancel();
          _castingVideo = false;
          _updateHardwareVolumeKeys();
          onCastState?.call(CastState.idle);
        }
      }),
    );
    return true;
  }

  Future<void> _loadMedia(RemoteAsset asset, bool reload, {bool hls = false}) async {
    if (!isConnected) {
      return;
    }

    if (!asset.isVideo) {
      _castingVideo = false;
      _updateHardwareVolumeKeys();
    }

    final selectedAt = DateTime.now();
    final unauthenticatedUrl = asset.isVideo
        ? getPlaybackUrlForRemoteId(asset.id)
        : _getPhotoUrl(asset, AssetMediaSize.preview);
    if (_selectedSourceUrl == unauthenticatedUrl &&
        (_currentSourceUrl == unauthenticatedUrl || _pendingSourceUrl == unauthenticatedUrl) &&
        !reload) {
      return;
    }

    if (!hls) {
      _hlsAttempted = false;
      _videoPosition = 0;
    }
    _sessions.revokeExcept({asset.id, ..._photoAssetIds});
    _selectedVideo = asset.isVideo ? asset : null;
    final generation = ++_selectionGeneration;
    _selectedSourceUrl = unauthenticatedUrl;
    _clearPending();
    _selectedPhoto = asset.isImage ? asset : null;
    _previousPhoto = null;
    _nextPhoto = null;
    _nearbyPhotos = const [];
    _photoTokens = {};

    final token = await _sessions.getToken(asset.id, mediaDuration: asset.isVideo ? asset.duration : Duration.zero);
    if (generation != _selectionGeneration || !isConnected) {
      return;
    }
    final (resolvedUrl, mimeType) = asset.isImage
        ? (unauthenticatedUrl, 'image/*')
        : (unauthenticatedUrl, hls ? 'application/vnd.apple.mpegurl' : await _getMimeType(unauthenticatedUrl, token));
    if (generation != _selectionGeneration || !isConnected) {
      return;
    }
    _log.fine('Cast selection to media ready: ${DateTime.now().difference(selectedAt).inMilliseconds} ms');
    final uri = Uri.parse(resolvedUrl);
    final authenticatedURL = uri.replace(queryParameters: {...uri.queryParameters, 'sessionKey': token}).toString();

    _pendingAssetId = asset.id;
    _pendingSourceUrl = unauthenticatedUrl;
    _pendingCastUrl = authenticatedURL;
    _pendingSelectedAt = selectedAt;
    try {
      if (_selectedPhoto != null) {
        _mediaStatusPollingTimer?.cancel();
        _photoTokens[asset.id] = token;
        _sendPhoto();
        return;
      }

      _pendingRequestId = ++_nextRequestId;

      final media = <String, dynamic>{
        "contentId": authenticatedURL,
        "streamType": "BUFFERED",
        "contentType": mimeType,
        "contentUrl": hls
            ? uri
                  .replace(
                    path: uri.path.replaceFirst('/video/playback', '/video/stream/main.m3u8'),
                    queryParameters: {...uri.queryParameters, 'sessionKey': token},
                  )
                  .toString()
            : authenticatedURL,
        "customData": {"immichLoop": true},
      };
      _videoPlaybackUrl = media['contentUrl'] as String;
      _gCastRepository.sendMessage(CastSession.kNamespaceMedia, {
        "type": "QUEUE_LOAD",
        "requestId": _pendingRequestId,
        "items": [
          {"media": media, "autoplay": true, "startTime": _videoPosition},
        ],
        "repeatMode": "REPEAT_SINGLE",
        "startIndex": 0,
      });
      _castingVideo = true;
      _updateHardwareVolumeKeys();
    } catch (_) {
      _clearPending();
      rethrow;
    }

    // we need to poll for media status since the cast device does not
    // send a message when the media is loaded for whatever reason
    _mediaStatusPollingTimer?.cancel();
    _mediaStatusPollingTimer = Timer.periodic(const Duration(milliseconds: 500), (timer) {
      if (isConnected) {
        final request = <String, dynamic>{"type": "GET_STATUS"};
        if (_pendingCastUrl == null && _sessionId != null) {
          request['mediaSessionId'] = _sessionId;
        }
        _gCastRepository.sendMessage(CastSession.kNamespaceMedia, request);
      } else {
        timer.cancel();
      }
    });
  }

  Map<String, String> _photoSource(RemoteAsset asset, String token) => {
    'url': _withSession(_getPhotoUrl(asset, AssetMediaSize.preview), token),
    'fallbackUrl': _withSession(_getPhotoUrl(asset, AssetMediaSize.thumbnail), token),
  };

  String _withSession(String url, String token) {
    final uri = Uri.parse(url);
    return uri.replace(queryParameters: {...uri.queryParameters, 'sessionKey': token}).toString();
  }

  Map<String, String>? _authorizedPhotoSource(RemoteAsset? asset) {
    final token = _photoTokens[asset?.id];
    return asset == null || token == null ? null : _photoSource(asset, token);
  }

  void _sendPhoto() {
    final photo = _selectedPhoto;
    final current = _authorizedPhotoSource(photo);
    if (photo == null || current == null) {
      return;
    }
    _pendingAssetId = photo.id;
    _pendingSourceUrl = _getPhotoUrl(photo, AssetMediaSize.preview);
    _pendingRequestId = ++_nextRequestId;
    _gCastRepository.sendMessage(photoNamespace, {
      'type': 'SHOW_PHOTO',
      'requestId': _pendingRequestId,
      'current': current,
      'previous': ?_authorizedPhotoSource(_previousPhoto),
      'next': ?_authorizedPhotoSource(_nextPhoto),
    });
  }

  Set<String> get _photoAssetIds => {
    ?_selectedPhoto?.id,
    ?_previousPhoto?.id,
    ?_nextPhoto?.id,
    for (final photo in _nearbyPhotos) photo.id,
  };

  Future<void> setPhotoNeighbors(
    RemoteAsset current,
    RemoteAsset? previous,
    RemoteAsset? next, {
    List<RemoteAsset> nearby = const [],
  }) async {
    if (!isConnected || (_selectedPhoto ?? _selectedVideo)?.id != current.id) {
      return;
    }
    _previousPhoto = previous;
    _nextPhoto = next;
    _nearbyPhotos = nearby;
    _sessions.revokeExcept({current.id, ..._photoAssetIds});
    final generation = _selectionGeneration;
    await Future.wait([if (previous != null) _authorizeNeighbor(previous), if (next != null) _authorizeNeighbor(next)]);
    bool isLatest() =>
        generation == _selectionGeneration &&
        identical(_previousPhoto, previous) &&
        identical(_nextPhoto, next) &&
        identical(_nearbyPhotos, nearby);
    if (!isLatest()) {
      return;
    }
    if (current.isVideo) {
      _preloadNeighbors();
    } else if (_pendingAssetId == current.id || currentAssetId == current.id) {
      _sendPhoto();
    }

    await Future.wait(nearby.map(_authorizeNeighbor));
    if (isLatest()) {
      _preloadNearby();
    }
  }

  void _preloadNearby() {
    final photos = [for (final photo in _nearbyPhotos) ?_authorizedPhotoSource(photo)];
    if (photos.isNotEmpty) {
      _gCastRepository.sendMessage(photoNamespace, {'type': 'PRELOAD_PHOTOS', 'nearby': photos});
    }
  }

  void _preloadNeighbors() {
    final previous = _authorizedPhotoSource(_previousPhoto);
    final next = _authorizedPhotoSource(_nextPhoto);
    if (previous == null && next == null) {
      return;
    }
    _gCastRepository.sendMessage(photoNamespace, {'type': 'PRELOAD_PHOTOS', 'previous': ?previous, 'next': ?next});
  }

  Future<void> _authorizeNeighbor(RemoteAsset neighbor) async {
    final tokens = _photoTokens;
    try {
      tokens[neighbor.id] = await _sessions.getToken(neighbor.id);
    } catch (error, stack) {
      _log.fine('Unable to prepare adjacent Cast photo', error, stack);
    }
  }

  void play() {
    _gCastRepository.sendMessage(CastSession.kNamespaceMedia, {"type": "PLAY", "mediaSessionId": _sessionId});
  }

  void pause() {
    _gCastRepository.sendMessage(CastSession.kNamespaceMedia, {"type": "PAUSE", "mediaSessionId": _sessionId});
  }

  void seekTo(Duration position) {
    _gCastRepository.sendMessage(CastSession.kNamespaceMedia, {
      "type": "SEEK",
      "mediaSessionId": _sessionId,
      "currentTime": position.inSeconds,
    });
  }

  void stop() {
    _selectedVideo = null;
    _selectionGeneration++;
    _castingVideo = false;
    _updateHardwareVolumeKeys();
    if (_selectedPhoto != null) {
      _gCastRepository.sendMessage(photoNamespace, {'type': 'CLEAR_PHOTO'});
    } else {
      _gCastRepository.sendMessage(CastSession.kNamespaceMedia, {"type": "STOP", "mediaSessionId": _sessionId});
    }
    _mediaStatusPollingTimer?.cancel();

    currentAssetId = null;
    _currentSourceUrl = null;
    _selectedSourceUrl = null;
    _sessionId = null;
    _clearPending();
    _selectedPhoto = null;
    _previousPhoto = null;
    _nextPhoto = null;
    _nearbyPhotos = const [];
    _photoTokens = {};
    _sessions.revokeExcept({});
  }

  // 0x01 is display capability bitmask
  bool isDisplay(int ca) => (ca & 0x01) != 0;

  Future<List<(String, CastDestinationType, dynamic)>> getDevices() async {
    if ((await _getReceiverAppId()).trim().isEmpty) {
      throw StateError('Configure an Immich Cast receiver application ID before casting');
    }
    final dests = await _gCastRepository.listDestinations();

    return dests
        .map((device) => (device.extras["fn"] ?? "Google Cast", CastDestinationType.googleCast, device))
        .where((device) {
          final caString = device.$3.extras["ca"];
          final caNumber = int.tryParse(caString ?? "0") ?? 0;

          return isDisplay(caNumber);
        })
        .toList(growable: false);
  }
}
