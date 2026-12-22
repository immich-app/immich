import 'package:cast/session.dart';
import 'package:drift/drift.dart' as drift;
import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/store.model.dart';
import 'package:immich_mobile/domain/services/store.service.dart';
import 'package:immich_mobile/infrastructure/repositories/store.repository.dart';
import 'package:immich_mobile/models/sessions/session_create_response.model.dart';
import 'package:immich_mobile/repositories/gcast.repository.dart';
import 'package:immich_mobile/repositories/sessions_api.repository.dart';
import 'package:immich_mobile/services/gcast.service.dart';
import 'package:mocktail/mocktail.dart';
import 'package:openapi/api.dart' show Permission;

import '../../repository.mocks.dart';
import '../factories/remote_asset_factory.dart';

class _MockGCastRepository extends Mock implements GCastRepository {}

class _MockSessionsApiRepository extends Mock implements SessionsAPIRepository {}

void main() {
  late Drift db;
  late GCastService sut;
  late _MockGCastRepository gCastRepository;
  late _MockSessionsApiRepository sessionsApiRepository;
  late MockAssetApiRepository assetApiRepository;

  setUpAll(() async {
    TestWidgetsFlutterBinding.ensureInitialized();
    db = Drift(drift.DatabaseConnection(NativeDatabase.memory(), closeStreamsSynchronously: true));
    await StoreService.init(storeRepository: StoreRepository(db));
    await StoreService.I.put(StoreKey.serverEndpoint, 'https://immich.example/api');
  });

  tearDownAll(() async {
    await StoreService.I.clear();
    await db.close();
  });

  setUp(() {
    gCastRepository = _MockGCastRepository();
    sessionsApiRepository = _MockSessionsApiRepository();
    assetApiRepository = MockAssetApiRepository();
    sut = GCastService(gCastRepository, sessionsApiRepository, assetApiRepository)..isConnected = true;

    when(
      () => sessionsApiRepository.createSession(
        any(),
        any(),
        duration: any(named: 'duration'),
        permissions: any(named: 'permissions'),
      ),
    ).thenAnswer(
      (_) async => SessionCreateResponse(
        createdAt: DateTime.now().toIso8601String(),
        updatedAt: DateTime.now().toIso8601String(),
        expiresAt: DateTime.now().add(const Duration(minutes: 15)).toIso8601String(),
        current: false,
        deviceOS: 'Google Cast',
        deviceType: 'Cast',
        id: 'session-id',
        token: 'cast-token',
      ),
    );
    when(() => assetApiRepository.getAssetMIMEType(any())).thenAnswer((_) async => 'image/jpeg');
  });

  tearDown(() => sut.stop());

  Uri castedUrl() {
    final message =
        verify(() => gCastRepository.sendMessage(CastSession.kNamespaceMedia, captureAny())).captured.first
            as Map<String, dynamic>;
    return Uri.parse((message['media'] as Map<String, dynamic>)['contentUrl'] as String);
  }

  group('GCastService.loadMedia', () {
    test('creates a session that can only view assets', () async {
      await sut.loadMedia(RemoteAssetFactory.create(), false);

      verify(
        () => sessionsApiRepository.createSession(
          'Cast',
          'Google Cast',
          duration: 900,
          permissions: [Permission.assetPeriodView],
        ),
      ).called(1);
    });

    test('casts the preview of a photo', () async {
      final asset = RemoteAssetFactory.create();

      await sut.loadMedia(asset, false);

      final url = castedUrl();
      expect(url.path, '/api/assets/${asset.id}/thumbnail');
      expect(url.queryParameters, containsPair('size', 'preview'));
      expect(url.queryParameters, containsPair('sessionKey', 'cast-token'));
    });

    test('casts the playback file of a video', () async {
      final asset = RemoteAssetFactory.create(type: AssetType.video);

      await sut.loadMedia(asset, false);

      expect(castedUrl().path, '/api/assets/${asset.id}/video/playback');
    });
  });
}
