import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/table/local/trashed_asset.dart';
import 'package:immich_mobile/domain/models/album/local_album.model.dart';
import 'package:immich_mobile/domain/models/store.model.dart';
import 'package:immich_mobile/domain/models/sync_event.model.dart';
import 'package:immich_mobile/domain/services/local_sync.service.dart';
import 'package:immich_mobile/domain/services/store.service.dart';
import 'package:immich_mobile/domain/services/sync_stream.service.dart';
import 'package:immich_mobile/entities/store.entity.dart';
import 'package:immich_mobile/models/server_info/server_version.model.dart';
import 'package:immich_mobile/platform/native_sync_api.g.dart';
import 'package:mocktail/mocktail.dart';
import 'package:openapi/api.dart';

import '../../api.mocks.dart';
import '../../fixtures/sync_stream.stub.dart';
import '../../infrastructure/repository.mock.dart';
import '../../repository.mocks.dart';
import '../../service.mocks.dart';
import '../repository_context.dart';

void main() {
  late MediumRepositoryContext ctx;
  late MockNativeSyncApi nativeSyncApi;
  late MockAssetMediaRepository assetMediaRepository;
  late MockPermissionRepository permissionRepository;
  late MockSyncApiRepository syncApiRepository;
  late MockApiService api;
  late MockServerApi serverApi;
  late LocalSyncService localSyncService;
  late SyncStreamService remoteSyncService;

  setUpAll(() {
    TestWidgetsFlutterBinding.ensureInitialized();
    registerFallbackValue(const ServerVersion(major: 1, minor: 132, patch: 0));
  });

  setUp(() async {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    ctx = MediumRepositoryContext();
    await StoreService.init(storeRepository: ctx.db.storeRepository, listenUpdates: false);
    await Store.put(StoreKey.manageLocalMediaAndroid, true);
    await Store.put(
      StoreKey.syncMigrationStatus,
      jsonEncode(SyncMigrationTask.values.map((task) => task.name).toList()),
    );

    nativeSyncApi = MockNativeSyncApi();
    assetMediaRepository = MockAssetMediaRepository();
    permissionRepository = MockPermissionRepository();
    syncApiRepository = MockSyncApiRepository();
    api = MockApiService();
    serverApi = MockServerApi();

    when(() => permissionRepository.hasManageMediaPermission()).thenAnswer((_) async => true);
    when(() => nativeSyncApi.getTrashedAssets()).thenAnswer((_) async => {});
    when(() => nativeSyncApi.shouldFullSync()).thenAnswer((_) async => true);
    when(() => nativeSyncApi.checkpointSync()).thenAnswer((_) async {});
    when(() => api.serverInfoApi).thenReturn(serverApi);
    when(() => serverApi.getServerVersion()).thenAnswer(
      (_) async => ServerVersionResponseDto(major: 1, minor: 132, patch_: 0, prerelease: null, featureLevel: 1),
    );
    when(() => syncApiRepository.ack(any())).thenAnswer((_) async {});

    localSyncService = LocalSyncService(
      localAlbumRepository: ctx.db.localAlbumRepository,
      nativeSyncApi: nativeSyncApi,
      trashedLocalAssetRepository: ctx.db.trashedLocalAssetRepository,
      assetMediaRepository: assetMediaRepository,
      permissionRepository: permissionRepository,
    );
    remoteSyncService = SyncStreamService(
      syncApiRepository: syncApiRepository,
      syncStreamRepository: ctx.db.syncStreamRepository,
      localAssetRepository: ctx.db.localAssetRepository,
      trashedLocalAssetRepository: ctx.db.trashedLocalAssetRepository,
      assetMediaRepository: assetMediaRepository,
      permissionRepository: permissionRepository,
      syncMigrationRepository: ctx.db.syncMigrationRepository,
      api: api,
    );
  });

  tearDown(() async {
    await Store.dispose();
    await ctx.dispose();
    debugDefaultTargetPlatformOverride = null;
  });

  test('full local sync removes missing A after trash failure so remote retry trashes B and ACKs', () async {
    await ctx.newUser(id: 'owner');
    await ctx.newAuthUser(id: 'owner');
    final album = await ctx.newLocalAlbum(id: 'album', backupSelection: BackupSelection.selected);
    final assetA = await ctx.newLocalAsset(id: '1001', checksum: 'checksum-a');
    final assetB = await ctx.newLocalAsset(
      id: '1002',
      checksum: 'checksum-b',
      createdAt: DateTime.utc(2025),
      updatedAt: DateTime.utc(2025, 1, 2),
    );
    await ctx.newLocalAlbumAsset(albumId: album.id, assetId: assetA.id);
    await ctx.newLocalAlbumAsset(albumId: album.id, assetId: assetB.id);
    final events = [
      SyncStreamStub.assetTrashed(id: 'remote-a', checksum: assetA.checksum!, ack: 'ack-a'),
      SyncStreamStub.assetTrashed(id: 'remote-b', checksum: assetB.checksum!, ack: 'ack-b'),
    ];
    final trashRequests = <List<String>>[];
    when(() => assetMediaRepository.deleteAll(any())).thenAnswer((invocation) async {
      final ids = invocation.positionalArguments.first as List<String>;
      trashRequests.add(List.of(ids));
      if (ids.contains(assetA.id)) {
        throw PlatformException(code: 'deleteWithIds failed');
      }
      return ids;
    });
    when(
      () => syncApiRepository.streamChanges(
        any(),
        serverVersion: any(named: 'serverVersion'),
        onReset: any(named: 'onReset'),
        abortSignal: any(named: 'abortSignal'),
      ),
    ).thenAnswer((invocation) async {
      final handleEvents =
          invocation.positionalArguments.first as Future<void> Function(List<SyncEvent>, Function(), Function());
      await handleEvents(events, () {}, () {});
    });
    when(
      () => nativeSyncApi.getAlbums(),
    ).thenAnswer((_) async => [PlatformAlbum(id: album.id, name: album.name, assetCount: 1, isCloud: false)]);
    when(() => nativeSyncApi.getAssetsForAlbum(album.id)).thenAnswer(
      (_) async => [
        PlatformAsset(
          id: assetB.id,
          name: assetB.name,
          type: assetB.type.index,
          createdAt: assetB.createdAt.millisecondsSinceEpoch ~/ 1000,
          updatedAt: assetB.updatedAt.millisecondsSinceEpoch ~/ 1000,
          width: assetB.width,
          height: assetB.height,
          durationMs: assetB.durationMs ?? 0,
          isFavorite: assetB.isFavorite,
          orientation: assetB.orientation,
          playbackStyle: PlatformAssetPlaybackStyle.unknown,
        ),
      ],
    );

    await expectLater(remoteSyncService.sync(), throwsA(isA<PlatformException>()));
    verifyNever(() => syncApiRepository.ack(any()));
    final remoteAssets = await ctx.db.select(ctx.db.remoteAssetEntity).get();
    expect(remoteAssets, hasLength(2));
    expect(remoteAssets.every((asset) => asset.deletedAt != null), isTrue);
    expect(await ctx.db.localAssetRepository.getById(assetA.id), isNotNull);

    await localSyncService.sync(full: true);

    expect(trashRequests, hasLength(2));
    for (final ids in trashRequests) {
      expect(ids, unorderedEquals([assetA.id, assetB.id]));
    }
    verify(() => nativeSyncApi.getAssetsForAlbum(album.id)).called(1);
    verify(() => nativeSyncApi.checkpointSync()).called(1);
    expect(await ctx.db.localAssetRepository.getById(assetA.id), isNull);
    expect(await ctx.db.localAlbumRepository.getAssetIds(album.id), [assetB.id]);
    expect((await ctx.db.localAssetRepository.getById(assetB.id))?.checksum, assetB.checksum);
    expect(await ctx.db.select(ctx.db.trashedLocalAssetEntity).get(), isEmpty);
    verifyNever(() => syncApiRepository.ack(any()));

    expect(await remoteSyncService.sync(), isTrue);

    expect(trashRequests, hasLength(3));
    expect(trashRequests.last, [assetB.id]);
    expect(await ctx.db.localAssetRepository.getById(assetB.id), isNull);
    final trashed = await ctx.db.select(ctx.db.trashedLocalAssetEntity).get();
    expect(trashed, hasLength(1));
    expect(trashed.single.id, assetB.id);
    expect(trashed.single.checksum, assetB.checksum);
    expect(trashed.single.source, TrashOrigin.remoteSync);
    verify(() => syncApiRepository.ack(['ack-b'])).called(1);
    verifyNever(() => syncApiRepository.ack(['ack-a']));
    verifyNever(() => assetMediaRepository.restoreAssetsFromTrash(any()));
  });

  test('SYNC_CANCELLED during trash sync does not continue full local sync', () async {
    when(() => nativeSyncApi.getTrashedAssets()).thenThrow(PlatformException(code: 'SYNC_CANCELLED'));
    when(() => nativeSyncApi.getAlbums()).thenAnswer((_) async => []);

    await localSyncService.sync(full: true);

    verifyNever(() => nativeSyncApi.getAlbums());
    verifyNever(() => nativeSyncApi.checkpointSync());
    verifyNever(() => assetMediaRepository.deleteAll(any()));
  });
}
