import 'dart:async';

import 'package:cast/device.dart';
import 'package:cast/session.dart';
import 'package:drift/drift.dart' show DatabaseConnection;
import 'package:drift/native.dart';
import 'package:fake_async/fake_async.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/config/app_config.dart';
import 'package:immich_mobile/domain/models/store.model.dart';
import 'package:immich_mobile/domain/services/store.service.dart';
import 'package:immich_mobile/entities/store.entity.dart';
import 'package:immich_mobile/infrastructure/repositories/settings.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/store.repository.dart';
import 'package:immich_mobile/models/server_info/server_config.model.dart';
import 'package:immich_mobile/models/sessions/session_create_response.model.dart';
import 'package:immich_mobile/providers/infrastructure/settings.provider.dart';
import 'package:immich_mobile/repositories/gcast.repository.dart';
import 'package:immich_mobile/repositories/sessions_api.repository.dart';
import 'package:immich_mobile/services/gcast.service.dart';
import 'package:immich_mobile/services/server_info.service.dart';
import 'package:mocktail/mocktail.dart';
import 'package:openapi/api.dart' show Permission;

import '../unit/factories/remote_asset_factory.dart';

class _RecordingCastRepository extends GCastRepository {
  String? launchedAppId;
  final messages = <(String, Map<String, dynamic>)>[];

  @override
  Future<void> connect(CastDevice device, String customReceiverAppId) async {
    launchedAppId = customReceiverAppId;
  }

  @override
  void sendMessage(String namespace, Map<String, dynamic> message) {
    messages.add((namespace, message));
  }

  @override
  Future<void> disconnect() async {}
}

class _MockSessionsAPIRepository extends Mock implements SessionsAPIRepository {}

