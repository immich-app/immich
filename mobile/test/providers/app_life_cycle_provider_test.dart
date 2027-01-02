import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/enums.dart';
import 'package:immich_mobile/domain/models/config/app_config.dart';
import 'package:immich_mobile/domain/models/config/backup_config.dart';
import 'package:immich_mobile/domain/models/log.model.dart';
import 'package:immich_mobile/domain/models/store.model.dart';
import 'package:immich_mobile/domain/services/device_permission.service.dart';
import 'package:immich_mobile/domain/services/log.service.dart';
import 'package:immich_mobile/domain/services/store.service.dart';
import 'package:immich_mobile/models/auth/auth_state.model.dart';
import 'package:immich_mobile/models/server_info/server_version.model.dart';
import 'package:immich_mobile/providers/app_life_cycle.provider.dart';
import 'package:immich_mobile/providers/auth.provider.dart';
import 'package:immich_mobile/providers/background_sync.provider.dart';
import 'package:immich_mobile/providers/backup/backup.provider.dart';
import 'package:immich_mobile/providers/gallery_permission.provider.dart';
import 'package:immich_mobile/providers/infrastructure/memory.provider.dart';
import 'package:immich_mobile/providers/infrastructure/platform.provider.dart';
import 'package:immich_mobile/providers/infrastructure/settings.provider.dart';
import 'package:immich_mobile/providers/permission.provider.dart';
import 'package:immich_mobile/providers/server_info.provider.dart';
import 'package:immich_mobile/providers/websocket.provider.dart';
import 'package:immich_mobile/utils/upload_speed_calculator.dart';
import 'package:mocktail/mocktail.dart';
import 'package:permission_handler/permission_handler.dart';

import '../fixtures/user.stub.dart';
import '../infrastructure/repository.mock.dart';
import '../repository.mocks.dart';
import '../service.mocks.dart';

class FakeLogMessage extends Fake implements LogMessage {}

class TestAuthNotifier extends AuthNotifier {
  TestAuthNotifier(Ref ref)
    : super(
        MockAuthService(),
        MockApiService(),
        MockUserService(),
        MockSecureStorageService(),
        MockWidgetService(),
        ref,
      ) {
    state = const AuthState(
      userId: 'user-1',
      userEmail: 'user@example.com',
      name: 'User',
      profileImagePath: '',
      isAdmin: false,
      isAuthenticated: true,
    );
  }

  @override
  Future<String?> setOpenApiServiceEndpoint() async => 'http://test-server.com';
}

class TestWebsocketNotifier extends WebsocketNotifier {
  TestWebsocketNotifier(super.ref);

  int connectCount = 0;
  int disconnectCount = 0;
  bool throwOnConnect = true;
  final connectCalled = Completer<void>();

  @override
  void connect() {
    connectCount++;
    if (!connectCalled.isCompleted) {
      connectCalled.complete();
    }
    if (throwOnConnect) {
      throw StateError('unexpected websocket connection');
    }
  }

  @override
  void disconnect() => disconnectCount++;
}

class TestDriftBackupNotifier extends BackupNotifier {
  TestDriftBackupNotifier() : super(MockForegroundUploadService(), MockBackgroundUploadService(), UploadSpeedManager());

  int startCount = 0;

  @override
  Future<void> startForegroundBackup(String userId) async => startCount++;
}

class TestNotificationPermissionNotifier extends NotificationPermissionNotifier {
  @override
  Future<PermissionStatus> getNotificationPermission() async => state;
}

class TestGalleryPermissionNotifier extends GalleryPermissionNotifier {
  TestGalleryPermissionNotifier() : super(DevicePermissionService(MockPermissionRepository()));

  @override
  Future<DevicePermissionStatus> getGalleryPermissionStatus() async => state;
}

