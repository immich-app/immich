import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/events.model.dart';
import 'package:immich_mobile/domain/models/store.model.dart';
import 'package:immich_mobile/domain/services/store.service.dart';
import 'package:immich_mobile/domain/utils/airplay.dart';
import 'package:immich_mobile/domain/utils/event_stream.dart';
import 'package:immich_mobile/models/sessions/session_create_response.model.dart';
import 'package:immich_mobile/platform/airplay_api.g.dart';
import 'package:immich_mobile/providers/airplay.provider.dart';
import 'package:immich_mobile/providers/infrastructure/platform.provider.dart';
import 'package:immich_mobile/repositories/sessions_api.repository.dart';
import 'package:mocktail/mocktail.dart';

import '../../infrastructure/repository.mock.dart';
import '../factories/local_asset_factory.dart';
import '../factories/remote_asset_factory.dart';

class _MockSessionsRepository extends Mock implements SessionsAPIRepository {}

class _AirPlayApi extends Fake implements AirPlayHostApi {
  final loads = <({int id, String url, AirPlayVideoSession? video})>[];
  Future<bool> available = Future.value(false);
  bool rejectLoad = false;
  int stops = 0;

  @override
  Future<bool> canStart() => available;

  @override
  Future<void> load(String url, {required int requestId, AirPlayVideoSession? video}) async {
    if (rejectLoad) {
      throw PlatformException(code: 'AIRPLAY_UNAVAILABLE');
    }
    loads.add((id: requestId, url: url, video: video));
  }

