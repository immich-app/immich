import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/services/sync_linked_album.service.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';
import 'package:immich_mobile/providers/infrastructure/store.provider.dart';
import 'package:immich_mobile/repositories/album_api_repository.dart';
import 'package:mocktail/mocktail.dart';

import '../../infrastructure/repository.mock.dart';
import '../../service.mocks.dart';
import '../../unit/factories/local_album_factory.dart';
import '../../unit/factories/remote_album_factory.dart';

void main() {
  // A container with the service's deps overridden but cancellationProvider left
  // alone, i.e. the root (main) isolate, where cancellationProvider has no
  // override and throws if read. The UI reads this provider here.
  ProviderContainer rootContainer() {
    final drift = MockDrift();
    when(() => drift.localAlbumRepository).thenReturn(MockLocalAlbumRepository());
    when(() => drift.remoteAlbumRepository).thenReturn(MockRemoteAlbumRepository());
    final container = ProviderContainer(
      overrides: [
        driftProvider.overrideWithValue(drift),
        albumApiRepositoryProvider.overrideWithValue(MockAlbumApiRepository()),
        storeServiceProvider.overrideWithValue(MockStoreService()),
      ],
    );
    addTearDown(container.dispose);
    return container;
  }

  // Regression for #29125 (Sync Albums toggle) and #29119 (can't leave the album
  // selection screen): #28694 made the provider watch cancellationProvider, so
  // reading it off the isolate threw. The cancellation now lives on the isolate
  // call path, not the provider, so the UI can build it.
  test('builds on the root isolate without a cancellationProvider override', () {
    final container = rootContainer();

    expect(() => container.read(syncLinkedAlbumServiceProvider), returnsNormally);
    expect(container.read(syncLinkedAlbumServiceProvider), isA<SyncLinkedAlbumService>());
  });

  test('manageLinkedAlbums runs from the UI without a cancellation signal', () {
    final service = rootContainer().read(syncLinkedAlbumServiceProvider);

    expect(service.manageLinkedAlbums(const [], 'user-1'), completes);
  });

  group('syncLinkedAlbums', () {
    late MockLocalAlbumRepository localAlbums;
    late MockRemoteAlbumRepository remoteAlbums;
    late MockAlbumApiRepository albumApi;
    late SyncLinkedAlbumService sut;

    setUp(() {
      localAlbums = MockLocalAlbumRepository();
      remoteAlbums = MockRemoteAlbumRepository();
      albumApi = MockAlbumApiRepository();
      sut = SyncLinkedAlbumService(localAlbums, remoteAlbums, albumApi, MockStoreService());
    });

    test('links an unlinked album to the server album with the same name and adds its missing assets', () async {
      final cancellation = Completer<void>();
      final localAlbum = LocalAlbumFactory.create(name: 'Camera');
      final remoteAlbum = RemoteAlbumFactory.create(name: 'Camera');
      when(() => localAlbums.getBackupAlbums()).thenAnswer((_) async => [localAlbum]);
      when(() => localAlbums.linkRemoteAlbum(localAlbum.id, remoteAlbum.id)).thenAnswer((_) async {});
      when(() => remoteAlbums.getAllByName('Camera', 'user-1')).thenAnswer((_) async => [remoteAlbum]);
      when(() => remoteAlbums.get(remoteAlbum.id)).thenAnswer((_) async => remoteAlbum);
      when(
        () => remoteAlbums.getLinkedAssetIds('user-1', localAlbum.id, remoteAlbum.id),
      ).thenAnswer((_) async => ['asset-1']);
      when(() => remoteAlbums.addAssets(remoteAlbum.id, ['asset-1'])).thenAnswer((_) async => 1);
      when(
        () => albumApi.addAssets(remoteAlbum.id, ['asset-1'], abortTrigger: cancellation.future),
      ).thenAnswer((_) async => (added: ['asset-1'], failed: <String>[]));

      await sut.syncLinkedAlbums('user-1', cancellation: cancellation);

      verify(() => localAlbums.linkRemoteAlbum(localAlbum.id, remoteAlbum.id)).called(1);
      verify(() => remoteAlbums.addAssets(remoteAlbum.id, ['asset-1'])).called(1);
    });

    test('skips an unlinked album without creating a server album when no name matches', () async {
      when(() => localAlbums.getBackupAlbums()).thenAnswer((_) async => [LocalAlbumFactory.create(name: 'Camera')]);
      when(() => remoteAlbums.getAllByName('Camera', 'user-1')).thenAnswer((_) async => []);

      await sut.syncLinkedAlbums('user-1');

      verify(() => remoteAlbums.getAllByName('Camera', 'user-1')).called(1);
      verifyNever(() => localAlbums.linkRemoteAlbum(any(), any()));
      verifyZeroInteractions(albumApi);
    });
  });
}
