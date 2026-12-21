import 'dart:async';

import 'package:drift/drift.dart' as drift;
import 'package:drift/native.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/domain/models/album/local_album.model.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/store.model.dart';
import 'package:immich_mobile/domain/models/sync_event.model.dart';
import 'package:immich_mobile/domain/services/local_sync.service.dart';
import 'package:immich_mobile/domain/services/store.service.dart';
import 'package:immich_mobile/domain/services/sync_stream.service.dart';
import 'package:immich_mobile/entities/store.entity.dart';
import 'package:immich_mobile/infrastructure/repositories/local_asset.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/store.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/sync_api.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/sync_stream.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/trashed_local_asset.repository.dart';
import 'package:immich_mobile/models/server_info/server_version.model.dart';
import 'package:immich_mobile/platform/native_sync_api.g.dart';
import 'package:immich_mobile/repositories/asset_media.repository.dart';
import 'package:mocktail/mocktail.dart';
import 'package:openapi/api.dart';

import '../../api.mocks.dart';
import '../../fixtures/asset.stub.dart';
import '../../fixtures/sync_stream.stub.dart';
import '../../infrastructure/repository.mock.dart';
import '../../medium/repository_context.dart';
import '../../repository.mocks.dart';
import '../../service.mocks.dart';

class _AbortCallbackWrapper {
  const _AbortCallbackWrapper();

  bool call() => false;
}

class _MockAbortCallbackWrapper extends Mock implements _AbortCallbackWrapper {}

