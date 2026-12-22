import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:cast/session.dart';
import 'package:flutter/services.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:http/http.dart' as http;
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/infrastructure/repositories/cast_media_server.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/local_cast_media.repository.dart';
import 'package:immich_mobile/models/cast/cast_manager_state.dart';
import 'package:immich_mobile/models/sessions/session_create_response.model.dart';
import 'package:immich_mobile/providers/infrastructure/settings.provider.dart';
import 'package:immich_mobile/repositories/gcast.repository.dart';
import 'package:immich_mobile/repositories/sessions_api.repository.dart';
import 'package:immich_mobile/services/api.service.dart';
import 'package:immich_mobile/services/server_info.service.dart';
import 'package:immich_mobile/utils/image_url_builder.dart';
import 'package:logging/logging.dart';
// ignore: import_rule_openapi, we are only using the AssetMediaSize enum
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

class GCastService {
  static final _log = Logger('GCastService');
  static const _volumeChannel = MethodChannel('app.immich/cast_volume');
  static const photoNamespace = 'urn:x-cast:app.immich.photos';
  static const photoChunkSize = 42 * 1024;
  static const _receiverPhotoLimit = 5;
  final GCastRepository _gCastRepository;
  final SessionsAPIRepository _sessionsApiService;
  final Future<String> Function() _getReceiverAppId;
  final CastMimeTypeResolver _mimeTypeResolver;
  final LocalCastMediaRepository _localMedia;
  final CastMediaServer _mediaServer;

