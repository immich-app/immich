import 'dart:async';

import 'package:flutter/services.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/events.model.dart';
import 'package:immich_mobile/domain/utils/airplay.dart';
import 'package:immich_mobile/domain/utils/event_stream.dart';
import 'package:immich_mobile/extensions/platform_extensions.dart';
import 'package:immich_mobile/platform/airplay_api.g.dart';
import 'package:immich_mobile/providers/asset_viewer/asset_viewer.provider.dart';
import 'package:immich_mobile/providers/cast.provider.dart';
import 'package:immich_mobile/providers/infrastructure/platform.provider.dart';
import 'package:immich_mobile/providers/routes.provider.dart';
import 'package:immich_mobile/repositories/sessions_api.repository.dart';
import 'package:immich_mobile/utils/image_url_builder.dart';
import 'package:logging/logging.dart';

bool canUseAirPlay(BaseAsset? asset) =>
    asset is RemoteAsset && !asset.isLocked && !asset.isTrashed && (asset.isImage || asset.isVideo);

typedef AirPlayState = ({BaseAsset asset, AirPlayQuality quality});

final airPlayProvider = NotifierProvider<AirPlayNotifier, AirPlayState?>(AirPlayNotifier.new);
final isAirPlayActiveProvider = airPlayProvider.select((state) => state != null);

final airPlayAssetProvider = Provider.autoDispose<BaseAsset?>((ref) {
  if (!CurrentPlatform.isIOS || ref.watch(inLockedViewProvider) || ref.watch(castProvider.select((s) => s.isCasting))) {
    return null;
  }

  final asset = ref.watch(assetViewerProvider.select((s) => s.currentAsset));
  return canUseAirPlay(asset) ? asset : null;
});

class AirPlayNotifier extends Notifier<AirPlayState?> implements AirPlayFlutterApi {
  static final _log = Logger('AirPlayNotifier');

  late AirPlayHostApi _api;
  int _nextRequestId = 1;
  int? _activeRequestId;
  _CastSession? _session;

  @override
  AirPlayState? build() {
    _api = ref.watch(airPlayApiProvider);
    AirPlayFlutterApi.setUp(this);
    ref.onDispose(() {
      AirPlayFlutterApi.setUp(null);
      unawaited(_stopPlayback());
    });
    return null;
  }

  @override
  void onRouteAvailable() {
    EventStream.shared.emit(const AirPlayRouteAvailableEvent());
  }

  @override
  Future<void> onRenew(int requestId) async {
    final current = state;
    if (requestId == _activeRequestId && current != null && current.asset.isVideo) {
      await _load(current, resume: true);
    }
  }

  @override
  Future<void> onStopped(int requestId) async {
    if (requestId == _activeRequestId) {
      state = null;
      await _stopPlayback(nativeStopped: true);
    }
  }

  Future<bool> canAutoStart() async {
    if (state != null) {
      return false;
    }
    final nextId = _nextRequestId;
    try {
      return await _api.canStart() && nextId == _nextRequestId;
    } on PlatformException {
      return false;
    }
  }

  Future<void> show(BaseAsset asset, {bool start = false}) async {
    final current = state;
    if (!canUseAirPlay(asset) || (!start && current == null) || current?.asset.id == asset.id) {
      return;
    }
    await _load((asset: asset, quality: current?.quality ?? .transcoded));
  }

  Future<void> changeQuality(AirPlayQuality quality) async {
    final current = state;
    if (current == null || !current.asset.isVideo || quality == current.quality) {
      return;
    }
    await _load((asset: current.asset, quality: quality), resume: true);
  }

  Future<void> toggle() async {
    if (state == null) {
      return;
    }
    try {
      await _api.toggle();
    } on PlatformException catch (error) {
      _log.warning('Could not toggle AirPlay playback', error.code);
    }
  }

  Future<void> stop() {
    state = null;
    return _stopPlayback();
  }

  Future<void> _stopPlayback({bool nativeStopped = false}) async {
    _nextRequestId++;
    if (_activeRequestId == null) {
      return;
    }

    _activeRequestId = null;
    final session = _session;
    _session = null;
    try {
      if (!nativeStopped) {
        await _api.stop();
      }
    } on PlatformException catch (error) {
      _log.warning('Could not stop AirPlay playback', error.code);
    } finally {
      await session?.revoke();
    }
  }

  Future<void> _load(AirPlayState playback, {bool resume = false}) async {
    final id = _nextRequestId++;
    _activeRequestId = id;
    state = playback;

    _CastSession? previous;
    try {
      final asset = playback.asset;
      final String url;
      _CastSession? session;
      if (asset.isVideo) {
        url = _videoUrl(asset.id, playback.quality);
        session = await _CastSession.open(ref.read(sessionsAPIRepositoryProvider), asset.duration, resume: resume);
        if (id != _activeRequestId) {
          await session.revoke();
          return;
        }
      } else {
        url = getThumbnailUrlForRemoteId(asset.id, type: .preview, edited: asset.isEdited);
      }

      previous = _session;
      _session = session;
      await _api.load(url, requestId: id, video: session?.video);
    } catch (_) {
      if (id == _activeRequestId) {
        await stop();
      }
    } finally {
      await previous?.revoke();
    }
  }

  String _videoUrl(String assetId, AirPlayQuality quality) {
    final endpoint = switch (quality) {
      .transcoded => getPlaybackUrlForRemoteId(assetId),
      .original => getOriginalUrlForRemoteId(assetId, edited: false),
    };
    return airPlayPlayback(Uri.parse(endpoint), quality: quality).toString();
  }
}

class _CastSession {
  final SessionsAPIRepository _repository;
  final String _id;
  final AirPlayVideoSession video;

  const _CastSession(this._repository, this._id, this.video);

  static Future<_CastSession> open(SessionsAPIRepository repository, Duration duration, {required bool resume}) async {
    final lifetime = airPlayLifetime(duration).inSeconds;
    final response = await repository.createSession('Cast', 'AirPlay', duration: lifetime);
    final video = AirPlayVideoSession(token: response.token, lifetimeSeconds: lifetime, resume: resume);
    final session = _CastSession(repository, response.id, video);
    if (response.expiresAt == null || response.token.isEmpty) {
      await session.revoke();
      throw const FormatException('Invalid AirPlay session');
    }
    return session;
  }

  Future<void> revoke() async {
    try {
      await _repository.deleteSession(_id);
    } catch (_) {
      return;
    }
  }
}