void main() {
  late SyncStreamService sut;
  late SyncStreamRepository mockSyncStreamRepo;
  late SyncApiRepository mockSyncApiRepo;
  late LocalAssetRepository mockLocalAssetRepo;
  late TrashedLocalAssetRepository mockTrashedLocalAssetRepo;
  late AssetMediaRepository mockAssetMediaRepo;
  late MockPermissionRepository mockPermissionRepo;
  late MockApiService mockApi;
  late MockServerApi mockServerApi;
  late MockSyncMigrationRepository mockSyncMigrationRepo;
  late Future<void> Function(List<SyncEvent>, Function(), Function()) handleEventsCallback;
  late _MockAbortCallbackWrapper mockAbortCallbackWrapper;
  late _MockAbortCallbackWrapper mockResetCallbackWrapper;
  late Drift db;
  late bool hasManageMediaPermission;

  setUpAll(() async {
    TestWidgetsFlutterBinding.ensureInitialized();
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    registerFallbackValue(LocalAssetStub.image1);
    registerFallbackValue(const ServerVersion(major: 2, minor: 5, patch: 0));

    db = Drift(drift.DatabaseConnection(NativeDatabase.memory(), closeStreamsSynchronously: true));
    await StoreService.init(storeRepository: StoreRepository(db));
  });

  tearDownAll(() async {
    debugDefaultTargetPlatformOverride = null;
    await Store.clear();
    await db.close();
  });

  Future<bool> successHandler(Invocation _) async => true;

  setUp(() async {
    mockSyncStreamRepo = MockSyncStreamRepository();
    mockSyncApiRepo = MockSyncApiRepository();
    mockLocalAssetRepo = MockLocalAssetRepository();
    mockTrashedLocalAssetRepo = MockTrashedLocalAssetRepository();
    mockAssetMediaRepo = MockAssetMediaRepository();
    mockPermissionRepo = MockPermissionRepository();
    mockAbortCallbackWrapper = _MockAbortCallbackWrapper();
    mockResetCallbackWrapper = _MockAbortCallbackWrapper();
    mockApi = MockApiService();
    mockServerApi = MockServerApi();
    mockSyncMigrationRepo = MockSyncMigrationRepository();

    when(() => mockAbortCallbackWrapper()).thenReturn(false);

    when(
      () => mockSyncApiRepo.streamChanges(
        any(),
        serverVersion: any(named: 'serverVersion'),
        abortSignal: any(named: 'abortSignal'),
      ),
    ).thenAnswer((invocation) async {
      handleEventsCallback = invocation.positionalArguments.first;
    });

    when(
      () => mockSyncApiRepo.streamChanges(
        any(),
        onReset: any(named: 'onReset'),
        serverVersion: any(named: 'serverVersion'),
        abortSignal: any(named: 'abortSignal'),
      ),
    ).thenAnswer((invocation) async {
      handleEventsCallback = invocation.positionalArguments.first;
    });

    when(() => mockSyncApiRepo.ack(any())).thenAnswer((_) async => {});
    when(() => mockSyncApiRepo.deleteSyncAck(any())).thenAnswer((_) async => {});

    when(() => mockApi.serverInfoApi).thenReturn(mockServerApi);
    when(() => mockServerApi.getServerVersion()).thenAnswer(
      (_) async => ServerVersionResponseDto(major: 1, minor: 132, patch_: 0, prerelease: null, featureLevel: 1),
    );

    when(() => mockSyncStreamRepo.updateUsersV1(any())).thenAnswer(successHandler);
    when(() => mockSyncStreamRepo.deleteUsersV1(any())).thenAnswer(successHandler);
    when(() => mockSyncStreamRepo.updatePartnerV1(any())).thenAnswer(successHandler);
    when(() => mockSyncStreamRepo.deletePartnerV1(any())).thenAnswer(successHandler);
    when(() => mockSyncStreamRepo.updateAssetsV1(any())).thenAnswer(successHandler);
    when(
      () => mockSyncStreamRepo.updateAssetsV1(any(), debugLabel: any(named: 'debugLabel')),
    ).thenAnswer(successHandler);
    when(() => mockSyncStreamRepo.deleteAssetsV1(any())).thenAnswer(successHandler);
    when(
      () => mockSyncStreamRepo.deleteAssetsV1(any(), debugLabel: any(named: 'debugLabel')),
    ).thenAnswer(successHandler);
    when(() => mockSyncStreamRepo.updateAssetsExifV1(any())).thenAnswer(successHandler);
    when(
      () => mockSyncStreamRepo.updateAssetsExifV1(any(), debugLabel: any(named: 'debugLabel')),
    ).thenAnswer(successHandler);
    when(() => mockSyncStreamRepo.updateMemoriesV2(any())).thenAnswer(successHandler);
    when(() => mockSyncStreamRepo.deleteMemoriesV1(any())).thenAnswer(successHandler);
    when(() => mockSyncStreamRepo.updateMemoryAssetsV1(any())).thenAnswer(successHandler);
    when(() => mockSyncStreamRepo.deleteMemoryAssetsV1(any())).thenAnswer(successHandler);
    when(
      () => mockSyncStreamRepo.updateStacksV1(any(), debugLabel: any(named: 'debugLabel')),
    ).thenAnswer(successHandler);
    when(
      () => mockSyncStreamRepo.deleteStacksV1(any(), debugLabel: any(named: 'debugLabel')),
    ).thenAnswer(successHandler);
    when(() => mockSyncStreamRepo.updateUserMetadatasV1(any())).thenAnswer(successHandler);
    when(() => mockSyncStreamRepo.deleteUserMetadatasV1(any())).thenAnswer(successHandler);
    when(() => mockSyncStreamRepo.updatePeopleV1(any())).thenAnswer(successHandler);
    when(() => mockSyncStreamRepo.deletePeopleV1(any())).thenAnswer(successHandler);
    when(() => mockSyncStreamRepo.updateAssetFacesV1(any())).thenAnswer(successHandler);
    when(() => mockSyncStreamRepo.deleteAssetFacesV1(any())).thenAnswer(successHandler);
    when(() => mockSyncMigrationRepo.v20260128CopyExifWidthHeightToAsset()).thenAnswer(successHandler);

    sut = SyncStreamService(
      syncApiRepository: mockSyncApiRepo,
      syncStreamRepository: mockSyncStreamRepo,
      localAssetRepository: mockLocalAssetRepo,
      trashedLocalAssetRepository: mockTrashedLocalAssetRepo,
      assetMediaRepository: mockAssetMediaRepo,
      permissionRepository: mockPermissionRepo,
      api: mockApi,
      syncMigrationRepository: mockSyncMigrationRepo,
    );

    when(() => mockLocalAssetRepo.getAssetsFromBackupAlbums(any())).thenAnswer((_) async => {});
    when(() => mockTrashedLocalAssetRepo.trashLocalAsset(any())).thenAnswer((_) async {});
    when(() => mockTrashedLocalAssetRepo.getToRestore()).thenAnswer((_) async => []);
    when(() => mockTrashedLocalAssetRepo.applyRestoredAssets(any())).thenAnswer((_) async {});
    hasManageMediaPermission = false;
    when(() => mockPermissionRepo.hasManageMediaPermission()).thenAnswer((_) async => hasManageMediaPermission);
    when(() => mockAssetMediaRepo.deleteAll(any())).thenAnswer((invocation) async {
      final ids = invocation.positionalArguments.first as List<String>;
      return ids;
    });
    when(() => mockAssetMediaRepo.restoreAssetsFromTrash(any())).thenAnswer((_) async => []);
    await Store.put(StoreKey.manageLocalMediaAndroid, false);
  });

  Future<void> simulateEvents(List<SyncEvent> events) async {
    await sut.sync();
    await handleEventsCallback(events, mockAbortCallbackWrapper.call, mockResetCallbackWrapper.call);
  }

  group("SyncStreamService - _handleEvents", () {
    test("processes events and acks successfully when handlers succeed", () async {
      final events = [
        SyncStreamStub.userDeleteV1,
        SyncStreamStub.userV1Admin,
        SyncStreamStub.userV1User,
        SyncStreamStub.partnerDeleteV1,
        SyncStreamStub.partnerV1,
      ];

      await simulateEvents(events);

      verifyInOrder([
        () => mockSyncStreamRepo.deleteUsersV1(any()),
        () => mockSyncApiRepo.ack(["2"]),
        () => mockSyncStreamRepo.updateUsersV1(any()),
        () => mockSyncApiRepo.ack(["5"]),
        () => mockSyncStreamRepo.deletePartnerV1(any()),
        () => mockSyncApiRepo.ack(["4"]),
        () => mockSyncStreamRepo.updatePartnerV1(any()),
        () => mockSyncApiRepo.ack(["3"]),
      ]);
      verifyNever(() => mockAbortCallbackWrapper());
    });

    test("processes final batch correctly", () async {
      final events = [SyncStreamStub.userDeleteV1, SyncStreamStub.userV1Admin];

      await simulateEvents(events);

      verifyInOrder([
        () => mockSyncStreamRepo.deleteUsersV1(any()),
        () => mockSyncApiRepo.ack(["2"]),
        () => mockSyncStreamRepo.updateUsersV1(any()),
        () => mockSyncApiRepo.ack(["1"]),
      ]);
      verifyNever(() => mockAbortCallbackWrapper());
    });

    test("does not process or ack when event list is empty", () async {
      await simulateEvents([]);

      verifyNever(() => mockSyncStreamRepo.updateUsersV1(any()));
      verifyNever(() => mockSyncStreamRepo.deleteUsersV1(any()));
      verifyNever(() => mockSyncStreamRepo.updatePartnerV1(any()));
      verifyNever(() => mockSyncStreamRepo.deletePartnerV1(any()));
      verifyNever(() => mockAbortCallbackWrapper());
      verifyNever(() => mockSyncApiRepo.ack(any()));
    });

    test("aborts and stops processing if cancelled during iteration", () async {
      final cancellation = Completer<void>();

      sut = SyncStreamService(
        syncApiRepository: mockSyncApiRepo,
        syncStreamRepository: mockSyncStreamRepo,
        localAssetRepository: mockLocalAssetRepo,
        trashedLocalAssetRepository: mockTrashedLocalAssetRepo,
        assetMediaRepository: mockAssetMediaRepo,
        permissionRepository: mockPermissionRepo,
        cancellation: cancellation,
        api: mockApi,
        syncMigrationRepository: mockSyncMigrationRepo,
      );
      await sut.sync();

      final events = [SyncStreamStub.userDeleteV1, SyncStreamStub.userV1Admin, SyncStreamStub.partnerDeleteV1];

      when(() => mockSyncStreamRepo.deleteUsersV1(any())).thenAnswer((_) async {
        cancellation.complete();
      });

      await handleEventsCallback(events, mockAbortCallbackWrapper.call, mockResetCallbackWrapper.call);

      verify(() => mockSyncStreamRepo.deleteUsersV1(any())).called(1);
      verifyNever(() => mockSyncStreamRepo.updateUsersV1(any()));
      verifyNever(() => mockSyncStreamRepo.deletePartnerV1(any()));

      verify(() => mockAbortCallbackWrapper()).called(1);

      verify(() => mockSyncApiRepo.ack(["2"])).called(1);
    });

    test("aborts and stops processing if cancelled before processing batch", () async {
      final cancellation = Completer<void>();

      final processingCompleter = Completer<void>();
      bool handler1Started = false;
      when(() => mockSyncStreamRepo.deleteUsersV1(any())).thenAnswer((_) async {
        handler1Started = true;
        return processingCompleter.future;
      });

      sut = SyncStreamService(
        syncApiRepository: mockSyncApiRepo,
        syncStreamRepository: mockSyncStreamRepo,
        localAssetRepository: mockLocalAssetRepo,
        trashedLocalAssetRepository: mockTrashedLocalAssetRepo,
        assetMediaRepository: mockAssetMediaRepo,
        permissionRepository: mockPermissionRepo,
        cancellation: cancellation,
        api: mockApi,
        syncMigrationRepository: mockSyncMigrationRepo,
      );

      await sut.sync();

      final events = [SyncStreamStub.userDeleteV1, SyncStreamStub.userV1Admin, SyncStreamStub.partnerDeleteV1];

      final processingFuture = handleEventsCallback(
        events,
        mockAbortCallbackWrapper.call,
        mockResetCallbackWrapper.call,
      );
      await pumpEventQueue();

      expect(handler1Started, isTrue);

      // Signal cancellation while handler 1 is waiting
      cancellation.complete();
      await pumpEventQueue();

      processingCompleter.complete();
      await processingFuture;

      verifyNever(() => mockSyncStreamRepo.updateUsersV1(any()));

      verify(() => mockSyncApiRepo.ack(["2"])).called(1);
    });

    test("processes memory sync events successfully", () async {
      final events = [
        SyncStreamStub.memoryV1,
        SyncStreamStub.memoryDeleteV1,
        SyncStreamStub.memoryToAssetV1,
        SyncStreamStub.memoryToAssetDeleteV1,
      ];

      await simulateEvents(events);

      verifyInOrder([
        () => mockSyncStreamRepo.updateMemoriesV2(any()),
        () => mockSyncApiRepo.ack(["5"]),
        () => mockSyncStreamRepo.deleteMemoriesV1(any()),
        () => mockSyncApiRepo.ack(["6"]),
        () => mockSyncStreamRepo.updateMemoryAssetsV1(any()),
        () => mockSyncApiRepo.ack(["7"]),
        () => mockSyncStreamRepo.deleteMemoryAssetsV1(any()),
        () => mockSyncApiRepo.ack(["8"]),
      ]);
      verifyNever(() => mockAbortCallbackWrapper());
    });

    test("processes mixed memory and user events in correct order", () async {
      final events = [
        SyncStreamStub.memoryDeleteV1,
        SyncStreamStub.userV1Admin,
        SyncStreamStub.memoryToAssetV1,
        SyncStreamStub.memoryV1,
      ];

      await simulateEvents(events);

      verifyInOrder([
        () => mockSyncStreamRepo.deleteMemoriesV1(any()),
        () => mockSyncApiRepo.ack(["6"]),
        () => mockSyncStreamRepo.updateUsersV1(any()),
        () => mockSyncApiRepo.ack(["1"]),
        () => mockSyncStreamRepo.updateMemoryAssetsV1(any()),
        () => mockSyncApiRepo.ack(["7"]),
        () => mockSyncStreamRepo.updateMemoriesV2(any()),
        () => mockSyncApiRepo.ack(["5"]),
      ]);
      verifyNever(() => mockAbortCallbackWrapper());
    });

    test("handles memory sync failure gracefully", () async {
      when(() => mockSyncStreamRepo.updateMemoriesV2(any())).thenThrow(Exception("Memory sync failed"));

      final events = [SyncStreamStub.memoryV1, SyncStreamStub.userV1Admin];

      expect(() async => await simulateEvents(events), throwsA(isA<Exception>()));
    });

    test("processes memory asset events with correct data types", () async {
      final events = [SyncStreamStub.memoryToAssetV1];

      await simulateEvents(events);

      verify(() => mockSyncStreamRepo.updateMemoryAssetsV1(any())).called(1);
      verify(() => mockSyncApiRepo.ack(["7"])).called(1);
    });

    test("processes memory delete events with correct data types", () async {
      final events = [SyncStreamStub.memoryDeleteV1];

      await simulateEvents(events);

      verify(() => mockSyncStreamRepo.deleteMemoriesV1(any())).called(1);
      verify(() => mockSyncApiRepo.ack(["6"])).called(1);
    });

    test("processes memory create/update events with correct data types", () async {
      final events = [SyncStreamStub.memoryV1];

      await simulateEvents(events);

      verify(() => mockSyncStreamRepo.updateMemoriesV2(any())).called(1);
      verify(() => mockSyncApiRepo.ack(["5"])).called(1);
    });

    test("processes memory v2 events", () async {
      final events = [SyncStreamStub.memoryV2, SyncStreamStub.memoryToAssetV2];

      await simulateEvents(events);

      verifyInOrder([
        () => mockSyncStreamRepo.updateMemoriesV2(any()),
        () => mockSyncApiRepo.ack(["9"]),
        () => mockSyncStreamRepo.updateMemoryAssetsV1(any()),
        () => mockSyncApiRepo.ack(["10"]),
      ]);
    });
  });

  group("SyncStreamService - pending reset", () {
    SyncEvent pendingReset(SyncRequestType type, String ack) =>
        SyncEvent(type: SyncEntityType.syncPendingResetV1, data: SyncPendingResetV1(type: type), ack: ack);

    setUp(() {
      when(() => mockSyncStreamRepo.resetAssetOcrV1()).thenAnswer((_) async {});
    });

    test("resets OCR and acks the event", () async {
      await simulateEvents([pendingReset(SyncRequestType.assetOcrV1, "1")]);

      verifyInOrder([() => mockSyncStreamRepo.resetAssetOcrV1(), () => mockSyncApiRepo.ack(["1"])]);
    });

    test("acks each reset individually", () async {
      await simulateEvents([
        pendingReset(SyncRequestType.assetOcrV1, "1"),
        pendingReset(SyncRequestType.assetOcrV1, "2"),
      ]);

      verifyInOrder([
        () => mockSyncStreamRepo.resetAssetOcrV1(),
        () => mockSyncApiRepo.ack(["1"]),
        () => mockSyncStreamRepo.resetAssetOcrV1(),
        () => mockSyncApiRepo.ack(["2"]),
      ]);
    });

    test("throws and does not ack an unsupported reset", () async {
      await expectLater(
        simulateEvents([pendingReset(SyncRequestType.usersV1, "1")]),
        throwsA(isA<UnsupportedError>()),
      );

      verifyNever(() => mockSyncStreamRepo.resetAssetOcrV1());
      verifyNever(() => mockSyncApiRepo.ack(any()));
    });
  });

  group("SyncStreamService - server version", () {
    Future<ServerVersion> syncWith(ServerVersionResponseDto dto) async {
      when(() => mockServerApi.getServerVersion()).thenAnswer((_) async => dto);

      await sut.sync();

      final captured = verify(
        () => mockSyncApiRepo.streamChanges(
          any(),
          onReset: any(named: 'onReset'),
          serverVersion: captureAny(named: 'serverVersion'),
          abortSignal: any(named: 'abortSignal'),
        ),
      ).captured;
      return captured.single as ServerVersion;
    }

    test("supports pending resets from feature level 3", () async {
      final version = await syncWith(
        ServerVersionResponseDto(major: 3, minor: 4, patch_: 0, prerelease: null, featureLevel: 3),
      );

      expect(version.supportsSyncPendingReset, isTrue);
    });

    test("does not support pending resets below feature level 3", () async {
      final version = await syncWith(
        ServerVersionResponseDto(major: 3, minor: 4, patch_: 0, prerelease: null, featureLevel: 2),
      );

      expect(version.supportsSyncPendingReset, isFalse);
    });
  });

  group("SyncStreamService - remote trash & restore", () {
    setUp(() async {
      await Store.put(StoreKey.manageLocalMediaAndroid, true);
      hasManageMediaPermission = true;
    });

    tearDown(() async {
      await Store.put(StoreKey.manageLocalMediaAndroid, false);
      hasManageMediaPermission = false;
    });

    test("moves backed up local and merged assets to device trash when remote trash events are received", () async {
      final localAsset = LocalAssetStub.image1.copyWith(id: 'local-only', checksum: 'checksum-local', remoteId: null);
      final mergedAsset = LocalAssetStub.image2.copyWith(
        id: 'merged-local',
        checksum: 'checksum-merged',
        remoteId: 'remote-merged',
      );
      final assetsByAlbum = {
        'album-a': [localAsset],
        'album-b': [mergedAsset],
      };
      when(() => mockLocalAssetRepo.getAssetsFromBackupAlbums(any())).thenAnswer((invocation) async {
        final Iterable<String> requestedRemoteIds = invocation.positionalArguments.first as Iterable<String>;
        expect(requestedRemoteIds.toSet(), equals({'remote-1', 'remote-2', 'remote-3'}));
        return assetsByAlbum;
      });

      when(() => mockAssetMediaRepo.deleteAll(any())).thenAnswer((invocation) async {
        final ids = invocation.positionalArguments.first as List<String>;
        expect(ids, unorderedEquals(['local-only', 'merged-local']));
        return ids;
      });

      final events = [
        SyncStreamStub.assetTrashed(
          id: 'remote-1',
          checksum: localAsset.checksum!,
          ack: 'asset-remote-local-1',
          trashedAt: DateTime(2025, 5, 1),
        ),
        SyncStreamStub.assetTrashed(
          id: 'remote-2',
          checksum: mergedAsset.checksum!,
          ack: 'asset-remote-merged-2',
          trashedAt: DateTime(2025, 5, 2),
        ),
        SyncStreamStub.assetTrashed(
          id: 'remote-3',
          checksum: 'checksum-remote-only',
          ack: 'asset-remote-only-3',
          trashedAt: DateTime(2025, 5, 3),
        ),
      ];

      await simulateEvents(events);

      final trashArgs =
          verify(() => mockTrashedLocalAssetRepo.trashLocalAsset(captureAny())).captured.single
              as Map<String, List<LocalAsset>>;
      expect(trashArgs.keys, unorderedEquals(['album-a', 'album-b']));
      expect(trashArgs['album-a'], [localAsset]);
      expect(trashArgs['album-b'], [mergedAsset]);
      verify(() => mockAssetMediaRepo.deleteAll(any())).called(1);
      verify(() => mockSyncApiRepo.ack(['asset-remote-only-3'])).called(1);
    });

    test("records only assets that were moved to device trash", () async {
      final movedAsset = LocalAssetStub.image1.copyWith(id: 'moved-local', checksum: 'checksum-moved');
      final skippedAsset = LocalAssetStub.image2.copyWith(id: 'skipped-local', checksum: 'checksum-skipped');
      when(() => mockLocalAssetRepo.getAssetsFromBackupAlbums(any())).thenAnswer(
        (_) async => {
          'album-a': [movedAsset],
          'album-b': [skippedAsset],
        },
      );
      when(() => mockAssetMediaRepo.deleteAll(any())).thenAnswer((_) async => ['moved-local']);

      final events = [
        SyncStreamStub.assetTrashed(
          id: 'remote-moved',
          checksum: movedAsset.checksum!,
          ack: 'asset-remote-moved',
          trashedAt: DateTime(2025, 5, 1),
        ),
        SyncStreamStub.assetTrashed(
          id: 'remote-skipped',
          checksum: skippedAsset.checksum!,
          ack: 'asset-remote-skipped',
          trashedAt: DateTime(2025, 5, 2),
        ),
      ];

      await simulateEvents(events);

      final trashArgs =
          verify(() => mockTrashedLocalAssetRepo.trashLocalAsset(captureAny())).captured.single
              as Map<String, List<LocalAsset>>;
      expect(trashArgs.keys, ['album-a']);
      expect(trashArgs['album-a'], [movedAsset]);
    });

    test("skips device trashing when no local assets match the remote trash payload", () async {
      final events = [
        SyncStreamStub.assetTrashed(
          id: 'remote-only',
          checksum: 'checksum-only',
          ack: 'asset-remote-only-9',
          trashedAt: DateTime(2025, 6, 1),
        ),
      ];

      await simulateEvents(events);

      verify(() => mockLocalAssetRepo.getAssetsFromBackupAlbums(any())).called(1);
      verifyNever(() => mockAssetMediaRepo.deleteAll(any()));
      verifyNever(() => mockTrashedLocalAssetRepo.trashLocalAsset(any()));
    });

    test("does not restore a hard-deleted asset while its remote row is being removed", () async {
      final ctx = MediumRepositoryContext();
      addTearDown(ctx.dispose);
      final user = await ctx.newUser();
      await ctx.newAuthUser(id: user.id);
      final album = await ctx.newLocalAlbum(backupSelection: BackupSelection.selected);
      final date = DateTime.utc(2025);
      final asset = await ctx.newLocalAsset(checksum: 'hard-delete-race', createdAt: date, updatedAt: date);
      await ctx.newLocalAlbumAsset(albumId: album.id, assetId: asset.id);
      final remote = await ctx.newRemoteAsset(ownerId: user.id, checksum: asset.checksum);
      expect(remote.deletedAt, isNull);
      final trash = TrashedLocalAssetRepository(ctx.db);
      final localAssets = LocalAssetRepository(ctx.db);
      final remoteAssets = SyncStreamRepository(ctx.db);
      when(
        () => mockLocalAssetRepo.getAssetsFromBackupAlbums(any()),
      ).thenAnswer((call) => localAssets.getAssetsFromBackupAlbums(call.positionalArguments.first as Iterable<String>));
      when(
        () => mockTrashedLocalAssetRepo.trashLocalAsset(any()),
      ).thenAnswer((call) => trash.trashLocalAsset(call.positionalArguments.first as Map<String, List<LocalAsset>>));
      final deletionStarted = Completer<void>();
      final allowDeletion = Completer<void>();
      when(() => mockSyncStreamRepo.deleteAssetsV1(any())).thenAnswer((call) async {
        deletionStarted.complete();
        await allowDeletion.future;
        await remoteAssets.deleteAssetsV1(call.positionalArguments.first as Iterable<SyncAssetDeleteV1>);
      });
      var snapshotRequested = false;
      final restored = <String>[];
      final native = MockNativeSyncApi();
      when(() => native.getTrashedAssets()).thenAnswer((_) async {
        snapshotRequested = true;
        return {
          album.id: [
            PlatformAsset(
              id: asset.id,
              name: asset.name,
              type: AssetType.image.index,
              durationMs: 0,
              createdAt: date.millisecondsSinceEpoch ~/ 1000,
              updatedAt: date.millisecondsSinceEpoch ~/ 1000,
              orientation: 0,
              isFavorite: false,
              playbackStyle: PlatformAssetPlaybackStyle.image,
            ),
          ],
        };
      });
      when(() => native.shouldFullSync()).thenAnswer((_) async => false);
      when(
        () => native.getMediaChanges(),
      ).thenAnswer((_) async => SyncDelta(hasChanges: false, updates: [], deletes: [], assetAlbums: {}));
      when(() => mockAssetMediaRepo.restoreAssetsFromTrash(any())).thenAnswer((call) async {
        final ids = (call.positionalArguments.first as Iterable<LocalAsset>).map((a) => a.id).toList();
        restored.addAll(ids);
        return ids;
      });
      final local = LocalSyncService(
        localAlbumRepository: MockLocalAlbumRepository(),
        nativeSyncApi: native,
        trashedLocalAssetRepository: trash,
        assetMediaRepository: mockAssetMediaRepo,
        permissionRepository: mockPermissionRepo,
      );
      final deletion = simulateEvents([
        SyncEvent(
          type: SyncEntityType.assetDeleteV1,
          data: SyncAssetDeleteV1(assetId: remote.id),
          ack: 'hard-delete',
        ),
      ]);
      Future<void>? localSync;
      try {
        await deletionStarted.future;
        expect((await trash.getToRestore()).map((a) => a.id), [asset.id]);
        localSync = local.sync();
        await pumpEventQueue();
        if (snapshotRequested) {
          await localSync;
        }
        expect(restored, isEmpty);
        expect(snapshotRequested, isFalse);
        verifyNever(() => mockSyncApiRepo.ack(['hard-delete']));
      } finally {
        allowDeletion.complete();
        await deletion;
        if (localSync != null) {
          await localSync;
        }
      }
      expect(snapshotRequested, isTrue);
      expect(restored, isEmpty);
      expect(await ctx.db.select(ctx.db.remoteAssetEntity).get(), isEmpty);
      expect(await ctx.db.select(ctx.db.localAssetEntity).get(), isEmpty);
      expect((await ctx.db.select(ctx.db.trashedLocalAssetEntity).get()).map((a) => a.id), [asset.id]);
      verifyNever(() => mockAssetMediaRepo.restoreAssetsFromTrash(any()));
      verify(() => mockSyncApiRepo.ack(['hard-delete'])).called(1);
    });

    test("retries remote removal without repeating device trash when Drift deletion fails", () async {
      final events = [SyncStreamStub.assetDeleteV1];
      var pending = true;
      when(() => mockLocalAssetRepo.getAssetsFromBackupAlbums(any())).thenAnswer(
        (_) async => pending
            ? {
                'album': [LocalAssetStub.image1],
              }
            : {},
      );
      when(() => mockTrashedLocalAssetRepo.trashLocalAsset(any())).thenAnswer((_) async {
        pending = false;
      });
      when(() => mockSyncStreamRepo.deleteAssetsV1(any())).thenThrow(StateError('Remote removal failed'));

      await expectLater(simulateEvents(events), throwsStateError);
      verifyNever(() => mockSyncApiRepo.ack(any()));

      when(() => mockSyncStreamRepo.deleteAssetsV1(any())).thenAnswer((_) async {});
      await simulateEvents(events).timeout(const Duration(seconds: 2));

      verify(() => mockAssetMediaRepo.deleteAll(any())).called(1);
      verify(() => mockSyncStreamRepo.deleteAssetsV1(any())).called(2);
      verify(() => mockSyncApiRepo.ack([events.single.ack])).called(1);
    });

    test("removes and acknowledges remote assets without device trash when media permission is missing", () async {
      hasManageMediaPermission = false;
      final events = [SyncStreamStub.assetDeleteV1];

      await simulateEvents(events);

      verifyNever(() => mockAssetMediaRepo.deleteAll(any()));
      verifyInOrder([
        () => mockSyncStreamRepo.deleteAssetsV1(any()),
        () => mockSyncApiRepo.ack([events.single.ack]),
      ]);
    });

    for (final count in [2000, 2001]) {
      test("commits $count soft deletes in bounded requests before acknowledging the group", () async {
        final assets = List.generate(count, (i) => LocalAssetStub.image1.copyWith(id: '$i'));
        final event = SyncStreamStub.assetTrashed(
          id: 'remote',
          checksum: 'checksum',
          ack: 'last-asset',
          trashedAt: DateTime(2025, 5, 1),
        );
        when(() => mockLocalAssetRepo.getAssetsFromBackupAlbums(any())).thenAnswer((_) async => {'a': assets});

        await simulateEvents([event]);

        verifyInOrder([
          () => mockAssetMediaRepo.deleteAll(assets.take(2000).map((a) => a.id).toList()),
          () => mockTrashedLocalAssetRepo.trashLocalAsset({'a': assets.take(2000).toList()}),
          if (count > 2000) ...[
            () => mockAssetMediaRepo.deleteAll([assets.last.id]),
            () => mockTrashedLocalAssetRepo.trashLocalAsset({
              'a': [assets.last],
            }),
          ],
          () => mockSyncApiRepo.ack([event.ack]),
        ]);
        verifyNoMoreInteractions(mockAssetMediaRepo);
        verifyNever(() => mockSyncApiRepo.ack(any()));
      });
    }

    test("retries only remaining hard deletes and never acknowledges an empty retry result", () async {
      final pending = List.generate(2001, (i) => LocalAssetStub.image1.copyWith(id: '$i'));
      final events = [SyncStreamStub.assetDeleteV1];
      when(
        () => mockLocalAssetRepo.getAssetsFromBackupAlbums(any()),
      ).thenAnswer((_) async => {'album': pending.toList()});
      when(() => mockTrashedLocalAssetRepo.trashLocalAsset(any())).thenAnswer((call) async {
        final saved = call.positionalArguments.first as Map<String, List<LocalAsset>>;
        final ids = saved['album']!.map((a) => a.id).toSet();
        pending.removeWhere((a) => ids.contains(a.id));
      });
      var attempts = 0;
      when(() => mockAssetMediaRepo.deleteAll(any())).thenAnswer((call) async {
        final ids = call.positionalArguments.first as List<String>;
        attempts++;
        if (attempts == 1) {
          expect(ids, hasLength(2000));
          return ids;
        }
        expect(ids, ['2000']);
        if (attempts == 2) {
          throw StateError('MediaStore failed');
        }
        if (attempts == 3) {
          return [];
        }
        return ids;
      });

      await expectLater(simulateEvents(events), throwsStateError);
      expect(pending.single.id, '2000');
      await expectLater(simulateEvents(events), throwsStateError);
      verifyNever(() => mockSyncStreamRepo.deleteAssetsV1(any()));
      verifyNever(() => mockSyncApiRepo.ack(any()));

      await simulateEvents(events);
      expect(pending, isEmpty);
      verifyInOrder([
        () => mockSyncStreamRepo.deleteAssetsV1(any()),
        () => mockSyncApiRepo.ack([events.single.ack]),
      ]);
    });

    test("saves only confirmed IDs from a partial hard delete and stops before the next request", () async {
      final assets = List.generate(2001, (i) => LocalAssetStub.image1.copyWith(id: '$i'));
      when(() => mockLocalAssetRepo.getAssetsFromBackupAlbums(any())).thenAnswer((_) async => {'a': assets});
      when(() => mockAssetMediaRepo.deleteAll(any())).thenAnswer((_) async => ['0', '0', '2000']);

      await expectLater(simulateEvents([SyncStreamStub.assetDeleteV1]), throwsStateError);

      verify(() => mockAssetMediaRepo.deleteAll(any())).called(1);
      verify(
        () => mockTrashedLocalAssetRepo.trashLocalAsset({
          'a': [assets.first],
        }),
      ).called(1);
      verifyNever(() => mockSyncStreamRepo.deleteAssetsV1(any()));
      verifyNever(() => mockSyncApiRepo.ack(any()));
    });

    test("does not repeat a committed device operation when the ACK fails", () async {
      final events = [SyncStreamStub.assetDeleteV1];
      var active = true;
      when(() => mockLocalAssetRepo.getAssetsFromBackupAlbums(any())).thenAnswer(
        (_) async => active
            ? {
                'album': [LocalAssetStub.image1],
              }
            : {},
      );
      when(() => mockTrashedLocalAssetRepo.trashLocalAsset(any())).thenAnswer((_) async {
        active = false;
      });
      when(() => mockSyncApiRepo.ack(any())).thenThrow(StateError('Lost ACK'));

      await expectLater(simulateEvents(events), throwsStateError);
      when(() => mockSyncApiRepo.ack(any())).thenAnswer((_) async {});
      await simulateEvents(events);

      verify(() => mockAssetMediaRepo.deleteAll(any())).called(1);
      verify(() => mockSyncApiRepo.ack([events.single.ack])).called(2);
    });

    test("does not advance hard delete if Drift fails after moving a batch", () async {
      final assets = List.generate(2001, (i) => LocalAssetStub.image1.copyWith(id: '$i'));
      when(() => mockLocalAssetRepo.getAssetsFromBackupAlbums(any())).thenAnswer((_) async => {'a': assets});
      when(() => mockTrashedLocalAssetRepo.trashLocalAsset(any())).thenThrow(StateError('Write failed'));

      await expectLater(simulateEvents([SyncStreamStub.assetDeleteV1]), throwsStateError);

      verify(() => mockAssetMediaRepo.deleteAll(any())).called(1);
      verifyNever(() => mockSyncStreamRepo.deleteAssetsV1(any()));
      verifyNever(() => mockSyncApiRepo.ack(any()));
    });

    test("requests local deletions lookup by remote ids for permanent remote delete events", () async {
      when(() => mockLocalAssetRepo.getAssetsFromBackupAlbums(any())).thenAnswer((invocation) async {
        final Iterable<String> requestedRemoteIds = invocation.positionalArguments.first as Iterable<String>;
        expect(requestedRemoteIds.toSet(), equals({'remote-asset'}));
        return {};
      });

      final events = [SyncStreamStub.assetDeleteV1];

      await simulateEvents(events);

      verify(() => mockLocalAssetRepo.getAssetsFromBackupAlbums(any())).called(1);
      verifyNever(() => mockAssetMediaRepo.deleteAll(any()));
      verify(() => mockSyncStreamRepo.deleteAssetsV1(any())).called(1);
    });

    test("restores trashed local assets once the matching remote assets leave the trash", () async {
      final trashedAssets = [
        LocalAssetStub.image1.copyWith(id: 'trashed-1', checksum: 'checksum-trash', remoteId: 'remote-1'),
      ];
      when(() => mockTrashedLocalAssetRepo.getToRestore()).thenAnswer((_) async => trashedAssets);

      final restoredIds = ['trashed-1'];
      when(() => mockAssetMediaRepo.restoreAssetsFromTrash(any())).thenAnswer((invocation) async {
        final Iterable<LocalAsset> requestedAssets = invocation.positionalArguments.first as Iterable<LocalAsset>;
        expect(requestedAssets, orderedEquals(trashedAssets));
        return restoredIds;
      });

      final events = [
        SyncStreamStub.assetModified(id: 'remote-1', checksum: 'checksum-trash', ack: 'asset-remote-1-11'),
      ];

      await simulateEvents(events);

      verify(() => mockTrashedLocalAssetRepo.applyRestoredAssets(restoredIds)).called(1);
    });
  });

  group('SyncStreamService - Sync Migration', () {
    test('ensure that asset payload migrations run', () async {
      await Store.put(StoreKey.syncMigrationStatus, "[]");
      when(() => mockServerApi.getServerVersion()).thenAnswer(
        (_) async => ServerVersionResponseDto(major: 3, minor: 0, patch_: 0, prerelease: null, featureLevel: 1),
      );
      await sut.sync();

      verifyInOrder([
        () => mockSyncApiRepo.deleteSyncAck([
          SyncEntityType.assetExifV1,
          SyncEntityType.partnerAssetExifV1,
          SyncEntityType.albumAssetExifCreateV1,
          SyncEntityType.albumAssetExifUpdateV1,
        ]),
        () => mockSyncApiRepo.deleteSyncAck([
          SyncEntityType.assetV1,
          SyncEntityType.partnerAssetV1,
          SyncEntityType.albumAssetCreateV1,
          SyncEntityType.albumAssetUpdateV1,
        ]),
        () => mockSyncApiRepo.deleteSyncAck([SyncEntityType.assetV1, SyncEntityType.assetV2]),
      ]);

      // v20260128_ResetAssetV1 writes that v20260128_CopyExifWidthHeightToAsset has been completed
      verifyNever(() => mockSyncMigrationRepo.v20260128CopyExifWidthHeightToAsset());
    });

    test('ensure that migrations do not re-run', () async {
      await Store.put(
        StoreKey.syncMigrationStatus,
        '["${SyncMigrationTask.v20260128_CopyExifWidthHeightToAsset.name}"]',
      );

      when(() => mockServerApi.getServerVersion()).thenAnswer(
        (_) async => ServerVersionResponseDto(major: 3, minor: 0, patch_: 0, prerelease: null, featureLevel: 1),
      );

      await sut.sync();

      verifyNever(() => mockSyncMigrationRepo.v20260128CopyExifWidthHeightToAsset());
    });
  });
}