void main() {
  late LogService logService;
  late StoreService storeService;
  late Completer<ServerVersion?> serverVersion;
  late MockServerInfoService serverInfoService;
  late MockBackgroundWorkerLockService lockService;
  late MockBackgroundWorkerFgService fgService;
  late MockBackgroundSyncManager backgroundSync;
  late ProviderContainer container;
  late TestWebsocketNotifier websocket;
  late TestDriftBackupNotifier backup;
  late AppConfig appConfig;
  late AppLifeCycleNotifier lifeCycle;
  late Future<void> resume;
  late int serverVersionCount;
  late int memoryLaneBuilds;

  setUpAll(() async {
    final logRepository = MockLogRepository();
    final settingsRepository = MockSettingsRepository();
    registerFallbackValue(FakeLogMessage());
    when(() => logRepository.truncate(limit: any(named: 'limit'))).thenAnswer((_) async {});
    when(() => logRepository.insert(any())).thenAnswer((_) async => true);
    when(() => settingsRepository.appConfig).thenReturn(const AppConfig(logLevel: LogLevel.info));
    logService = await LogService.init(
      logRepository: logRepository,
      settingsRepository: settingsRepository,
      storeService: MockStoreService(),
      shouldBuffer: false,
    );
    final storeRepository = MockStoreRepository();
    when(() => storeRepository.getAll()).thenAnswer((_) async => [StoreDto(StoreKey.currentUser, UserStub.admin)]);
    storeService = await StoreService.init(storeRepository: storeRepository, listenUpdates: false);
  });

  tearDownAll(() async {
    await storeService.dispose();
    await logService.dispose();
  });

  setUp(() {
    serverVersion = Completer<ServerVersion?>();
    serverInfoService = MockServerInfoService();
    lockService = MockBackgroundWorkerLockService();
    fgService = MockBackgroundWorkerFgService();
    backgroundSync = MockBackgroundSyncManager();
    serverVersionCount = 0;
    memoryLaneBuilds = 0;
    backup = TestDriftBackupNotifier();
    appConfig = defaultConfig;

    when(() => serverInfoService.getServerVersion()).thenAnswer((_) {
      serverVersionCount++;
      return serverVersionCount == 1 ? serverVersion.future : Future<ServerVersion?>.value();
    });
    when(() => lockService.lock()).thenAnswer((_) async {});
    when(() => lockService.unlock()).thenAnswer((_) async {});
    when(() => fgService.wasLaunchedInBackground()).thenAnswer((_) async => false);
    when(() => backgroundSync.cancelResumeSyncs()).thenAnswer((_) async {});
    when(() => backgroundSync.syncLocal(full: any(named: 'full'))).thenAnswer((_) async => true);
    when(() => backgroundSync.syncRemote()).thenAnswer((_) async => true);
    when(() => backgroundSync.hashAssets()).thenAnswer((_) async {});
    when(() => backgroundSync.syncCloudIds()).thenAnswer((_) async {});
    when(() => backgroundSync.syncLinkedAlbum()).thenAnswer((_) async {});

    container = ProviderContainer(
      overrides: [
        authProvider.overrideWith(TestAuthNotifier.new),
        serverInfoProvider.overrideWith((_) => ServerInfoNotifier(serverInfoService)),
        websocketProvider.overrideWith((ref) {
          return websocket = TestWebsocketNotifier(ref);
        }),
        backupProvider.overrideWith((_) => backup),
        backgroundWorkerLockServiceProvider.overrideWithValue(lockService),
        backgroundWorkerFgServiceProvider.overrideWithValue(fgService),
        backgroundSyncProvider.overrideWithValue(backgroundSync),
        appConfigProvider.overrideWith((_) => appConfig),
        notificationPermissionProvider.overrideWith((_) => TestNotificationPermissionNotifier()),
        galleryPermissionNotifier.overrideWith((_) => TestGalleryPermissionNotifier()),
        memoryLaneProvider.overrideWith((_) {
          memoryLaneBuilds++;
          return const [];
        }),
      ],
    );
    lifeCycle = container.read(appStateProvider.notifier);
    container.read(websocketProvider);
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
  });

  tearDown(() {
    debugDefaultTargetPlatformOverride = null;
    container.dispose();
  });

  Future<void> startResume() async {
    await lifeCycle.handleAppPause();
    resume = lifeCycle.handleAppResume();
    await untilCalled(() => serverInfoService.getServerVersion());
  }

  Future<void> releaseResume() async {
    serverVersion.complete();
    await resume;
  }

  test('pause during resume does not reconnect websocket', () async {
    await startResume();
    await untilCalled(() => backgroundSync.syncLocal(full: false));
    await lifeCycle.handleAppPause();
    await releaseResume();

    expect(lifeCycle.state, AppLifeCycleEnum.paused);
    expect(serverVersionCount, 1);
    expect(websocket.disconnectCount, 2);
    expect(websocket.connectCount, 0);
  });

  test('local sync starts before the server answers', () async {
    websocket.throwOnConnect = false;
    await startResume();
    await untilCalled(() => backgroundSync.syncLocal(full: false));
    verifyNever(() => backgroundSync.syncRemote());

    await releaseResume();
    verify(() => backgroundSync.syncRemote()).called(1);
  });

  test('local sync runs after a short inactive moment', () async {
    websocket.throwOnConnect = false;
    await startResume();
    lifeCycle.handleAppInactivity();
    await resume;
    verifyNever(() => backgroundSync.syncLocal(full: false));

    await lifeCycle.handleAppResume();
    verify(() => backgroundSync.syncLocal(full: false)).called(1);
  });

  test('inactive resume retries when the app resumes again', () async {
    await startResume();
    await untilCalled(() => backgroundSync.syncLocal(full: false));
    lifeCycle.handleAppInactivity();
    await releaseResume();

    unawaited(lifeCycle.handleAppResume());
    await websocket.connectCalled.future;

    expect(lifeCycle.state, AppLifeCycleEnum.resumed);
    expect(serverVersionCount, 2);
    expect(websocket.disconnectCount, 1);
    expect(websocket.connectCount, 1);
  });

  test('pause after an inactive abort resumes once', () async {
    await startResume();
    lifeCycle.handleAppInactivity();
    await releaseResume();
    await lifeCycle.handleAppPause();

    unawaited(lifeCycle.handleAppResume());
    await websocket.connectCalled.future;
    unawaited(lifeCycle.handleAppResume());
    await Future<void>.delayed(Duration.zero);

    expect(lifeCycle.state, AppLifeCycleEnum.resumed);
    expect(serverVersionCount, 2);
    expect(websocket.disconnectCount, 2);
    expect(websocket.connectCount, 1);
  });

  Future<void> resumeUntilRemoteSync(Completer<bool> remoteSync) async {
    appConfig = const AppConfig(backup: BackupConfig(enabled: true, syncAlbums: true));
    when(() => backgroundSync.syncRemote()).thenAnswer((_) => remoteSync.future);
    websocket.throwOnConnect = false;
    serverVersion.complete();
    await startResume();
    await untilCalled(() => backgroundSync.syncRemote());
  }

  test('hashing and backup run on Android when the app is inactive as the sync finishes', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    final remoteSync = Completer<bool>();
    await resumeUntilRemoteSync(remoteSync);

    lifeCycle.handleAppInactivity();
    remoteSync.complete(true);
    await resume;

    verify(() => backgroundSync.hashAssets()).called(1);
    verify(() => backgroundSync.syncLinkedAlbum()).called(1);
    expect(backup.startCount, 2);
  });

  test('backup waits on iOS until the app is resumed when the sync finishes while inactive', () async {
    final remoteSync = Completer<bool>();
    await resumeUntilRemoteSync(remoteSync);

    lifeCycle.handleAppInactivity();
    remoteSync.complete(true);
    await resume;

    verify(() => backgroundSync.hashAssets()).called(1);
    verify(() => backgroundSync.syncCloudIds()).called(1);
    verify(() => backgroundSync.syncLinkedAlbum()).called(1);
    expect(backup.startCount, 0);

    await lifeCycle.handleAppResume();
    expect(backup.startCount, 1);
    verify(() => backgroundSync.syncRemote()).called(1);

    lifeCycle.handleAppInactivity();
    await lifeCycle.handleAppResume();
    expect(backup.startCount, 1);
  });

  test('deferred backup starts on iOS while hashing is still running', () async {
    final remoteSync = Completer<bool>();
    final hashing = Completer<void>();
    when(() => backgroundSync.hashAssets()).thenAnswer((_) => hashing.future);
    await resumeUntilRemoteSync(remoteSync);

    lifeCycle.handleAppInactivity();
    remoteSync.complete(true);
    await untilCalled(() => backgroundSync.hashAssets());
    expect(backup.startCount, 0);

    unawaited(lifeCycle.handleAppResume());
    await Future<void>.delayed(Duration.zero);
    expect(backup.startCount, 1);

    hashing.complete();
    await resume;
    expect(backup.startCount, 2);
  });

  test('deferred backup is dropped on iOS when the app is paused', () async {
    final remoteSync = Completer<bool>();
    await resumeUntilRemoteSync(remoteSync);

    lifeCycle.handleAppInactivity();
    remoteSync.complete(true);
    await resume;
    await lifeCycle.handleAppPause();
    expect(backup.startCount, 0);

    when(() => backgroundSync.syncRemote()).thenAnswer((_) async => false);
    await lifeCycle.handleAppResume();
    expect(backup.startCount, 0);
  });

  test('hashing runs when the app is inactive as the sync fails', () async {
    final remoteSync = Completer<bool>();
    await resumeUntilRemoteSync(remoteSync);

    lifeCycle.handleAppInactivity();
    remoteSync.complete(false);
    await resume;

    verify(() => backgroundSync.hashAssets()).called(1);
    expect(backup.startCount, 0);
  });

  test('hashing and backup do not run when the app is paused as the sync finishes', () async {
    final remoteSync = Completer<bool>();
    await resumeUntilRemoteSync(remoteSync);

    await lifeCycle.handleAppPause();
    remoteSync.complete(true);
    await resume;

    verifyNever(() => backgroundSync.hashAssets());
    verifyNever(() => backgroundSync.syncCloudIds());
    verifyNever(() => backgroundSync.syncLinkedAlbum());
    expect(backup.startCount, 0);
  });

  test('resume re-queries the memory lane', () async {
    container.listen(memoryLaneProvider, (_, _) {});
    expect(memoryLaneBuilds, 1);

    await lifeCycle.handleAppPause();
    websocket.throwOnConnect = false;
    serverVersion.complete();
    await lifeCycle.handleAppResume();
    await Future<void>.delayed(Duration.zero);

    expect(memoryLaneBuilds, 2);
  });

  test('first resume runs when the app was launched in the background', () async {
    when(() => fgService.wasLaunchedInBackground()).thenAnswer((_) async => true);
    websocket.throwOnConnect = false;
    serverVersion.complete();
    await lifeCycle.handleAppResume();

    expect(lifeCycle.state, AppLifeCycleEnum.resumed);
    expect(serverVersionCount, 1);
    expect(websocket.connectCount, 1);
    verify(() => backgroundSync.syncLocal(full: true)).called(1);

    await lifeCycle.handleAppPause();
    await lifeCycle.handleAppResume();

    verify(() => backgroundSync.syncLocal(full: false)).called(1);
  });

  test('first resume runs when the splash requested a full resume', () async {
    websocket.throwOnConnect = false;
    serverVersion.complete();
    lifeCycle.requestFullResume();
    await lifeCycle.handleAppResume();

    expect(serverVersionCount, 1);
    expect(websocket.connectCount, 1);
    verify(() => backgroundSync.syncLocal(full: true)).called(1);
  });

  test('a background launch does not resume twice without a pause', () async {
    when(() => fgService.wasLaunchedInBackground()).thenAnswer((_) async => true);
    websocket.throwOnConnect = false;
    serverVersion.complete();
    await lifeCycle.handleAppResume();
    await lifeCycle.handleAppResume();

    expect(serverVersionCount, 1);
    expect(websocket.connectCount, 1);
    verify(() => backgroundSync.syncLocal(full: true)).called(1);
  });

  test('pause before the first sync keeps the full sync for the next resume', () async {
    when(() => fgService.wasLaunchedInBackground()).thenAnswer((_) async => true);
    websocket.throwOnConnect = false;
    resume = lifeCycle.handleAppResume();
    await untilCalled(() => serverInfoService.getServerVersion());
    await lifeCycle.handleAppPause();
    await releaseResume();

    await lifeCycle.handleAppResume();

    verify(() => backgroundSync.syncLocal(full: true)).called(1);
  });

  test('full sync runs again when it was cancelled', () async {
    when(() => backgroundSync.syncLocal(full: true)).thenAnswer((_) async => false);
    websocket.throwOnConnect = false;
    serverVersion.complete();
    lifeCycle.requestFullResume();
    await lifeCycle.handleAppResume();
    verify(() => backgroundSync.syncLocal(full: true)).called(1);

    await lifeCycle.handleAppPause();
    await lifeCycle.handleAppResume();
    verify(() => backgroundSync.syncLocal(full: true)).called(1);
  });

  test('first resume is skipped on a normal launch', () async {
    await lifeCycle.handleAppResume();

    expect(lifeCycle.state, AppLifeCycleEnum.resumed);
    expect(serverVersionCount, 0);
    expect(websocket.connectCount, 0);
  });
}