  SessionCreateResponse? sessionKey;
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
  Future<SessionCreateResponse>? _sessionFuture;
  final Map<String, Future<String>> _mimeTypes = {};
  int _selectionGeneration = 0;
  int _credentialGeneration = 0;
  RemoteAsset? _selectedVideo;
  bool _hlsAttempted = false;
  double _videoPosition = 0;
  String? _videoPlaybackUrl;
  BaseAsset? _selectedPhoto;
  BaseAsset? _previousPhoto;
  BaseAsset? _nextPhoto;
  String _receiverHost = '';
  final Set<String> _receiverPhotos = {};
  final Map<String, Future<void>> _photoUploads = {};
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
    this._sessionsApiService,
    this._getReceiverAppId, {
    CastMimeTypeResolver? mimeTypeResolver,
    this._localMedia = const LocalCastMediaRepository(),
    CastMediaServer? mediaServer,
  }) : _mimeTypeResolver = mimeTypeResolver ?? _resolveCastMimeType,
       _mediaServer = mediaServer ?? CastMediaServer() {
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

  void _releaseLocalMedia() {
    _receiverPhotos.clear();
    _photoUploads.clear();
    unawaited(_mediaServer.close());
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
      _credentialGeneration++;
      sessionKey = null;
      _sessionFuture = null;
      _mediaStatusPollingTimer?.cancel();
      _selectedPhoto = null;
      _previousPhoto = null;
      _nextPhoto = null;
      _castingVideo = false;
      _updateHardwareVolumeKeys();
      _receiverVolumeLevel = null;
      _receiverVolumeStep = 0.05;
      _receiverVolumeMuted = false;
      _receiverVolumeFixed = false;
      _lastVolumeKeyAt = null;
      _releaseLocalMedia();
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
          _receiverPhotos.clear();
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
    _receiverHost = device.host;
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
    _credentialGeneration++;
    sessionKey = null;
    _sessionFuture = null;
    _selectedPhoto = null;
    _previousPhoto = null;
    _nextPhoto = null;
    _receiverVolumeLevel = null;
    _receiverVolumeStep = 0.05;
    _receiverVolumeMuted = false;
    _receiverVolumeFixed = false;
    _lastVolumeKeyAt = null;
    _releaseLocalMedia();
    await _gCastRepository.disconnect();
  }

  bool isSessionValid({Duration minimumRemaining = const Duration(seconds: 10)}) {
    // check if we already have a session token
    // we should always have a expiration date
    if (sessionKey == null || sessionKey?.expiresAt == null) {
      return false;
    }

    final tokenExpiration = DateTime.parse(sessionKey!.expiresAt!);

    // Video streams need credentials for every segment throughout playback.
    // Callers include the video duration and a buffer for request delays.
    final bufferedExpiration = tokenExpiration.subtract(minimumRemaining);

    return bufferedExpiration.isAfter(DateTime.now());
  }

  Future<SessionCreateResponse> _getSession({Duration duration = Duration.zero}) async {
    if (isSessionValid(minimumRemaining: duration + const Duration(seconds: 10))) {
      return sessionKey!;
    }
    if (_sessionFuture != null) {
      await _sessionFuture;
      return _getSession(duration: duration);
    }
    final generation = _credentialGeneration;
    final pending = _sessionFuture ??= _sessionsApiService.createSession(
      "Cast",
      "Google Cast",
      duration: (duration + const Duration(minutes: 15)).inSeconds,
    );
    try {
      final session = await pending;
      if (generation != _credentialGeneration || !isConnected) {
        throw StateError('Cast disconnected while preparing credentials');
      }
      return sessionKey = session;
    } finally {
      if (generation == _credentialGeneration) {
        _sessionFuture = null;
      }
    }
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

  String _getLocalKey(LocalAsset asset) => 'local:${asset.id}:${asset.updatedAt.millisecondsSinceEpoch}';

  String _getSourceUrl(BaseAsset asset) => switch (asset) {
    LocalAsset() => _getLocalKey(asset),
    RemoteAsset() => asset.isVideo ? getPlaybackUrlForRemoteId(asset.id) : _getPhotoUrl(asset, AssetMediaSize.preview),
  };

  Future<void> loadMedia(BaseAsset asset, bool reload) => _loadMedia(asset, reload);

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

  Future<void> _loadMedia(BaseAsset asset, bool reload, {bool hls = false}) async {
    if (!isConnected) {
      return;
    }

    if (!asset.isVideo) {
      _castingVideo = false;
      _updateHardwareVolumeKeys();
    }

    final selectedAt = DateTime.now();
    final sourceUrl = _getSourceUrl(asset);
    if (_selectedSourceUrl == sourceUrl &&
        (_currentSourceUrl == sourceUrl || _pendingSourceUrl == sourceUrl) &&
        !reload) {
      return;
    }

    if (!hls) {
      _hlsAttempted = false;
      _videoPosition = 0;
    }
    _selectedVideo = asset is RemoteAsset && asset.isVideo ? asset : null;
    final generation = ++_selectionGeneration;
    _selectedSourceUrl = sourceUrl;
    _clearPending();
    _selectedPhoto = asset.isImage ? asset : null;
    _previousPhoto = null;
    _nextPhoto = null;

    if (!asset.isVideo) {
      _mediaStatusPollingTimer?.cancel();
      _mediaServer.unpublish();
      await _preparePhoto(asset);
      if (generation != _selectionGeneration || !isConnected) {
        return;
      }
      _logMediaReady(selectedAt);
      _pendingSelectedAt = selectedAt;
      try {
        _sendPhoto();
      } catch (_) {
        _clearPending();
        rethrow;
      }
      return;
    }

    final video = await _prepareVideo(asset, sourceUrl, generation, hls: hls);
    if (video == null) {
      return;
    }
    _logMediaReady(selectedAt);

    _pendingAssetId = asset.id;
    _pendingSourceUrl = sourceUrl;
    _pendingCastUrl = video.contentId;
    _pendingSelectedAt = selectedAt;
    try {
      _pendingRequestId = ++_nextRequestId;

      final media = <String, dynamic>{
        "contentId": video.contentId,
        "streamType": "BUFFERED",
        "contentType": video.contentType,
        "contentUrl": video.contentUrl,
        "customData": {"immichLoop": true},
      };
      _videoPlaybackUrl = video.contentUrl;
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

  void _logMediaReady(DateTime selectedAt) {
    _log.fine('Cast selection to media ready: ${DateTime.now().difference(selectedAt).inMilliseconds} ms');
  }

  Future<_CastVideo?> _prepareVideo(BaseAsset asset, String sourceUrl, int generation, {required bool hls}) async {
    bool isStale() => generation != _selectionGeneration || !isConnected;

    if (asset is LocalAsset) {
      final (file, contentType) = await _localMedia.getVideo(asset);
      if (isStale()) {
        return null;
      }
      final uri = await _mediaServer.publish(file, contentType, _receiverHost);
      if (!isConnected) {
        await _mediaServer.close();
      }
      return isStale() ? null : _CastVideo(uri.toString(), uri.toString(), contentType);
    }

    _mediaServer.unpublish();
    final session = await _getSession(duration: asset.duration);
    if (isStale()) {
      return null;
    }
    final contentId = _withSession(sourceUrl, session.token);
    if (hls) {
      final uri = Uri.parse(contentId);
      final playlist = uri.replace(path: uri.path.replaceFirst('/video/playback', '/video/stream/main.m3u8'));
      return _CastVideo(contentId, playlist.toString(), 'application/vnd.apple.mpegurl');
    }
    final contentType = await _getMimeType(sourceUrl, session.token);
    return isStale() ? null : _CastVideo(contentId, contentId, contentType);
  }

  String _withSession(String url, String token) {
    final uri = Uri.parse(url);
    return uri.replace(queryParameters: {...uri.queryParameters, 'sessionKey': token}).toString();
  }

  bool _isPhotoSelected(LocalAsset asset) =>
      isConnected && [_selectedPhoto, _previousPhoto, _nextPhoto].contains(asset);

  Future<void> _preparePhoto(BaseAsset asset) async {
    if (asset is LocalAsset) {
      await _uploadLocalPhoto(asset);
    } else {
      await _getSession();
    }
  }

  Future<void> _uploadLocalPhoto(LocalAsset asset) async {
    final key = _getLocalKey(asset);
    if (_receiverPhotos.contains(key)) {
      return;
    }
    final upload = _photoUploads[key] ??= _sendPhotoChunks(asset, key);
    try {
      await upload;
    } finally {
      if (identical(_photoUploads[key], upload)) {
        unawaited(_photoUploads.remove(key));
      }
    }
  }

  Future<void> _sendPhotoChunks(LocalAsset asset, String key) async {
    final credentialGeneration = _credentialGeneration;
    final photo = await _localMedia.getPhoto(asset);
    final total = (photo.length / photoChunkSize).ceil();
    for (var index = 0; index < total; index++) {
      if (credentialGeneration != _credentialGeneration || !_isPhotoSelected(asset)) {
        return;
      }
      final start = index * photoChunkSize;
      final chunk = Uint8List.sublistView(photo, start, min(start + photoChunkSize, photo.length));
      _gCastRepository.sendMessage(photoNamespace, {
        'type': 'PHOTO_CHUNK',
        'id': key,
        'index': index,
        'total': total,
        'data': base64Encode(chunk),
      });
      if (index < total - 1) {
        await Future<void>.delayed(Duration.zero);
      }
    }
    _markReceiverPhoto(key);
  }

  void _markReceiverPhoto(String key) {
    _receiverPhotos
      ..remove(key)
      ..add(key);
    if (_receiverPhotos.length > _receiverPhotoLimit) {
      _receiverPhotos.remove(_receiverPhotos.first);
    }
  }

  Map<String, String>? _photoSource(BaseAsset? asset) {
    switch (asset) {
      case LocalAsset():
        final key = _getLocalKey(asset);
        if (!_receiverPhotos.contains(key)) {
          return null;
        }
        _markReceiverPhoto(key);
        return {'localId': key};
      case RemoteAsset():
        final token = sessionKey?.token;
        return token == null
            ? null
            : {
                'url': _withSession(_getPhotoUrl(asset, AssetMediaSize.preview), token),
                'fallbackUrl': _withSession(_getPhotoUrl(asset, AssetMediaSize.thumbnail), token),
              };
      case null:
        return null;
    }
  }

  void _sendPhoto() {
    final photo = _selectedPhoto;
    final current = _photoSource(photo);
    if (photo == null || current == null) {
      return;
    }
    final previous = _photoSource(_previousPhoto);
    final next = _photoSource(_nextPhoto);
    _pendingAssetId = photo.id;
    _pendingSourceUrl = _getSourceUrl(photo);
    _pendingRequestId = ++_nextRequestId;
    _gCastRepository.sendMessage(photoNamespace, {
      'type': 'SHOW_PHOTO',
      'requestId': _pendingRequestId,
      'current': current,
      'previous': ?previous,
      'next': ?next,
    });
  }

  bool _isPhotoReady(BaseAsset? photo) => switch (photo) {
    LocalAsset() => _receiverPhotos.contains(_getLocalKey(photo)),
    RemoteAsset() => sessionKey != null,
    null => true,
  };

  void setPhotoNeighbors(BaseAsset current, BaseAsset? previous, BaseAsset? next) {
    if (!isConnected || _selectedPhoto?.id != current.id) {
      return;
    }
    _previousPhoto = previous;
    _nextPhoto = next;
    if (_isPhotoReady(previous) && _isPhotoReady(next)) {
      _refreshPhoto(current);
      return;
    }
    unawaited(_prepareNeighbors(current, [?next, ?previous], _selectionGeneration));
  }

  void _refreshPhoto(BaseAsset current) {
    if (_pendingAssetId == current.id || currentAssetId == current.id) {
      _sendPhoto();
    }
  }

  Future<void> _prepareNeighbors(BaseAsset current, List<BaseAsset> neighbors, int generation) async {
    for (final photo in [current, ...neighbors]) {
      try {
        await _preparePhoto(photo);
      } catch (error, stack) {
        _log.fine('Unable to prepare an adjacent photo for casting', error, stack);
      }
      if (generation != _selectionGeneration || !isConnected) {
        return;
      }
    }
    _refreshPhoto(current);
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
    _mediaServer.unpublish();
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

class _CastVideo {
  final String contentId;
  final String contentUrl;
  final String contentType;

  const _CastVideo(this.contentId, this.contentUrl, this.contentType);
}