class _MockServerInfoService extends Mock implements ServerInfoService {}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late Drift db;
  late StoreService store;
  late _RecordingCastRepository repository;
  late _MockSessionsAPIRepository sessions;
  late GCastService service;

  const device = CastDevice(serviceName: 'test', name: 'TV', host: 'localhost', port: 8009, extras: {'fn': 'TV'});

  setUpAll(() async {
    db = Drift(DatabaseConnection(NativeDatabase.memory(), closeStreamsSynchronously: true));
    store = await StoreService.init(storeRepository: StoreRepository(db), listenUpdates: false);
    await SettingsRepository.ensureInitialized(db);
    await Store.put(StoreKey.serverEndpoint, 'https://immich.example/api');
  });

  tearDownAll(() async {
    await SettingsRepository.reset();
    await store.dispose();
    await db.close();
  });

  SessionCreateResponse createdSession(String assetId) => SessionCreateResponse(
    createdAt: DateTime.now().toIso8601String(),
    current: false,
    deviceOS: 'Google Cast',
    deviceType: 'Cast',
    expiresAt: DateTime.now().add(const Duration(minutes: 15)).toIso8601String(),
    id: '$assetId-session',
    token: '$assetId token',
    updatedAt: DateTime.now().toIso8601String(),
  );

  Future<void> connect(String appId) async {
    repository = _RecordingCastRepository();
    sessions = _MockSessionsAPIRepository();
    service = GCastService(
      repository,
      sessions,
      () async => appId,
      mimeTypeResolver: (url, _) async => url.contains('/video/') ? 'video/mp4' : 'image/jpeg',
    );
    when(
      () => sessions.createSession(
        any(),
        any(),
        duration: any(named: 'duration'),
        permissions: any(named: 'permissions'),
        assetId: any(named: 'assetId'),
      ),
    ).thenAnswer((invocation) async => createdSession(invocation.namedArguments[#assetId] as String));
    when(() => sessions.deleteSession(any())).thenAnswer((_) async {});
    await service.connect(device);
  }

  List<String> createdAssetIds() => verify(
    () => sessions.createSession(
      'Cast',
      'Google Cast',
      duration: any(named: 'duration'),
      permissions: [Permission.assetPeriodView],
      assetId: captureAny(named: 'assetId'),
    ),
  ).captured.cast<String>();

  Future<void> loadVideo(RemoteAsset video) async {
    await service.loadMedia(video, false);
  }

  tearDown(() async {
    await service.disconnect();
  });

  test('custom receiver gets signed photo messages and adjacent photos', () async {
    await connect('A2AE3577');
    final current = RemoteAssetFactory.create(id: 'current');
    final previous = RemoteAssetFactory.create(id: 'previous');
    final next = RemoteAssetFactory.create(id: 'next');

    await service.loadMedia(current, false);
    expect(repository.launchedAppId, 'A2AE3577');
    expect(repository.messages.single.$1, GCastService.photoNamespace);
    final first = repository.messages.single.$2;
    expect(first['type'], 'SHOW_PHOTO');
    expect((first['current'] as Map)['url'], contains('sessionKey=current+token'));
    expect((first['current'] as Map)['fallbackUrl'], contains('size=thumbnail'));

    await service.setPhotoNeighbors(current, previous, next);
    final updated = repository.messages.last.$2;
    expect((updated['current'] as Map)['url'], contains('sessionKey=current+token'));
    expect((updated['previous'] as Map)['url'], allOf(contains('/previous/'), contains('sessionKey=previous+token')));
    expect((updated['next'] as Map)['url'], allOf(contains('/next/'), contains('sessionKey=next+token')));
    repository.onCastMessage?.call({'type': 'PHOTO_READY', 'requestId': updated['requestId']});
    expect(service.currentAssetId, current.id);

    await service.loadMedia(current, false);
    expect(repository.messages, hasLength(2));

    service.stop();
    expect(repository.messages.last.$1, GCastService.photoNamespace);
    expect(repository.messages.last.$2['type'], 'CLEAR_PHOTO');
  });

  test('creates one view-only session per photo and reuses it when navigating', () async {
    await connect('A2AE3577');
    final a = RemoteAssetFactory.create(id: 'a');
    final b = RemoteAssetFactory.create(id: 'b');
    final c = RemoteAssetFactory.create(id: 'c');

    await service.loadMedia(a, false);
    await service.setPhotoNeighbors(a, null, b);
    await service.loadMedia(b, false);
    await service.setPhotoNeighbors(b, a, c);

    expect(createdAssetIds(), ['a', 'b', 'c']);
  });

  test('sends a photo without an adjacent photo it cannot get a session for', () async {
    await connect('A2AE3577');
    when(
      () => sessions.createSession(
        any(),
        any(),
        duration: any(named: 'duration'),
        permissions: any(named: 'permissions'),
        assetId: 'next',
      ),
    ).thenThrow(StateError('no access'));
    final current = RemoteAssetFactory.create(id: 'current');

    await service.loadMedia(current, false);
    await service.setPhotoNeighbors(current, null, RemoteAssetFactory.create(id: 'next'));

    expect(repository.messages.last.$2, contains('current'));
    expect(repository.messages.last.$2, isNot(contains('next')));
  });

  test('revokes sessions of photos that are no longer cast or adjacent', () {
    fakeAsync((async) {
      unawaited(connect('A2AE3577'));
      async.flushMicrotasks();
      final a = RemoteAssetFactory.create(id: 'a');
      final b = RemoteAssetFactory.create(id: 'b');
      unawaited(service.loadMedia(a, false));
      async.flushMicrotasks();
      unawaited(service.loadMedia(b, false));
      async.flushMicrotasks();
      unawaited(service.setPhotoNeighbors(b, null, null));
      async.elapse(const Duration(seconds: 10));

      verify(() => sessions.deleteSession('a-session')).called(1);
      verifyNever(() => sessions.deleteSession('b-session'));

      service.stop();
      async.elapse(const Duration(seconds: 10));
      verify(() => sessions.deleteSession('b-session')).called(1);
    });
  });

  test('preloads the photos next to a video without reloading it', () async {
    await connect('A2AE3577');
    final video = RemoteAssetFactory.create(id: 'video', type: AssetType.video);
    final next = RemoteAssetFactory.create(id: 'next');

    await loadVideo(video);
    await service.setPhotoNeighbors(video, null, next);

    expect(repository.messages, hasLength(2));
    final (namespace, message) = repository.messages.last;
    expect(namespace, GCastService.photoNamespace);
    expect(message['type'], 'PRELOAD_PHOTOS');
    expect(message, isNot(contains('previous')));
    expect((message['next'] as Map)['url'], allOf(contains('/next/'), contains('sessionKey=next+token')));

    await service.loadMedia(next, false);
    expect(createdAssetIds(), ['video', 'next']);
  });

  test('preloads nearby photos after the adjacent ones and keeps their sessions', () async {
    await connect('A2AE3577');
    final [a, b, c] = [
      for (final id in ['a', 'b', 'c']) RemoteAssetFactory.create(id: id),
    ];

    await service.loadMedia(a, false);
    await service.setPhotoNeighbors(a, null, b, nearby: [c]);

    expect(repository.messages[1].$2['type'], 'SHOW_PHOTO');
    final message = repository.messages.last.$2;
    expect(message['type'], 'PRELOAD_PHOTOS');
    expect((message['nearby'] as List).map((photo) => (photo as Map)['url']), [contains('/c/')]);

    await service.loadMedia(b, false);
    await service.setPhotoNeighbors(b, a, c);
    expect(createdAssetIds(), ['a', 'b', 'c']);
  });

  test('keeps the session of a video when its adjacent photos are set', () {
    fakeAsync((async) {
      unawaited(connect('A2AE3577'));
      async.flushMicrotasks();
      final video = RemoteAssetFactory.create(id: 'video', type: AssetType.video);
      unawaited(loadVideo(video));
      async.flushMicrotasks();
      unawaited(service.setPhotoNeighbors(video, null, null));
      async.elapse(const Duration(seconds: 10));

      verifyNever(() => sessions.deleteSession('video-session'));
      service.stop();
      async.elapse(const Duration(seconds: 10));
    });
  });

  test('custom receiver gets a repeating video queue with the native loop flag', () async {
    await connect('A2AE3577');
    final video = RemoteAssetFactory.create(id: 'video', type: AssetType.video);

    await loadVideo(video);
    final (namespace, message) = repository.messages.single;
    expect(namespace, CastSession.kNamespaceMedia);
    expect(message['type'], 'QUEUE_LOAD');
    expect(message['repeatMode'], 'REPEAT_SINGLE');
    final media = ((message['items'] as List).single as Map)['media'] as Map;
    expect(media['customData'], {'immichLoop': true});
    expect(media['contentId'], contains('sessionKey=video+token'));
  });

  test('failed direct video retries HLS once with the original media identity', () async {
    await connect('A2AE3577');
    final asset = RemoteAssetFactory.create(id: 'video', type: AssetType.video);
    await service.loadMedia(asset, false);
    final direct = repository.messages.last.$2;
    final directMedia = (direct['items'] as List).first['media'] as Map;
    repository.onCastMessage?.call({'type': 'LOAD_FAILED', 'requestId': direct['requestId']});
    await Future<void>.delayed(Duration.zero);
    final fallback = repository.messages.last.$2;
    final hlsMedia = (fallback['items'] as List).first['media'] as Map;
    expect(hlsMedia['contentId'], directMedia['contentId']);
    expect(hlsMedia['contentUrl'], contains('/video/stream/main.m3u8?sessionKey=video+token'));
    expect(hlsMedia['contentType'], 'application/vnd.apple.mpegurl');
    final count = repository.messages.length;
    repository.onCastMessage?.call({'type': 'LOAD_FAILED', 'requestId': fallback['requestId']});
    await Future<void>.delayed(Duration.zero);
    expect(repository.messages, hasLength(count));
  });

  test('HLS fallback resumes after a playback error and does not retry after a photo selection', () async {
    await connect('A2AE3577');
    await service.loadMedia(RemoteAssetFactory.create(id: 'video', type: AssetType.video), false);
    final media = (repository.messages.last.$2['items'] as List).first['media'] as Map;
    repository.onCastMessage?.call({
      'type': 'MEDIA_STATUS',
      'status': [
        {'media': media, 'mediaSessionId': 1, 'playerState': 'PLAYING', 'currentTime': 42},
      ],
    });
    repository.onCastMessage?.call({
      'type': 'MEDIA_STATUS',
      'status': [
        {'media': media, 'mediaSessionId': 1, 'playerState': 'IDLE', 'idleReason': 'ERROR'},
      ],
    });
    await Future<void>.delayed(Duration.zero);
    expect((repository.messages.last.$2['items'] as List).first['startTime'], 42);
    await service.loadMedia(RemoteAssetFactory.create(id: 'photo'), false);
    final count = repository.messages.length;
    repository.onCastMessage?.call({
      'type': 'MEDIA_STATUS',
      'status': [
        {'media': media, 'mediaSessionId': 1, 'playerState': 'IDLE', 'idleReason': 'ERROR'},
      ],
    });
    await Future<void>.delayed(Duration.zero);
    expect(repository.messages, hasLength(count));
  });

  test('stopping cancels a video still waiting for credentials', () async {
    await connect('A2AE3577');
    final pendingSession = Completer<SessionCreateResponse>();
    when(
      () => sessions.createSession(
        'Cast',
        'Google Cast',
        duration: any(named: 'duration'),
        permissions: any(named: 'permissions'),
        assetId: 'video',
      ),
    ).thenAnswer((_) => pendingSession.future);

    final loading = service.loadMedia(RemoteAssetFactory.create(id: 'video', type: AssetType.video), false);
    service.stop();
    final count = repository.messages.length;
    pendingSession.complete(createdSession('video'));
    await loading;

    expect(repository.messages, hasLength(count));
    expect(service.currentAssetId, isNull);
  });

  test('returning to the displayed photo supersedes another pending photo', () async {
    await connect('A2AE3577');
    final first = RemoteAssetFactory.create(id: 'first');
    final second = RemoteAssetFactory.create(id: 'second');
    await service.loadMedia(first, false);
    repository.onCastMessage?.call({'type': 'PHOTO_READY', 'requestId': repository.messages.last.$2['requestId']});

    await service.loadMedia(second, false);
    final secondRequestId = repository.messages.last.$2['requestId'];
    await service.loadMedia(first, false);
    expect(repository.messages, hasLength(3));
    expect((repository.messages.last.$2['current'] as Map)['url'], contains('/first/'));

    repository.onCastMessage?.call({'type': 'PHOTO_READY', 'requestId': secondRequestId});
    expect(service.currentAssetId, first.id);
    repository.onCastMessage?.call({'type': 'PHOTO_READY', 'requestId': repository.messages.last.$2['requestId']});
    expect(service.currentAssetId, first.id);
  });

  test('a stopped video status cannot discard a pending photo acknowledgement', () async {
    await connect('A2AE3577');
    final photo = RemoteAssetFactory.create(id: 'photo');
    await service.loadMedia(photo, false);
    final requestId = repository.messages.last.$2['requestId'];
    repository.onCastMessage?.call({
      'type': 'MEDIA_STATUS',
      'status': [
        {'playerState': 'IDLE', 'idleReason': 'ERROR', 'mediaSessionId': 1},
      ],
    });
    repository.onCastMessage?.call({'type': 'PHOTO_READY', 'requestId': requestId});
    expect(service.currentAssetId, photo.id);
  });

  test('disconnecting immediately prevents further loads', () async {
    await connect('A2AE3577');
    final disconnected = service.disconnect();
    expect(service.isConnected, isFalse);
    await service.loadMedia(RemoteAssetFactory.create(id: 'photo'), false);
    await disconnected;
    expect(repository.messages, isEmpty);
  });

  test('phone volume keys change receiver volume while casting a video', () async {
    await connect('A2AE3577');
    repository.onCastMessage?.call({
      'type': 'RECEIVER_STATUS',
      'status': {
        'volume': {'level': 0.4, 'muted': false, 'stepInterval': 0.1},
      },
    });

    service.changeReceiverVolume(1);
    expect(repository.messages, isEmpty);

    await loadVideo(RemoteAssetFactory.create(id: 'video', type: AssetType.video));
    service.changeReceiverVolume(1);
    expect(repository.messages.last.$1, CastSession.kNamespaceReceiver);
    expect(repository.messages.last.$2['type'], 'SET_VOLUME');
    expect((repository.messages.last.$2['volume'] as Map)['level'], closeTo(0.5, 0.0001));

    repository.onCastMessage?.call({
      'type': 'RECEIVER_STATUS',
      'status': {
        'volume': {'level': 0.4, 'muted': false, 'stepInterval': 0.1},
      },
    });
    service.changeReceiverVolume(1);
    expect((repository.messages.last.$2['volume'] as Map)['level'], closeTo(0.6, 0.0001));

    service.changeReceiverVolume(-1);
    expect((repository.messages.last.$2['volume'] as Map)['level'], closeTo(0.5, 0.0001));

    service.stop();
    final count = repository.messages.length;
    service.changeReceiverVolume(1);
    expect(repository.messages, hasLength(count));
  });

  test('fixed receiver volume leaves phone volume keys alone', () async {
    await connect('A2AE3577');
    repository.onCastMessage?.call({
      'type': 'RECEIVER_STATUS',
      'status': {
        'volume': {'level': 0.4, 'controlType': 'FIXED'},
      },
    });

    await loadVideo(RemoteAssetFactory.create(id: 'video', type: AssetType.video));
    final count = repository.messages.length;
    service.changeReceiverVolume(1);
    expect(repository.messages, hasLength(count));
  });

  for (final appId in ['', '   ']) {
    test('refuses to connect without a custom receiver ID ($appId)', () async {
      await expectLater(connect(appId), throwsStateError);
      expect(repository.launchedAppId, isNull);
      expect(service.isConnected, isFalse);
      expect(repository.messages, isEmpty);
    });
  }

  test('trims the configured custom receiver ID', () async {
    await connect(' A2AE3577 ');
    expect(repository.launchedAppId, 'A2AE3577');
  });
  group('client configuration', () {
    Future<void> useConfig(AppConfig config, {String serverReceiverAppId = ''}) async {
      repository = _RecordingCastRepository();
      final serverInfo = _MockServerInfoService();
      when(serverInfo.getServerConfig).thenAnswer(
        (_) async => ServerConfig(
          castReceiverAppId: serverReceiverAppId,
          trashDays: 30,
          oauthButtonText: '',
          externalDomain: '',
          mapDarkStyleUrl: '',
          mapLightStyleUrl: '',
        ),
      );
      final container = ProviderContainer(
        overrides: [
          appConfigProvider.overrideWithValue(config),
          gCastRepositoryProvider.overrideWithValue(repository),
          sessionsAPIRepositoryProvider.overrideWithValue(_MockSessionsAPIRepository()),
          serverInfoServiceProvider.overrideWithValue(serverInfo),
        ],
      );
      addTearDown(container.dispose);
      service = container.read(gCastServiceProvider);
      await service.connect(device);
    }

    test('uses the server receiver by default', () async {
      await useConfig(const AppConfig(castEnabled: true), serverReceiverAppId: ' SERVER01 ');
      expect(repository.launchedAppId, 'SERVER01');
    });

    test('local override wins over the server receiver', () async {
      await useConfig(
        const AppConfig(castEnabled: true, castReceiverAppId: ' LOCAL001 '),
        serverReceiverAppId: 'SERVER01',
      );
      expect(repository.launchedAppId, 'LOCAL001');
    });

    test('requires a receiver from the server or a local override', () async {
      await expectLater(useConfig(const AppConfig(castEnabled: true, castReceiverAppId: '   ')), throwsStateError);
      expect(repository.launchedAppId, isNull);
    });

    test('casting is disabled by default', () async {
      await expectLater(useConfig(const AppConfig()), throwsStateError);
      expect(repository.launchedAppId, isNull);
    });
  });
}
