import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/album/album.model.dart';
import 'package:immich_mobile/providers/background_sync.provider.dart';
import 'package:immich_mobile/providers/backup/backup.provider.dart';
import 'package:immich_mobile/providers/infrastructure/album.provider.dart';
import 'package:immich_mobile/utils/upload_speed_calculator.dart';
import 'package:mocktail/mocktail.dart';

import '../service.mocks.dart';
import '../unit/factories/remote_album_factory.dart';

class TestBackupNotifier extends BackupNotifier {
  TestBackupNotifier() : super(MockForegroundUploadService(), MockBackgroundUploadService(), UploadSpeedManager());
}

void main() {
  late MockRemoteAlbumService remoteAlbumService;
  late ProviderContainer container;

  setUp(() {
    remoteAlbumService = MockRemoteAlbumService();
    container = ProviderContainer(
      overrides: [
        backupProvider.overrideWith((_) => TestBackupNotifier()),
        remoteAlbumServiceProvider.overrideWithValue(remoteAlbumService),
      ],
    );
  });

  tearDown(() {
    container.dispose();
  });

  test('refreshes initialized remoteAlbumProvider when remote sync succeeds', () async {
    final initialAlbum = RemoteAlbumFactory.create(id: 'album-1', assetCount: 3);
    final updatedAlbum = RemoteAlbumFactory.create(id: 'album-1', assetCount: 5);

    when(() => remoteAlbumService.getAll()).thenAnswer((_) async => [initialAlbum]);
    await container.read(remoteAlbumProvider.notifier).refresh();
    expect(container.read(remoteAlbumProvider).albums.single.assetCount, 3);

    when(() => remoteAlbumService.getAll()).thenAnswer((_) async => [updatedAlbum]);
    container.read(backgroundSyncProvider).onRemoteSyncComplete?.call(true);
    await pumpEventQueue();

    expect(container.read(remoteAlbumProvider).albums.single.assetCount, 5);
    verify(() => remoteAlbumService.getAll()).called(2);
  });

  test('does not refresh remoteAlbumProvider when remote sync fails or returns null', () async {
    final initialAlbum = RemoteAlbumFactory.create(id: 'album-1', assetCount: 3);
    when(() => remoteAlbumService.getAll()).thenAnswer((_) async => [initialAlbum]);
    await container.read(remoteAlbumProvider.notifier).refresh();

    final manager = container.read(backgroundSyncProvider);
    manager.onRemoteSyncComplete?.call(false);
    manager.onRemoteSyncComplete?.call(null);
    await pumpEventQueue();

    verify(() => remoteAlbumService.getAll()).called(1);
  });

  test('does not initialize or refresh remoteAlbumProvider when not yet read', () async {
    expect(container.exists(remoteAlbumProvider), isFalse);

    container.read(backgroundSyncProvider).onRemoteSyncComplete?.call(true);
    await pumpEventQueue();

    expect(container.exists(remoteAlbumProvider), isFalse);
    verifyNever(() => remoteAlbumService.getAll());
  });

  test('swallows refresh error from unawaited onRemoteSyncComplete callback', () async {
    final initialAlbum = RemoteAlbumFactory.create(id: 'album-1', assetCount: 3);
    when(() => remoteAlbumService.getAll()).thenAnswer((_) async => [initialAlbum]);
    await container.read(remoteAlbumProvider.notifier).refresh();

    when(() => remoteAlbumService.getAll()).thenThrow(Exception('db error'));
    container.read(backgroundSyncProvider).onRemoteSyncComplete?.call(true);
    await pumpEventQueue();

    expect(container.read(remoteAlbumProvider).albums.single.assetCount, 3);
  });

  test('coalesces overlapping refresh calls on RemoteAlbumNotifier', () async {
    final completer = Completer<List<RemoteAlbum>>();
    final album = RemoteAlbumFactory.create(id: 'album-1', assetCount: 4);
    when(() => remoteAlbumService.getAll()).thenAnswer((_) => completer.future);

    final notifier = container.read(remoteAlbumProvider.notifier);
    final first = notifier.refresh();
    final second = notifier.refresh();

    completer.complete([album]);
    await Future.wait([first, second]);

    expect(container.read(remoteAlbumProvider).albums, [album]);
    verify(() => remoteAlbumService.getAll()).called(1);

    when(() => remoteAlbumService.getAll()).thenAnswer((_) async => [album.copyWith(assetCount: 6)]);
    await notifier.refresh();

    expect(container.read(remoteAlbumProvider).albums.single.assetCount, 6);
    verify(() => remoteAlbumService.getAll()).called(1);
  });
}
