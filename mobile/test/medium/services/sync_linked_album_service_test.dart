import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/services/sync_linked_album.service.dart';
import 'package:mocktail/mocktail.dart';

import '../../infrastructure/repository.mock.dart';
import '../../service.mocks.dart';
import '../service_context.dart';

void main() {
  late MediumServiceContext ctx;
  late MockAlbumApiRepository albumApi;
  late SyncLinkedAlbumService sut;

  setUp(() {
    ctx = MediumServiceContext();
    albumApi = MockAlbumApiRepository();
    sut = SyncLinkedAlbumService(
      ctx.db.localAlbumRepository,
      ctx.db.remoteAlbumRepository,
      albumApi,
      MockStoreService(),
    );
  });

  tearDown(() async {
    await ctx.dispose();
  });

  Future<List<String?>> links() async {
    final albums = await ctx.db.localAlbumRepository.getBackupAlbums();
    return albums.map((album) => album.linkedRemoteAlbumId).toList();
  }

  group('syncLinkedAlbums', () {
    test('restores the link and adds only the missing asset after a sync reset', () async {
      final user = await ctx.newUser();
      final album = await ctx.newRemoteAlbum(name: 'Camera', ownerId: user.id);
      final localAlbum = await ctx.newLocalAlbum(
        name: 'Camera',
        backupSelection: .selected,
        linkedRemoteAlbumId: album.id,
      );
      final oldPhoto = await ctx.newLocalAsset();
      final newPhoto = await ctx.newLocalAsset();
      await ctx.newLocalAlbumAsset(albumId: localAlbum.id, assetId: oldPhoto.id);
      await ctx.newLocalAlbumAsset(albumId: localAlbum.id, assetId: newPhoto.id);

      await ctx.db.syncStreamRepository.reset();
      expect(await links(), [null]);

      await ctx.newUser(id: user.id);
      await ctx.newRemoteAlbum(id: album.id, name: 'Camera', ownerId: user.id);
      final oldAsset = await ctx.newRemoteAsset(ownerId: user.id, checksum: oldPhoto.checksum);
      final newAsset = await ctx.newRemoteAsset(ownerId: user.id, checksum: newPhoto.checksum);
      await ctx.newRemoteAlbumAsset(albumId: album.id, assetId: oldAsset.id);
      when(
        () => albumApi.addAssets(album.id, [newAsset.id]),
      ).thenAnswer((_) async => (added: [newAsset.id], failed: <String>[]));

      await sut.syncLinkedAlbums(user.id);

      expect(await links(), [album.id]);
      verify(() => albumApi.addAssets(album.id, [newAsset.id])).called(1);
      final albumAssets = await ctx.db.remoteAlbumRepository.getAssets(album.id);
      expect(albumAssets.map((asset) => asset.id), unorderedEquals([oldAsset.id, newAsset.id]));
    });

    test('links two local albums with the same name to the same server album', () async {
      final user = await ctx.newUser();
      final album = await ctx.newRemoteAlbum(name: 'Camera', ownerId: user.id);
      await ctx.newLocalAlbum(name: 'Camera', backupSelection: .selected);
      await ctx.newLocalAlbum(name: 'Camera', backupSelection: .selected);

      await sut.syncLinkedAlbums(user.id);

      expect(await links(), [album.id, album.id]);
    });

    test('does not guess between two server albums with the same name', () async {
      final user = await ctx.newUser();
      await ctx.newRemoteAlbum(name: 'Camera', ownerId: user.id, createdAt: DateTime(2026));
      await ctx.newRemoteAlbum(name: 'Camera', ownerId: user.id, createdAt: DateTime(2025));
      await ctx.newLocalAlbum(name: 'Camera', backupSelection: .selected);

      await sut.syncLinkedAlbums(user.id);

      expect(await links(), [null]);
      verifyZeroInteractions(albumApi);
    });

    test('does not link to an album shared by another user', () async {
      final user = await ctx.newUser();
      final other = await ctx.newUser();
      final album = await ctx.newRemoteAlbum(name: 'Camera', ownerId: other.id);
      await ctx.db.remoteAlbumRepository.addUsers(album.id, [user.id]);
      await ctx.newLocalAlbum(name: 'Camera', backupSelection: .selected);

      await sut.syncLinkedAlbums(user.id);

      expect(await links(), [null]);
      verifyZeroInteractions(albumApi);
    });
  });

  group('manageLinkedAlbums', () {
    test('links to the newest of two server albums with the same name', () async {
      final user = await ctx.newUser();
      final newest = await ctx.newRemoteAlbum(name: 'Camera', ownerId: user.id, createdAt: DateTime(2026));
      await ctx.newRemoteAlbum(name: 'Camera', ownerId: user.id, createdAt: DateTime(2025));
      await ctx.newLocalAlbum(name: 'Camera', backupSelection: .selected);

      await sut.manageLinkedAlbums(await ctx.db.localAlbumRepository.getBackupAlbums(), user.id);

      expect(await links(), [newest.id]);
    });
  });
}
