import 'package:async/async.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/infrastructure/repositories/partner.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/remote_album.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/sync_stream.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline.repository.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:openapi/api.dart';

import '../repository_context.dart';

void main() {
  late MediumRepositoryContext ctx;
  late TimelineRepository sut;

  setUpAll(() async {
    await initializeDateFormatting();
  });

  setUp(() {
    ctx = MediumRepositoryContext();
    sut = TimelineRepository(ctx.db);
  });

  tearDown(() async {
    await ctx.dispose();
  });

  group('remoteAlbum assets', () {
    test('no duplicate assets when identical checksum appears in multiple local asset rows', () async {
      // Regression check for #23273: a LEFT OUTER JOIN on checksum would fan out and create duplicates
      // happens when same photo exists in multiple albums on device
      final user = await ctx.newUser();
      const checksum = 'yolo';
      final album = await ctx.newRemoteAlbum(ownerId: user.id);
      final remoteAsset = await ctx.newRemoteAsset(ownerId: user.id, checksum: checksum);
      await ctx.newRemoteAlbumAsset(albumId: album.id, assetId: remoteAsset.id);

      final localAsset1 = await ctx.newLocalAsset(checksum: checksum);
      final localAsset2 = await ctx.newLocalAsset(checksum: checksum);

      final query = sut.remoteAlbum(album.id, .day);

      final buckets = await query.bucketSource().first;
      expect(buckets, hasLength(1));
      expect(buckets.single.assetCount, 1);

      final assets = await query.assetSource(0, 10);
      expect(assets, hasLength(1));
      expect((assets.first as RemoteAsset).id, remoteAsset.id);
      expect([localAsset1.id, localAsset2.id], contains((assets.first as RemoteAsset).localId));
    });

    test('orders shifted album assets in both directions and keeps normal asset order (#28852)', () async {
      final user = await ctx.newUser();
      final descendingAlbum = await ctx.newRemoteAlbum(ownerId: user.id, order: .desc);
      final ascendingAlbum = await ctx.newRemoteAlbum(ownerId: user.id, order: .asc);
      final shiftedLater = await ctx.newRemoteAsset(
        ownerId: user.id,
        createdAt: DateTime.utc(2024, 9, 2, 12),
        localDateTime: DateTime.utc(2024, 9, 3, 12),
      );
      final shiftedEarlier = await ctx.newRemoteAsset(
        ownerId: user.id,
        createdAt: DateTime.utc(2024, 9, 3, 12),
        localDateTime: DateTime.utc(2024, 9, 2, 12),
      );
      final normalLater = await ctx.newRemoteAsset(
        ownerId: user.id,
        createdAt: DateTime.utc(2024, 9, 4, 14),
        localDateTime: DateTime.utc(2024, 9, 4, 14),
      );
      final normalEarlier = await ctx.newRemoteAsset(
        ownerId: user.id,
        createdAt: DateTime.utc(2024, 9, 4, 12),
        localDateTime: DateTime.utc(2024, 9, 4, 12),
      );
      final seeded = [shiftedLater, shiftedEarlier, normalLater, normalEarlier];
      for (final asset in seeded) {
        await ctx.newRemoteAlbumAsset(albumId: descendingAlbum.id, assetId: asset.id);
        await ctx.newRemoteAlbumAsset(albumId: ascendingAlbum.id, assetId: asset.id);
      }

      final descending = sut.remoteAlbum(descendingAlbum.id, .day);
      final ascending = sut.remoteAlbum(ascendingAlbum.id, .day);

      final buckets = await descending.bucketSource().first;
      expect(buckets, hasLength(3));
      expect(buckets.map((bucket) => bucket.assetCount), [2, 1, 1]);

      final descendingAssets = await descending.assetSource(0, 10);
      expect(descendingAssets.map((asset) => (asset as RemoteAsset).id), [
        normalLater.id,
        normalEarlier.id,
        shiftedLater.id,
        shiftedEarlier.id,
      ]);

      final ascendingAssets = await ascending.assetSource(0, 10);
      expect(ascendingAssets.map((asset) => (asset as RemoteAsset).id), [
        shiftedEarlier.id,
        shiftedLater.id,
        normalEarlier.id,
        normalLater.id,
      ]);
    });
  });

  group('remoteAlbum visibility', () {
    late String albumId;
    late String stillId;
    late String archivedId;

    setUp(() async {
      final user = await ctx.newUser();
      albumId = (await ctx.newRemoteAlbum(ownerId: user.id, order: .desc)).id;
      final motion = await ctx.newRemoteAsset(
        ownerId: user.id,
        type: .video,
        visibility: .hidden,
        createdAt: DateTime.utc(2024, 9, 3, 12),
      );
      final still = await ctx.newRemoteAsset(
        ownerId: user.id,
        livePhotoVideoId: motion.id,
        createdAt: DateTime.utc(2024, 9, 3, 12),
      );
      final archived = await ctx.newRemoteAsset(
        ownerId: user.id,
        visibility: .archive,
        createdAt: DateTime.utc(2024, 9, 2, 12),
      );
      stillId = still.id;
      archivedId = archived.id;
      for (final asset in [motion, still, archived]) {
        await ctx.newRemoteAlbumAsset(albumId: albumId, assetId: asset.id);
      }
    });

    test('shows a live photo once and keeps archived assets when grouped by day', () async {
      final query = sut.remoteAlbum(albumId, .day);

      final buckets = await query.bucketSource().first;
      expect(buckets.map((bucket) => bucket.assetCount), [1, 1]);

      final assets = await query.assetSource(0, 10);
      expect(assets.map((asset) => (asset as RemoteAsset).id), [stillId, archivedId]);
    });

    test('bucket count matches the visible assets without grouping', () async {
      final query = sut.remoteAlbum(albumId, .none);

      final buckets = await query.bucketSource().first;
      final assets = await query.assetSource(0, 10);
      expect(assets, hasLength(2));
      expect(buckets.fold(0, (total, bucket) => total + bucket.assetCount), assets.length);
    });
  });

  group('person assets', () {
    test('includes partner assets even when the partner is not shown in the timeline', () async {
      final user = await ctx.newUser();
      final partner = await ctx.newUser();
      final stranger = await ctx.newUser();
      await ctx.newPartner(sharedById: partner.id, sharedWithId: user.id, inTimeline: false);

      final person = await ctx.newPerson(ownerId: user.id);
      final partnerAsset = await ctx.newRemoteAsset(ownerId: partner.id);
      final strangerAsset = await ctx.newRemoteAsset(ownerId: stranger.id);
      await ctx.newFace(assetId: partnerAsset.id, personId: person.id);
      await ctx.newFace(assetId: strangerAsset.id, personId: person.id);

      final assets = await sut.person(user.id, person.id, .day).assetSource(0, 10);
      expect(assets.map((a) => (a as RemoteAsset).id), [partnerAsset.id]);
    });

    test('does not duplicate an asset that has multiple face records for the same person', () async {
      // Regression check for #26723: an INNER JOIN between remote_asset_entity and asset_face_entity
      // fanned out one asset into N rows when N face records pointed at the same (asset, person) pair
      final user = await ctx.newUser();
      final asset = await ctx.newRemoteAsset(ownerId: user.id);

      final person = await ctx.newPerson(ownerId: user.id);
      await ctx.newFace(assetId: asset.id, personId: person.id);
      await ctx.newFace(assetId: asset.id, personId: person.id);

      final query = sut.person(user.id, person.id, .day);

      final buckets = await query.bucketSource().first;
      expect(buckets, hasLength(1));
      expect(buckets.single.assetCount, 1);

      final assets = await query.assetSource(0, 10);
      expect(assets, hasLength(1));
      expect((assets.first as RemoteAsset).id, asset.id);
    });

    test('orders shifted person assets by effective date (#28852)', () async {
      final user = await ctx.newUser();
      final person = await ctx.newPerson(ownerId: user.id);
      final shiftedLater = await ctx.newRemoteAsset(
        ownerId: user.id,
        createdAt: DateTime.utc(2024, 9, 2, 12),
        localDateTime: DateTime.utc(2024, 9, 3, 12),
      );
      final shiftedEarlier = await ctx.newRemoteAsset(
        ownerId: user.id,
        createdAt: DateTime.utc(2024, 9, 3, 12),
        localDateTime: DateTime.utc(2024, 9, 2, 12),
      );
      await ctx.newFace(assetId: shiftedLater.id, personId: person.id);
      await ctx.newFace(assetId: shiftedEarlier.id, personId: person.id);

      final query = sut.person(user.id, person.id, .day);

      final buckets = await query.bucketSource().first;
      expect(buckets, hasLength(2));

      final assets = await query.assetSource(0, 10);
      expect(assets.map((asset) => (asset as RemoteAsset).id), [shiftedLater.id, shiftedEarlier.id]);
    });
  });

  group('place assets', () {
    const city = 'Paris';
    late String userId;
    late String otherUserId;

    setUp(() async {
      userId = (await ctx.newUser()).id;
      otherUserId = (await ctx.newUser()).id;
    });

    Future<String> newPlaceAsset({required String ownerId}) async {
      final asset = await ctx.newRemoteAsset(ownerId: ownerId);
      await ctx.newRemoteExif(assetId: asset.id, city: city);
      return asset.id;
    }

    Future<String> newSharedAlbum({required String ownerId, required String assetId}) async {
      final album = await ctx.newRemoteAlbum(ownerId: ownerId);
      await RemoteAlbumRepository(ctx.db).addUsers(album.id, [userId]);
      await ctx.newRemoteAlbumAsset(albumId: album.id, assetId: assetId);
      return album.id;
    }

    Future<void> leaveAlbum(String albumId) async {
      await RemoteAlbumRepository(ctx.db).removeUser(albumId, userId: userId);
      await SyncStreamRepository(ctx.db).deleteAlbumsV1([SyncAlbumDeleteV1(albumId: albumId)]);
    }

    Future<List<int>> bucketCounts() async {
      final buckets = await sut.place(userId, city, .day).bucketSource().first;
      return buckets.map((bucket) => bucket.assetCount).toList();
    }

    Future<List<String>> assetIds() async {
      final assets = await sut.place(userId, city, .day).assetSource(0, 10);
      return assets.map((asset) => (asset as RemoteAsset).id).toList();
    }

    test('includes own assets', () async {
      final assetId = await newPlaceAsset(ownerId: userId);

      expect(await bucketCounts(), [1]);
      expect(await assetIds(), [assetId]);
    });

    test('includes partner assets even when the partner is not shown in the timeline', () async {
      await ctx.newPartner(sharedById: otherUserId, sharedWithId: userId, inTimeline: false);
      final assetId = await newPlaceAsset(ownerId: otherUserId);

      expect(await bucketCounts(), [1]);
      expect(await assetIds(), [assetId]);
    });

    test('excludes assets of a former partner', () async {
      await ctx.newPartner(sharedById: otherUserId, sharedWithId: userId);
      await newPlaceAsset(ownerId: otherUserId);
      await PartnerRepository(ctx.db).deletePartner(sharedById: otherUserId, sharedWithId: userId);

      expect(await bucketCounts(), isEmpty);
      expect(await assetIds(), isEmpty);
    });

    test('excludes assets of a user the current user only shares to', () async {
      await ctx.newPartner(sharedById: userId, sharedWithId: otherUserId);
      await newPlaceAsset(ownerId: otherUserId);

      expect(await bucketCounts(), isEmpty);
      expect(await assetIds(), isEmpty);
    });

    test('includes assets in a shared album once', () async {
      final assetId = await newPlaceAsset(ownerId: otherUserId);
      for (var i = 0; i < 2; i++) {
        await newSharedAlbum(ownerId: otherUserId, assetId: assetId);
      }

      expect(await bucketCounts(), [1]);
      expect(await assetIds(), [assetId]);
    });

    test('excludes assets of an album the user left', () async {
      final assetId = await newPlaceAsset(ownerId: otherUserId);
      final albumId = await newSharedAlbum(ownerId: otherUserId, assetId: assetId);
      await leaveAlbum(albumId);

      expect(await bucketCounts(), isEmpty);
      expect(await assetIds(), isEmpty);
    });

    test('emits new buckets when a partner or album is removed', () async {
      await ctx.newPartner(sharedById: otherUserId, sharedWithId: userId);
      await newPlaceAsset(ownerId: otherUserId);
      final albumOwner = await ctx.newUser();
      final albumAssetId = await newPlaceAsset(ownerId: albumOwner.id);
      final albumId = await newSharedAlbum(ownerId: albumOwner.id, assetId: albumAssetId);

      final queue = StreamQueue(
        sut
            .place(userId, city, .day)
            .bucketSource()
            .map((buckets) => buckets.fold(0, (total, bucket) => total + bucket.assetCount)),
      );
      expect(await queue.next, 2);

      await PartnerRepository(ctx.db).deletePartner(sharedById: otherUserId, sharedWithId: userId);
      expect(await queue.next, 1);

      await leaveAlbum(albumId);
      expect(await queue.next, 0);

      await queue.cancel();
    });
  });

  group('live photos', () {
    test('remote-only live photo contains livePhotoVideoId and is marked as a motion photo', () async {
      final user = await ctx.newUser();
      final asset = await ctx.newRemoteAsset(ownerId: user.id, livePhotoVideoId: 'motion-photo-1');

      final assets = await sut.main([user.id], .day).assetSource(0, 10);

      expect(assets, hasLength(1));
      final remote = assets.single as RemoteAsset;
      expect(remote.id, asset.id);
      expect(remote.livePhotoVideoId, 'motion-photo-1');
      expect(remote.isMotionPhoto, isTrue);
      expect(remote.localId, isNull);
    });

    test('merged live photo resolves localId and is marked as a motion photo', () async {
      final user = await ctx.newUser();
      const checksum = 'shared-live-photo-checksum';
      final asset = await ctx.newRemoteAsset(ownerId: user.id, checksum: checksum, livePhotoVideoId: 'motion-photo-2');
      final local = await ctx.newLocalAsset(checksum: checksum);

      final assets = await sut.main([user.id], .day).assetSource(0, 10);

      expect(assets, hasLength(1));
      final remote = assets.single as RemoteAsset;
      expect(remote.id, asset.id);
      expect(remote.livePhotoVideoId, 'motion-photo-2');
      expect(remote.isMotionPhoto, isTrue);
      expect(remote.localId, local.id);
    });
  });

  group('localAlbum assets', () {
    late String userId;
    late String otherUserId;

    setUp(() async {
      final user = await ctx.newUser();
      userId = user.id;
      await ctx.newAuthUser(id: userId);
      final other = await ctx.newUser();
      otherUserId = other.id;
    });

    test('does not duplicate assets when a partner shares the checksum', () async {
      const checksum = 'shared-partner-checksum';
      final album = await ctx.newLocalAlbum();
      final local = await ctx.newLocalAsset(checksum: checksum);
      await ctx.newLocalAlbumAsset(albumId: album.id, assetId: local.id);
      final myRemote = await ctx.newRemoteAsset(ownerId: userId, checksum: checksum);
      await ctx.newRemoteAsset(ownerId: otherUserId, checksum: checksum);

      final assets = await sut.localAlbum(album.id, .day).assetSource(0, 10);

      expect(assets, hasLength(1));
      final asset = assets.single as LocalAsset;
      expect(asset.id, local.id);
      // Must resolve the current user's remote id
      expect(asset.remoteId, myRemote.id);
    });

    test('bucket count ignores a partner sharing the checksum', () async {
      const checksum = 'shared-partner-checksum';
      final album = await ctx.newLocalAlbum();
      final local = await ctx.newLocalAsset(checksum: checksum);
      await ctx.newLocalAlbumAsset(albumId: album.id, assetId: local.id);
      await ctx.newRemoteAsset(ownerId: userId, checksum: checksum);
      await ctx.newRemoteAsset(ownerId: otherUserId, checksum: checksum);

      final buckets = await sut.localAlbum(album.id, .day).bucketSource().first;

      expect(buckets, hasLength(1));
      expect(buckets.single.assetCount, 1);
    });
  });

  group('main backup selection', () {
    test('excludes local assets whose album is not selected for backup', () async {
      final user = await ctx.newUser();
      final album = await ctx.newLocalAlbum(backupSelection: .none);
      final asset = await ctx.newLocalAsset();
      await ctx.newLocalAlbumAsset(albumId: album.id, assetId: asset.id);

      final query = sut.main([user.id], .day);

      expect(await query.bucketSource().first, isEmpty);
      expect(await query.assetSource(0, 10), isEmpty);
    });

    test('excludes local assets in an excluded album even when also in a selected album', () async {
      final user = await ctx.newUser();
      final selected = await ctx.newLocalAlbum(backupSelection: .selected);
      final excluded = await ctx.newLocalAlbum(backupSelection: .excluded);
      final asset = await ctx.newLocalAsset();
      await ctx.newLocalAlbumAsset(albumId: selected.id, assetId: asset.id);
      await ctx.newLocalAlbumAsset(albumId: excluded.id, assetId: asset.id);

      final query = sut.main([user.id], .day);

      expect(await query.bucketSource().first, isEmpty);
      expect(await query.assetSource(0, 10), isEmpty);
    });

    test('mainWithAllLocalAssets includes local assets regardless of album selection', () async {
      final user = await ctx.newUser();
      final none = await ctx.newLocalAlbum(backupSelection: .none);
      final excluded = await ctx.newLocalAlbum(backupSelection: .excluded);
      final unselectedAsset = await ctx.newLocalAsset();
      final excludedAsset = await ctx.newLocalAsset();
      await ctx.newLocalAlbumAsset(albumId: none.id, assetId: unselectedAsset.id);
      await ctx.newLocalAlbumAsset(albumId: excluded.id, assetId: excludedAsset.id);

      final query = sut.mainWithAllLocalAssets([user.id], .day);

      final buckets = await query.bucketSource().first;
      expect(buckets.fold<int>(0, (sum, bucket) => sum + bucket.assetCount), 2);

      final assets = await query.assetSource(0, 10);
      expect(assets.map((asset) => (asset as LocalAsset).id), containsAll([unselectedAsset.id, excludedAsset.id]));
    });
  });
}