  @override
  Future<void> stop() async {
    stops++;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('AirPlay sessions', () {
    final photo = RemoteAssetFactory.create();
    final video = RemoteAssetFactory.create(type: .video);
    late _MockSessionsRepository sessions;
    late ProviderContainer container;
    late AirPlayNotifier cast;
    late _AirPlayApi api;
    late int created;

    SessionCreateResponse session(String id, {String? expiry = '2030-01-01T00:00:00Z'}) => SessionCreateResponse(
      createdAt: '',
      current: false,
      deviceOS: 'AirPlay',
      deviceType: 'Cast',
      id: id,
      token: 'token-$id',
      expiresAt: expiry,
      updatedAt: '',
    );

    setUp(() async {
      final store = MockStoreRepository();
      when(store.getAll).thenAnswer((_) async => [const StoreDto(StoreKey.serverEndpoint, 'https://example.org/api')]);
      await StoreService.init(storeRepository: store, listenUpdates: false);
      sessions = _MockSessionsRepository();
      created = 0;
      api = _AirPlayApi();
      when(
        () => sessions.createSession('Cast', 'AirPlay', duration: any(named: 'duration')),
      ).thenAnswer((_) async => session('id${++created}'));
      when(() => sessions.deleteSession(any())).thenAnswer((_) async {});
      container = ProviderContainer(
        overrides: [
          airPlayApiProvider.overrideWithValue(api),
          sessionsAPIRepositoryProvider.overrideWithValue(sessions),
        ],
      );
      cast = container.read(airPlayProvider.notifier);
    });

    tearDown(() async {
      container.dispose();
      await StoreService.I.dispose();
    });

    test('ignores unsupported assets before and during playback', () async {
      final locked = RemoteAssetFactory.create(visibility: .locked);
      final trashed = RemoteAssetFactory.create(deletedAt: DateTime.now());

      await cast.show(LocalAssetFactory.create(), start: true);
      await cast.show(RemoteAssetFactory.create(type: .audio), start: true);
      await cast.show(locked, start: true);
      await cast.show(trashed, start: true);
      expect(api.loads, isEmpty);
      expect(container.read(isAirPlayActiveProvider), isFalse);

      await cast.show(photo, start: true);
      await cast.show(locked);
      await cast.show(trashed);
      expect(container.read(airPlayProvider)?.asset, photo);
      expect(api.loads, hasLength(1));
    });

    test('ignores repeated selections and changes outside a session', () async {
      await cast.show(photo);
      expect(api.loads, isEmpty);

      await cast.show(photo, start: true);
      await cast.show(photo);
      expect(container.read(airPlayProvider)?.asset, photo);

      await cast.stop();
      await cast.show(video);

      expect(container.read(isAirPlayActiveProvider), isFalse);
      expect(created, 0);
      expect(api.loads, hasLength(1));
      expect(api.stops, 1);
    });

    test('a late video session cannot replace a newer photo', () async {
      final pending = Completer<SessionCreateResponse>();
      when(() => sessions.createSession('Cast', 'AirPlay', duration: 1800)).thenAnswer((_) => pending.future);

      final loading = cast.show(video, start: true);
      await cast.show(photo);
      pending.complete(session('old'));
      await loading;

      verify(() => sessions.deleteSession('old')).called(1);
      expect(container.read(airPlayProvider)?.asset, photo);
      expect(api.loads.single.url, contains(photo.id));
    });

    test('ignores a stale stop event after switching to a photo', () async {
      await cast.show(photo, start: true);
      await cast.show(video);
      final videoRequestId = api.loads.last.id;
      await cast.show(photo);
      await cast.onStopped(videoRequestId);

      expect(api.loads.map((load) => load.video != null), [false, true, false]);
      expect(container.read(airPlayProvider)?.asset, photo);
      verify(() => sessions.deleteSession('id1')).called(1);
    });

    test('disconnecting stops playback and revokes the active session', () async {
      await cast.show(video, start: true);
      await cast.onStopped(api.loads.single.id);

      expect(container.read(isAirPlayActiveProvider), isFalse);
      expect(api.stops, 0);
      verify(() => sessions.deleteSession('id1')).called(1);
    });

    test('can resume on the same route after a native failure while switching media', () async {
      api.available = Future.value(true);
      await cast.show(video, start: true);
      await cast.show(photo);
      await cast.onStopped(api.loads.last.id);

      expect(api.stops, 0);
      expect(await cast.canAutoStart(), isTrue);
      await cast.show(video, start: true);
      expect(container.read(airPlayProvider)?.asset, video);
      expect(api.loads, hasLength(3));
      verify(() => sessions.deleteSession('id1')).called(1);
    });

    test('only renews the active video session', () async {
      await cast.show(video.copyWith(durationMs: 3600000), start: true);
      final firstId = api.loads.single.id;
      expect(api.loads.single.video?.lifetimeSeconds, 4500);

      await cast.onRenew(firstId);
      final renewedId = api.loads.last.id;
      expect(api.loads.last.video?.resume, isTrue);
      expect(api.loads.last.video?.token, 'token-id2');
      verify(() => sessions.createSession('Cast', 'AirPlay', duration: 4500)).called(2);
      verify(() => sessions.deleteSession('id1')).called(1);

      await cast.onRenew(firstId);
      await cast.stop();
      await cast.onRenew(renewedId);
      expect(created, 2);
      verify(() => sessions.deleteSession('id2')).called(1);
    });

    test('quality survives renewal and resets after stop', () async {
      await cast.show(video, start: true);
      final base = 'https://example.org/api/assets/${video.id}';
      expect(api.loads.single.url, '$base/video/playback');

      await cast.changeQuality(.original);
      expect(api.loads.last.url, '$base/original?edited=false');
      expect(api.loads.last.video?.resume, isTrue);
      await cast.changeQuality(.original);
      expect(created, 2);

      await cast.onRenew(api.loads.last.id);
      expect(api.loads.last.url, '$base/original?edited=false');
      await cast.changeQuality(.transcoded);
      expect(api.loads.last.url, '$base/video/playback');
      await cast.changeQuality(.original);

      await cast.stop();
      await cast.show(video, start: true);
      expect(api.loads.last.url, '$base/video/playback');
    });

    test('rejects and revokes a session without an expiry', () async {
      when(
        () => sessions.createSession('Cast', 'AirPlay', duration: 1800),
      ).thenAnswer((_) async => session('invalid', expiry: null));
      await cast.show(video, start: true);
      verify(() => sessions.deleteSession('invalid')).called(1);
      expect(container.read(airPlayProvider), isNull);
      expect(api.stops, 1);
    });

    test('revokes the video session if the player rejects the load', () async {
      api.rejectLoad = true;
      await cast.show(video, start: true);

      expect(container.read(isAirPlayActiveProvider), isFalse);
      verify(() => sessions.deleteSession('id1')).called(1);
    });

    test('a failed replacement revokes the active session', () async {
      await cast.show(video, start: true);
      when(() => sessions.createSession('Cast', 'AirPlay', duration: 1800)).thenThrow(Exception());
      await cast.changeQuality(.original);
      expect(container.read(airPlayProvider), isNull);
      verify(() => sessions.deleteSession('id1')).called(1);
    });

    test('notifies the viewer when an AirPlay route becomes available', () async {
      expect(await cast.canAutoStart(), isFalse);

      final event = EventStream.shared.where<AirPlayRouteAvailableEvent>().first;
      api.available = Future.value(true);
      cast.onRouteAvailable();
      await event.timeout(const Duration(seconds: 2));
      expect(await cast.canAutoStart(), isTrue);
    });

    for (final (action, cancel) in [
      ('calling stop', () => cast.stop()),
      ('disposing the container', () async => container.dispose()),
    ]) {
      test('ignores a pending route check after $action', () async {
        final pending = Completer<bool>();
        api.available = pending.future;
        final ready = cast.canAutoStart();

        await cancel();
        pending.complete(true);

        expect(await ready, isFalse);
        expect(api.stops, 0);
      });
    }

    test('stopping while a video is loading revokes the session when it arrives', () async {
      final pending = Completer<SessionCreateResponse>();
      when(() => sessions.createSession('Cast', 'AirPlay', duration: 1800)).thenAnswer((_) => pending.future);
      final loading = cast.show(video, start: true);

      await cast.stop();
      pending.complete(session('late'));
      await loading;

      expect(api.loads, isEmpty);
      expect(container.read(airPlayProvider), isNull);
      verify(() => sessions.deleteSession('late')).called(1);
    });
  });

  test('removes any pre-existing credentials from the base URL', () {
    final url = Uri.parse('https://example.org:8443/api/assets/id/video/playback?edited=true&key=a&sessionKey=b');
    expect(airPlayPlayback(url).toString(), 'https://example.org:8443/api/assets/id/video/playback');
  });

  test('original always requests unedited video and strips existing credentials', () {
    final url = Uri.parse('https://example.org/api/assets/id/original?edited=true&key=a&sessionKey=b');
    expect(
      airPlayPlayback(url, quality: .original).toString(),
      'https://example.org/api/assets/id/original?edited=false',
    );
  });

  test('rejects invalid endpoints', () {
    final playback = Uri.parse('https://example.org/api/assets/id/video/playback');
    expect(() => airPlayPlayback(playback, quality: .original), throwsFormatException);

    for (final url in [
      'http://example.org/assets/id/video/playback',
      'https://user@example.org/assets/id/video/playback',
      'file:///assets/id/video/playback',
      'https://example.org/assets/id/original',
      'https://example.org/assets/id/video/playback#fragment',
    ]) {
      expect(() => airPlayPlayback(Uri.parse(url)), throwsFormatException, reason: url);
    }
  });

  test('allows fifteen spare minutes and at least thirty minutes per session', () {
    expect(airPlayLifetime(Duration.zero), const Duration(minutes: 30));
    expect(airPlayLifetime(const Duration(seconds: 12)), const Duration(minutes: 30));
    expect(airPlayLifetime(const Duration(minutes: 15)), const Duration(minutes: 30));
    expect(airPlayLifetime(const Duration(hours: 3)), const Duration(minutes: 195));
  });
}
