import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/services/sync_stream.service.dart';
import 'package:immich_mobile/domain/utils/background_sync.dart';
import 'package:immich_mobile/platform/native_sync_api.g.dart';
import 'package:immich_mobile/providers/api.provider.dart';
import 'package:immich_mobile/providers/infrastructure/cancel.provider.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';
import 'package:immich_mobile/providers/infrastructure/platform.provider.dart';
import 'package:immich_mobile/providers/infrastructure/sync.provider.dart';
import 'package:immich_mobile/providers/user.provider.dart';
import 'package:mocktail/mocktail.dart';
import 'package:openapi/api.dart' show AssetMetadataBulkUpsertDto;
import 'package:worker_manager/worker_manager.dart';

import '../../api.mocks.dart';
import '../../service.mocks.dart';
import '../../unit/factories/user_factory.dart';
import '../repository_context.dart';

class MockSyncStreamService extends Mock implements SyncStreamService {}

void main() {
  late MediumRepositoryContext ctx;
  late MockSyncStreamService syncStreamService;
  late MockNativeSyncApi nativeSyncApi;
  late MockAssetsApi assetsApi;
  late List<Completer<bool>> remoteSyncs;
  late List<Override> overrides;
  late List<String> events;
  late String userId;
  late BackgroundSyncManager sut;

  Cancelable<T?> runInProcess<T>({required Future<T> Function(ProviderContainer ref) computation, String? debugLabel}) {
    final cancellation = Completer<void>();
    final result = Completer<T?>();
    final ref = ProviderContainer(overrides: [...overrides, cancellationProvider.overrideWithValue(cancellation)]);

    Future<void> run() async {
      T? value;
      try {
        value = await computation(ref);
      } catch (_) {
        value = null;
      } finally {
        ref.dispose();
      }
      if (!result.isCompleted) {
        result.complete(value);
      }
    }

    unawaited(run());
    return Cancelable(
      completer: result,
      onCancel: () {
        cancellation.complete();
        if (!result.isCompleted) {
          result.completeError(CanceledError());
        }
      },
    );
  }

  setUpAll(() => registerFallbackValue(AssetMetadataBulkUpsertDto(items: [])));

  setUp(() async {
    debugDefaultTargetPlatformOverride = .iOS;
    ctx = MediumRepositoryContext();
    syncStreamService = MockSyncStreamService();
    nativeSyncApi = MockNativeSyncApi();
    assetsApi = MockAssetsApi();
    remoteSyncs = [];
    events = [];

    when(() => syncStreamService.sync()).thenAnswer((_) {
      final remoteSync = Completer<bool>();
      remoteSyncs.add(remoteSync);
      return remoteSync.future;
    });
    when(() => nativeSyncApi.getCloudIdForAssetIds(any())).thenAnswer(
      (invocation) async => (invocation.positionalArguments.first as List<String>)
          .map((id) => CloudIdResult(assetId: id, cloudId: 'cloud-$id'))
          .toList(),
    );
    when(
      () => assetsApi.updateBulkAssetMetadata(any(), abortTrigger: any(named: 'abortTrigger')),
    ).thenAnswer((_) async => []);

    userId = (await ctx.newUser()).id;
    await ctx.newRemoteAsset(id: 'remote-1', ownerId: userId, checksum: 'checksum-1');
    await ctx.newLocalAsset(id: 'local-1', checksum: 'checksum-1', iCloudIdOption: const .none());

    final userService = MockUserService();
    when(() => userService.tryGetMyUser()).thenReturn(UserFactory.createDto(id: userId));
    when(() => userService.watchMyUser()).thenAnswer((_) => const Stream.empty());
    final apiService = MockApiService();
    when(() => apiService.assetsApi).thenReturn(assetsApi);

    overrides = [
      driftProvider.overrideWithValue(ctx.db),
      syncStreamServiceProvider.overrideWithValue(syncStreamService),
      nativeSyncApiProvider.overrideWithValue(nativeSyncApi),
      apiServiceProvider.overrideWithValue(apiService),
      currentUserProvider.overrideWith((ref) => CurrentUserProvider(userService)),
    ];
    sut = BackgroundSyncManager(
      runInIsolate: runInProcess,
      onCloudIdSyncStart: () => events.add('start'),
      onCloudIdSyncComplete: () => events.add('complete'),
      onCloudIdSyncError: (_) => events.add('error'),
    );
  });

  tearDown(() async {
    debugDefaultTargetPlatformOverride = null;
    await ctx.dispose();
  });

  List<String> uploadedAssetIds() => verify(
    () => assetsApi.updateBulkAssetMetadata(captureAny(), abortTrigger: any(named: 'abortTrigger')),
  ).captured.cast<AssetMetadataBulkUpsertDto>().expand((dto) => dto.items).map((item) => item.assetId).toList();

  void verifyNoCloudIdWork() {
    verifyNever(() => nativeSyncApi.getCloudIdForAssetIds(any()));
    verifyNever(() => assetsApi.updateBulkAssetMetadata(any(), abortTrigger: any(named: 'abortTrigger')));
  }

  group('syncCloudIds', () {
    test('joins a running remote sync instead of starting a second one', () async {
      final remoteSync = sut.syncRemote();
      final cloudIdSync = sut.syncCloudIds();
      await pumpEventQueue();

      expect(remoteSyncs, hasLength(1));

      remoteSyncs.single.complete(true);
      await (remoteSync, cloudIdSync).wait;

      expect(remoteSyncs, hasLength(1));
      expect(uploadedAssetIds(), ['remote-1']);
    });

    test('waits for a remote sync queued during the one it joined', () async {
      final remoteSync = sut.syncRemote();
      final queued = sut.syncRemote(enqueue: true);
      final cloudIdSync = sut.syncCloudIds();
      await pumpEventQueue();
      remoteSyncs.single.complete(true);
      await (remoteSync, queued).wait;
      await pumpEventQueue();

      expect(remoteSyncs, hasLength(2));
      verifyNoCloudIdWork();

      remoteSyncs.last.complete(true);
      await cloudIdSync;

      expect(remoteSyncs, hasLength(2));
      expect(uploadedAssetIds(), ['remote-1']);
    });

    test('does no cloud ID work when the queued remote sync fails', () async {
      final remoteSync = sut.syncRemote();
      final queued = sut.syncRemote(enqueue: true);
      final cloudIdSync = sut.syncCloudIds();
      await pumpEventQueue();
      remoteSyncs.single.complete(true);
      await (remoteSync, queued).wait;
      await pumpEventQueue();
      remoteSyncs.last.completeError(Exception('offline'));
      await cloudIdSync;

      verifyNoCloudIdWork();
      expect(events, ['start', 'complete']);
    });

    test('uploads only the cloud IDs still missing after the remote sync', () async {
      final local = await ctx.newLocalAsset(checksum: 'checksum-2', iCloudId: 'cloud-2');
      await ctx.newRemoteAsset(id: 'remote-2', ownerId: userId, checksum: 'checksum-2');

      final cloudIdSync = sut.syncCloudIds();
      await pumpEventQueue();
      await ctx.newRemoteAssetCloudId(
        id: 'remote-2',
        cloudId: 'cloud-2',
        createdAt: local.createdAt,
        adjustmentTime: local.adjustmentTime,
        latitude: .some(local.latitude!),
        longitude: .some(local.longitude!),
      );
      remoteSyncs.single.complete(true);
      await cloudIdSync;

      expect(uploadedAssetIds(), ['remote-1']);
      expect(events, ['start', 'complete']);
    });

    test('does no cloud ID work when the remote sync fails', () async {
      final cloudIdSync = sut.syncCloudIds();
      await pumpEventQueue();
      remoteSyncs.single.completeError(Exception('offline'));
      await cloudIdSync;

      verifyNoCloudIdWork();
      expect(events, ['start', 'complete']);
    });

    test('shares one task between calls while waiting for the remote sync', () async {
      final first = sut.syncCloudIds();
      final second = sut.syncCloudIds();
      await pumpEventQueue();
      remoteSyncs.single.complete(true);
      await (first, second).wait;

      expect(uploadedAssetIds(), ['remote-1']);
      expect(events, ['start', 'complete']);
    });

    test('does no cloud ID work when cancelled while waiting for the remote sync', () async {
      final cloudIdSync = sut.syncCloudIds();
      await pumpEventQueue();
      await sut.cancel();
      remoteSyncs.single.complete(true);
      await cloudIdSync;
      await pumpEventQueue();

      verifyNoCloudIdWork();
      expect(events, ['start', 'complete', 'error']);
    });

    test('does no cloud ID work when cancelled just as the remote sync succeeds', () async {
      sut = BackgroundSyncManager(runInIsolate: runInProcess, onRemoteSyncComplete: (_) => unawaited(sut.cancel()));

      final cloudIdSync = sut.syncCloudIds();
      await pumpEventQueue();
      remoteSyncs.single.complete(true);
      await cloudIdSync;
      await pumpEventQueue();

      verifyNoCloudIdWork();
    });

    test('stops the cloud ID work when cancelled after the remote sync', () async {
      final resolving = Completer<List<CloudIdResult>>();
      when(() => nativeSyncApi.getCloudIdForAssetIds(any())).thenAnswer((_) => resolving.future);

      final cloudIdSync = sut.syncCloudIds();
      await pumpEventQueue();
      remoteSyncs.single.complete(true);
      await untilCalled(() => nativeSyncApi.getCloudIdForAssetIds(any()));
      await sut.cancel();
      resolving.complete([CloudIdResult(assetId: 'local-1', cloudId: 'cloud-1')]);
      await cloudIdSync;
      await pumpEventQueue();

      verifyNever(() => assetsApi.updateBulkAssetMetadata(any(), abortTrigger: any(named: 'abortTrigger')));
      expect(events, ['start', 'complete', 'error']);
    });

    test('does not sync on other platforms', () async {
      debugDefaultTargetPlatformOverride = .android;

      await sut.syncCloudIds();

      expect(remoteSyncs, isEmpty);
      verifyNoCloudIdWork();
      expect(events, ['start', 'complete']);
    });
  });
}
