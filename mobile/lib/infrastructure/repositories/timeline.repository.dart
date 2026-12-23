import 'dart:async';

import 'package:drift/drift.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/data/db/main/table/local/asset.dart';
import 'package:immich_mobile/data/db/main/table/remote/asset.dart';
import 'package:immich_mobile/data/db/main/table/remote/asset.drift.dart';
import 'package:immich_mobile/domain/models/album/album.model.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/map.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/infrastructure/repositories/map.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline.repository.drift.dart';
import 'package:intl/intl.dart';
import 'package:stream_transform/stream_transform.dart';

@DriftAccessor()
class TimelineRepository extends DatabaseAccessor<Drift> with $TimelineRepositoryMixin {
  TimelineRepository(super.attachedDatabase);

  Drift get _db => attachedDatabase;

  Stream<List<String>> watchTimelineUserIds(String userId) {
    final query = _db.partnerEntity.selectOnly()
      ..addColumns([_db.partnerEntity.sharedById])
      ..where(_db.partnerEntity.inTimeline.equals(true) & _db.partnerEntity.sharedWithId.equals(userId));

    return query
        .map((row) => row.read(_db.partnerEntity.sharedById)!)
        .watch()
        // Add current user ID to the list
        .map((users) => users..add(userId));
  }

  TimelineQuery main(List<String> userIds, GroupAssetsBy groupBy) => (
    bucketSource: () => _watchMainBucket(userIds, groupBy: groupBy),
    assetSource: (offset, count) => _getMainBucketAssets(userIds, offset: offset, count: count),
    origin: TimelineOrigin.main,
  );

  Stream<List<Bucket>> _watchMainBucket(List<String> userIds, {GroupAssetsBy groupBy = GroupAssetsBy.day}) {
    if (groupBy == GroupAssetsBy.none || groupBy == GroupAssetsBy.auto) {
      throw UnsupportedError("$groupBy is not supported for watchMainBucket");
    }

    return _db.mergedAssetDrift.mergedBucket(userIds: userIds, groupBy: groupBy.index).map((row) {
      final date = row.bucketDate!.truncateDate(groupBy);
      return TimeBucket(date: date, assetCount: row.assetCount);
    }).watch();
  }

  Future<List<BaseAsset>> _getMainBucketAssets(List<String> userIds, {required int offset, required int count}) {
    return _db.mergedAssetDrift
        .mergedAsset(userIds: userIds, limit: (_) => Limit(count, offset))
        .map(
          (row) => row.remoteId != null && row.ownerId != null
              ? RemoteAsset(
                  id: row.remoteId!,
                  localId: row.localId,
                  name: row.name,
                  ownerId: row.ownerId!,
                  checksum: row.checksum,
                  type: row.type,
                  createdAt: row.createdAt,
                  updatedAt: row.updatedAt,
                  uploadedAt: row.uploadedAt,
                  thumbHash: row.thumbHash,
                  width: row.width,
                  height: row.height,
                  isFavorite: row.isFavorite,
                  durationMs: row.durationMs,
                  livePhotoVideoId: row.livePhotoVideoId,
                  stackId: row.stackId,
                  isEdited: row.isEdited,
                )
              : LocalAsset(
                  id: row.localId!,
                  remoteId: row.remoteId,
                  name: row.name,
                  checksum: row.checksum,
                  type: row.type,
                  createdAt: row.createdAt,
                  updatedAt: row.updatedAt,
                  width: row.width,
                  height: row.height,
                  isFavorite: row.isFavorite,
                  durationMs: row.durationMs,
                  orientation: row.orientation,
                  playbackStyle: AssetPlaybackStyle.values[row.playbackStyle],
                  cloudId: row.iCloudId,
                  latitude: row.latitude,
                  longitude: row.longitude,
                  adjustmentTime: row.adjustmentTime,
                  isEdited: row.isEdited,
                ),
        )
        .get();
  }

  /// Aspect ratio (width / height) of every main timeline asset, in the same order as [_getMainBucketAssets].
  Future<List<double>> mainAspectRatios(List<String> userIds) async {
    final rows = await _db.mergedAssetDrift.mergedAspectRatio(userIds: userIds).get();
    return rows.map((row) => _aspectRatioFromDims(row.width, row.height)).toList();
  }

  /// Top city names for one timeline day (local yyyy-MM-dd), used by the sticky date pill.
  Future<List<String>> mainDayCities(List<String> userIds, DateTime day) async {
    final key = DateFormat('yyyy-MM-dd', 'en_US').format(day);
    final rows = await _db.mergedAssetDrift.mergedDayCities(userIds: userIds, day: key).get();
    return rows.map((row) => row.city).whereType<String>().toList();
  }

  /// Number of assets in each stack for the main timeline (stack count chip).
  Future<Map<String, int>> mainStackCounts(List<String> userIds) async {
    final rows = await _db.mergedAssetDrift.mergedStackCounts(userIds: userIds).get();
    return {
      for (final row in rows)
        if (row.stackId != null) row.stackId!: row.assetCount,
    };
  }

  /// Top city names for one day inside any remote-asset timeline filter.
  Future<List<String>> _dayCitiesForRemoteFilter({
    required Expression<bool> Function($RemoteAssetEntityTable row) filter,
    required DateTime day,
    SortAssetsBy sortBy = SortAssetsBy.taken,
  }) async {
    final key = DateFormat('yyyy-MM-dd', 'en_US').format(day);
    final city = _db.remoteExifEntity.city;
    final count = _db.remoteAssetEntity.id.count();
    final query = _db.remoteAssetEntity.selectOnly()
      ..addColumns([city, count])
      ..join([
        innerJoin(
          _db.remoteExifEntity,
          _db.remoteExifEntity.assetId.equalsExp(_db.remoteAssetEntity.id),
          useColumns: false,
        ),
      ])
      ..where(
        filter(_db.remoteAssetEntity) &
            _db.remoteAssetEntity.effectiveCreatedAt(GroupAssetsBy.day, sortBy: sortBy).equals(key) &
            city.isNotNull() &
            city.equals('').not(),
      )
      ..groupBy([city])
      ..orderBy([OrderingTerm.desc(count)])
      ..limit(2);
    final rows = await query.get();
    return rows.map((row) => row.read(city)).whereType<String>().toList();
  }

  /// Number of assets per stack for any remote-asset timeline filter.
  Future<Map<String, int>> _stackCountsForRemoteFilter({
    required Expression<bool> Function($RemoteAssetEntityTable row) filter,
  }) async {
    final stackId = _db.remoteAssetEntity.stackId;
    final count = _db.remoteAssetEntity.id.count();
    final query = _db.remoteAssetEntity.selectOnly()
      ..addColumns([stackId, count])
      ..where(filter(_db.remoteAssetEntity) & stackId.isNotNull())
      ..groupBy([stackId]);
    final rows = await query.get();
    return {
      for (final row in rows)
        if (row.read(stackId) != null) row.read(stackId)!: row.read(count)!,
    };
  }

  Future<List<String>> remoteDayCities(String userId, DateTime day) =>
      _dayCitiesForRemoteFilter(filter: (row) => _remoteTimelineFilter(row, userId), day: day);

  Future<Map<String, int>> remoteStackCounts(String userId) =>
      _stackCountsForRemoteFilter(filter: (row) => _remoteTimelineFilter(row, userId));

  Future<List<String>> recentlyAddedDayCities(String userId, DateTime day) => _dayCitiesForRemoteFilter(
    filter: (row) => _recentlyAddedFilter(row, userId),
    day: day,
    sortBy: SortAssetsBy.uploaded,
  );

  Future<Map<String, int>> recentlyAddedStackCounts(String userId) =>
      _stackCountsForRemoteFilter(filter: (row) => _recentlyAddedFilter(row, userId));

  Future<List<String>> favoriteDayCities(String userId, DateTime day) =>
      _dayCitiesForRemoteFilter(filter: (row) => _favoriteFilter(row, userId), day: day);

  Future<Map<String, int>> favoriteStackCounts(String userId) =>
      _stackCountsForRemoteFilter(filter: (row) => _favoriteFilter(row, userId));

  Future<List<String>> trashDayCities(String userId, DateTime day) =>
      _dayCitiesForRemoteFilter(filter: (row) => _trashFilter(row, userId), day: day);

  Future<Map<String, int>> trashStackCounts(String userId) =>
      _stackCountsForRemoteFilter(filter: (row) => _trashFilter(row, userId));

  Future<List<String>> archivedDayCities(String userId, DateTime day) =>
      _dayCitiesForRemoteFilter(filter: (row) => _archivedFilter(row, userId), day: day);

  Future<Map<String, int>> archivedStackCounts(String userId) =>
      _stackCountsForRemoteFilter(filter: (row) => _archivedFilter(row, userId));

  Future<List<String>> lockedDayCities(String userId, DateTime day) =>
      _dayCitiesForRemoteFilter(filter: (row) => _lockedFilter(row, userId), day: day);

  Future<Map<String, int>> lockedStackCounts(String userId) =>
      _stackCountsForRemoteFilter(filter: (row) => _lockedFilter(row, userId));

  Future<List<String>> videoDayCities(String userId, DateTime day) =>
      _dayCitiesForRemoteFilter(filter: (row) => _videoFilter(row, userId), day: day);

  Future<Map<String, int>> videoStackCounts(String userId) =>
      _stackCountsForRemoteFilter(filter: (row) => _videoFilter(row, userId));

  Future<List<String>> personDayCities(String userId, String personId, DateTime day) =>
      _dayCitiesForRemoteFilter(filter: (row) => _personAssetFilter(userId, personId), day: day);

  Future<Map<String, int>> personStackCounts(String userId, String personId) =>
      _stackCountsForRemoteFilter(filter: (row) => _personAssetFilter(userId, personId));

  Future<List<String>> remoteAlbumDayCities(String albumId, DateTime day) async {
    final key = DateFormat('yyyy-MM-dd', 'en_US').format(day);
    final city = _db.remoteExifEntity.city;
    final count = _db.remoteAssetEntity.id.count();
    final query = _db.remoteAssetEntity.selectOnly()
      ..addColumns([city, count])
      ..join([
        innerJoin(
          _db.remoteAlbumAssetEntity,
          _db.remoteAlbumAssetEntity.assetId.equalsExp(_db.remoteAssetEntity.id),
          useColumns: false,
        ),
        innerJoin(
          _db.remoteExifEntity,
          _db.remoteExifEntity.assetId.equalsExp(_db.remoteAssetEntity.id),
          useColumns: false,
        ),
      ])
      ..where(
        _db.remoteAssetEntity.deletedAt.isNull() &
            _db.remoteAlbumAssetEntity.albumId.equals(albumId) &
            _db.remoteAssetEntity.effectiveCreatedAt(GroupAssetsBy.day).equals(key) &
            city.isNotNull() &
            city.equals('').not(),
      )
      ..groupBy([city])
      ..orderBy([OrderingTerm.desc(count)])
      ..limit(2);
    final rows = await query.get();
    return rows.map((row) => row.read(city)).whereType<String>().toList();
  }

  Future<Map<String, int>> remoteAlbumStackCounts(String albumId) async {
    final stackId = _db.remoteAssetEntity.stackId;
    final count = _db.remoteAssetEntity.id.count();
    final query = _db.remoteAssetEntity.selectOnly()
      ..addColumns([stackId, count])
      ..join([
        innerJoin(
          _db.remoteAlbumAssetEntity,
          _db.remoteAlbumAssetEntity.assetId.equalsExp(_db.remoteAssetEntity.id),
          useColumns: false,
        ),
      ])
      ..where(
        _db.remoteAssetEntity.deletedAt.isNull() &
            _db.remoteAlbumAssetEntity.albumId.equals(albumId) &
            stackId.isNotNull(),
      )
      ..groupBy([stackId]);
    final rows = await query.get();
    return {
      for (final row in rows)
        if (row.read(stackId) != null) row.read(stackId)!: row.read(count)!,
    };
  }

  TimelineQuery localAlbum(String albumId, GroupAssetsBy groupBy) => (
    bucketSource: () => _watchLocalAlbumBucket(albumId, groupBy: groupBy),
    assetSource: (offset, count) => _getLocalAlbumBucketAssets(albumId, offset: offset, count: count),
    origin: TimelineOrigin.localAlbum,
  );

  Stream<List<Bucket>> _watchLocalAlbumBucket(String albumId, {GroupAssetsBy groupBy = GroupAssetsBy.day}) {
    if (groupBy == GroupAssetsBy.none) {
      return _db.localAlbumAssetEntity
          .count(where: (row) => row.albumId.equals(albumId))
          .map(_generateBuckets)
          .watchSingle();
    }

    final assetCountExp = _db.localAssetEntity.id.count();
    final dateExp = _db.localAssetEntity.createdAt.dateFmt(groupBy, toLocal: true);

    final query =
        _db.localAssetEntity.selectOnly().join([
            innerJoin(
              _db.localAlbumAssetEntity,
              _db.localAlbumAssetEntity.assetId.equalsExp(_db.localAssetEntity.id),
              useColumns: false,
            ),
          ])
          ..addColumns([assetCountExp, dateExp])
          ..where(_db.localAlbumAssetEntity.albumId.equals(albumId))
          ..groupBy([dateExp])
          ..orderBy([OrderingTerm.desc(dateExp)]);

    return query.map((row) {
      final timeline = row.read(dateExp)!.truncateDate(groupBy);
      final assetCount = row.read(assetCountExp)!;
      return TimeBucket(date: timeline, assetCount: assetCount);
    }).watch();
  }

  Future<List<BaseAsset>> _getLocalAlbumBucketAssets(String albumId, {required int offset, required int count}) {
    final query =
        _db.localAssetEntity.select().join([
            innerJoin(
              _db.localAlbumAssetEntity,
              _db.localAlbumAssetEntity.assetId.equalsExp(_db.localAssetEntity.id),
              useColumns: false,
            ),
            leftOuterJoin(
              _db.remoteAssetEntity,
              _db.localAssetEntity.checksum.equalsExp(_db.remoteAssetEntity.checksum) &
                  _db.remoteAssetEntity.ownerId.isInQuery(
                    _db.selectOnly(_db.authUserEntity)
                      ..addColumns([_db.authUserEntity.id])
                      ..limit(1),
                  ),
              useColumns: false,
            ),
          ])
          ..addColumns([_db.remoteAssetEntity.id])
          ..where(_db.localAlbumAssetEntity.albumId.equals(albumId))
          ..orderBy([OrderingTerm.desc(_db.localAssetEntity.createdAt)])
          ..limit(count, offset: offset);

    return query
        .map((row) => row.readTable(_db.localAssetEntity).toDto(remoteId: row.read(_db.remoteAssetEntity.id)))
        .get();
  }

  /// Aspect ratio (width / height) of every local-album asset, in the same order as [_getLocalAlbumBucketAssets].
  Future<List<double>> localAlbumAspectRatios(String albumId) async {
    final query = _db.localAssetEntity.selectOnly()
      ..addColumns([_db.localAssetEntity.width, _db.localAssetEntity.height])
      ..join([
        innerJoin(
          _db.localAlbumAssetEntity,
          _db.localAlbumAssetEntity.assetId.equalsExp(_db.localAssetEntity.id),
          useColumns: false,
        ),
      ])
      ..where(_db.localAlbumAssetEntity.albumId.equals(albumId))
      ..orderBy([OrderingTerm.desc(_db.localAssetEntity.createdAt)]);
    final rows = await query.get();
    return rows
        .map((row) => _aspectRatioFromDims(row.read(_db.localAssetEntity.width), row.read(_db.localAssetEntity.height)))
        .toList(growable: false);
  }

  TimelineQuery remoteAlbum(String albumId, GroupAssetsBy groupBy) => (
    bucketSource: () => _watchRemoteAlbumBucket(albumId, groupBy: groupBy),
    assetSource: (offset, count) =>
        _getRemoteAlbumBucketAssets(albumId, groupBy: groupBy, offset: offset, count: count),
    origin: TimelineOrigin.remoteAlbum,
  );

  Stream<List<Bucket>> _watchRemoteAlbumBucket(String albumId, {GroupAssetsBy groupBy = GroupAssetsBy.day}) {
    if (groupBy == GroupAssetsBy.none) {
      return _db.remoteAlbumAssetEntity
          .count(where: (row) => row.albumId.equals(albumId))
          .map(_generateBuckets)
          .watch()
          .map((results) => results.isNotEmpty ? results.first : const <Bucket>[])
          .handleError((error) => const <Bucket>[]);
    }

    return (_db.remoteAlbumEntity.select()..where((row) => row.id.equals(albumId)))
        .watch()
        .switchMap((albums) {
          if (albums.isEmpty) {
            return Stream.value(const <Bucket>[]);
          }

          final album = albums.first;
          final isAscending = album.order == AlbumAssetOrder.asc;
          final assetCountExp = _db.remoteAssetEntity.id.count();
          final dateExp = _db.remoteAssetEntity.effectiveCreatedAt(groupBy);

          final query = _db.remoteAssetEntity.selectOnly()
            ..addColumns([assetCountExp, dateExp])
            ..join([
              innerJoin(
                _db.remoteAlbumAssetEntity,
                _db.remoteAlbumAssetEntity.assetId.equalsExp(_db.remoteAssetEntity.id),
                useColumns: false,
              ),
            ])
            ..where(_db.remoteAssetEntity.deletedAt.isNull() & _db.remoteAlbumAssetEntity.albumId.equals(albumId))
            ..groupBy([dateExp]);

          if (isAscending) {
            query.orderBy([OrderingTerm.asc(dateExp)]);
          } else {
            query.orderBy([OrderingTerm.desc(dateExp)]);
          }

          return query.map((row) {
            final timeline = row.read(dateExp)!.truncateDate(groupBy);
            final assetCount = row.read(assetCountExp)!;
            return TimeBucket(date: timeline, assetCount: assetCount);
          }).watch();
        })
        // If there's an error (e.g., album was deleted), return empty buckets
        .handleError((error) => const <Bucket>[]);
  }

  Future<List<BaseAsset>> _getRemoteAlbumBucketAssets(
    String albumId, {
    required int offset,
    required int count,
    GroupAssetsBy groupBy = GroupAssetsBy.day,
  }) async {
    final albumData = await (_db.remoteAlbumEntity.select()..where((row) => row.id.equals(albumId))).getSingleOrNull();

    // If album doesn't exist (was deleted), return empty list
    if (albumData == null) {
      return const <BaseAsset>[];
    }

    final isAscending = albumData.order == AlbumAssetOrder.asc;

    // Correlated subquery picks the first matching local asset by checksum,
    // avoiding fan-out when the same photo exists in multiple device albums (#23273).
    final localId = subqueryExpression<String>(
      _db.localAssetEntity.selectOnly()
        ..addColumns([_db.localAssetEntity.id])
        ..where(_db.localAssetEntity.checksum.equalsExp(_db.remoteAssetEntity.checksum))
        ..limit(1),
    );

    final query = _db.remoteAssetEntity.select().addColumns([localId]).join([
      innerJoin(
        _db.remoteAlbumAssetEntity,
        _db.remoteAlbumAssetEntity.assetId.equalsExp(_db.remoteAssetEntity.id),
        useColumns: false,
      ),
    ])..where(_db.remoteAssetEntity.deletedAt.isNull() & _db.remoteAlbumAssetEntity.albumId.equals(albumId));

    query.orderBy(
      _assetDateOrder(groupBy, ascending: isAscending).map((order) => order(_db.remoteAssetEntity)).toList(),
    );

    query.limit(count, offset: offset);

    return query.map((row) => row.readTable(_db.remoteAssetEntity).toDto(localId: row.read(localId))).get();
  }

  /// Aspect ratio (width / height) of every remote-album asset, in the same order as [_getRemoteAlbumBucketAssets].
  Future<List<double>> remoteAlbumAspectRatios(String albumId, GroupAssetsBy groupBy) async {
    final albumData = await (_db.remoteAlbumEntity.select()..where((row) => row.id.equals(albumId))).getSingleOrNull();
    if (albumData == null) {
      return const <double>[];
    }
    final isAscending = albumData.order == AlbumAssetOrder.asc;
    final query = _db.remoteAssetEntity.selectOnly()
      ..addColumns([_db.remoteAssetEntity.width, _db.remoteAssetEntity.height])
      ..join([
        innerJoin(
          _db.remoteAlbumAssetEntity,
          _db.remoteAlbumAssetEntity.assetId.equalsExp(_db.remoteAssetEntity.id),
          useColumns: false,
        ),
      ])
      ..where(_db.remoteAssetEntity.deletedAt.isNull() & _db.remoteAlbumAssetEntity.albumId.equals(albumId))
      ..orderBy(_assetDateOrder(groupBy, ascending: isAscending).map((order) => order(_db.remoteAssetEntity)).toList());
    final rows = await query.get();
    return rows
        .map(
          (row) => _aspectRatioFromDims(row.read(_db.remoteAssetEntity.width), row.read(_db.remoteAssetEntity.height)),
        )
        .toList(growable: false);
  }

  TimelineQuery fromAssets(List<BaseAsset> assets, TimelineOrigin origin) => (
    bucketSource: () => Stream.value(_generateBuckets(assets.length)),
    assetSource: (offset, count) => Future.value(assets.skip(offset).take(count).toList(growable: false)),
    origin: origin,
  );

  TimelineQuery fromAssetStream(List<BaseAsset> Function() getAssets, Stream<int> assetCount, TimelineOrigin origin) =>
      (
        bucketSource: () async* {
          yield _generateBuckets(getAssets().length);
          yield* assetCount.map(_generateBuckets);
        },
        assetSource: (offset, count) {
          final assets = getAssets();
          return Future.value(assets.skip(offset).take(count).toList(growable: false));
        },
        origin: origin,
      );

  TimelineQuery fromAssetsWithBuckets(List<BaseAsset> assets, TimelineOrigin origin) {
    // Sort assets by date descending and group by day
    final sorted = List<BaseAsset>.from(assets)..sort((a, b) => b.createdAt.compareTo(a.createdAt));
    final Map<DateTime, int> bucketCounts = {};
    for (final asset in sorted) {
      final localTime = asset.createdAt.toLocal();
      final date = DateTime(localTime.year, localTime.month, localTime.day);
      bucketCounts[date] = (bucketCounts[date] ?? 0) + 1;
    }

    final buckets = bucketCounts.entries.map((e) => TimeBucket(date: e.key, assetCount: e.value)).toList();

    return (
      bucketSource: () => Stream.value(buckets),
      assetSource: (offset, count) => Future.value(sorted.skip(offset).take(count).toList(growable: false)),
      origin: origin,
    );
  }

  Expression<bool> _remoteTimelineFilter($RemoteAssetEntityTable row, String ownerId) =>
      row.deletedAt.isNull() & row.visibility.equalsValue(AssetVisibility.timeline) & row.ownerId.equals(ownerId);

  TimelineQuery remote(String ownerId, GroupAssetsBy groupBy) => _remoteQueryBuilder(
    filter: (row) => _remoteTimelineFilter(row, ownerId),
    groupBy: groupBy,
    origin: TimelineOrigin.remoteAssets,
  );

  Future<List<double>> remoteAspectRatios(String ownerId) =>
      _remoteAspectRatios(filter: (row) => _remoteTimelineFilter(row, ownerId));

  Expression<bool> _recentlyAddedFilter($RemoteAssetEntityTable row, String userId) =>
      row.uploadedAt.isNotNull() &
      row.deletedAt.isNull() &
      row.ownerId.equals(userId) &
      (row.visibility.equalsValue(AssetVisibility.timeline) | row.visibility.equalsValue(AssetVisibility.archive));

  TimelineQuery recentlyAdded(String userId, GroupAssetsBy groupBy) => _remoteQueryBuilder(
    filter: (row) => _recentlyAddedFilter(row, userId),
    origin: TimelineOrigin.recentlyAdded,
    groupBy: groupBy,
    sortBy: SortAssetsBy.uploaded,
  );

  Future<List<double>> recentlyAddedAspectRatios(String userId) =>
      _remoteAspectRatios(filter: (row) => _recentlyAddedFilter(row, userId), sortBy: SortAssetsBy.uploaded);

  Expression<bool> _favoriteFilter($RemoteAssetEntityTable row, String userId) =>
      row.deletedAt.isNull() &
      row.isFavorite.equals(true) &
      row.ownerId.equals(userId) &
      (row.visibility.equalsValue(AssetVisibility.timeline) | row.visibility.equalsValue(AssetVisibility.archive));

  TimelineQuery favorite(String userId, GroupAssetsBy groupBy) => _remoteQueryBuilder(
    filter: (row) => _favoriteFilter(row, userId),
    groupBy: groupBy,
    origin: TimelineOrigin.favorite,
  );

  Future<List<double>> favoriteAspectRatios(String userId) =>
      _remoteAspectRatios(filter: (row) => _favoriteFilter(row, userId));

  Expression<bool> _trashFilter($RemoteAssetEntityTable row, String userId) =>
      row.deletedAt.isNotNull() & row.ownerId.equals(userId);

  TimelineQuery trash(String userId, GroupAssetsBy groupBy) => _remoteQueryBuilder(
    filter: (row) => _trashFilter(row, userId),
    groupBy: groupBy,
    origin: TimelineOrigin.trash,
    joinLocal: true,
  );

  Future<List<double>> trashAspectRatios(String userId) =>
      _remoteAspectRatios(filter: (row) => _trashFilter(row, userId));

  Expression<bool> _archivedFilter($RemoteAssetEntityTable row, String userId) =>
      row.deletedAt.isNull() & row.ownerId.equals(userId) & row.visibility.equalsValue(AssetVisibility.archive);

  TimelineQuery archived(String userId, GroupAssetsBy groupBy) => _remoteQueryBuilder(
    filter: (row) => _archivedFilter(row, userId),
    groupBy: groupBy,
    origin: TimelineOrigin.archive,
    joinLocal: true,
  );

  Future<List<double>> archivedAspectRatios(String userId) =>
      _remoteAspectRatios(filter: (row) => _archivedFilter(row, userId));

  Expression<bool> _lockedFilter($RemoteAssetEntityTable row, String userId) =>
      row.deletedAt.isNull() & row.visibility.equalsValue(AssetVisibility.locked) & row.ownerId.equals(userId);

  TimelineQuery locked(String userId, GroupAssetsBy groupBy) => _remoteQueryBuilder(
    filter: (row) => _lockedFilter(row, userId),
    origin: TimelineOrigin.lockedFolder,
    groupBy: groupBy,
  );

  Future<List<double>> lockedAspectRatios(String userId) =>
      _remoteAspectRatios(filter: (row) => _lockedFilter(row, userId));

  Expression<bool> _videoFilter($RemoteAssetEntityTable row, String userId) =>
      row.deletedAt.isNull() &
      row.type.equalsValue(AssetType.video) &
      row.visibility.equalsValue(AssetVisibility.timeline) &
      row.ownerId.equals(userId);

  TimelineQuery video(String userId, GroupAssetsBy groupBy) =>
      _remoteQueryBuilder(filter: (row) => _videoFilter(row, userId), origin: TimelineOrigin.video, groupBy: groupBy);

  Future<List<double>> videoAspectRatios(String userId) =>
      _remoteAspectRatios(filter: (row) => _videoFilter(row, userId));

  TimelineQuery place(String place, GroupAssetsBy groupBy) => (
    bucketSource: () => _watchPlaceBucket(place, groupBy: groupBy),
    assetSource: (offset, count) => _getPlaceBucketAssets(place, groupBy: groupBy, offset: offset, count: count),
    origin: TimelineOrigin.place,
  );

  TimelineQuery person(String userId, String personId, GroupAssetsBy groupBy) => (
    bucketSource: () => _watchPersonBucket(userId, personId, groupBy: groupBy),
    assetSource: (offset, count) =>
        _getPersonBucketAssets(userId, personId, groupBy: groupBy, offset: offset, count: count),
    origin: TimelineOrigin.person,
  );

  Stream<List<Bucket>> _watchPlaceBucket(String place, {GroupAssetsBy groupBy = GroupAssetsBy.day}) {
    if (groupBy == GroupAssetsBy.none) {
      // TODO: implement GroupAssetBy for place
      throw UnsupportedError("GroupAssetsBy.none is not supported for watchPlaceBucket");
    }

    final assetCountExp = _db.remoteAssetEntity.id.count();
    final dateExp = _db.remoteAssetEntity.effectiveCreatedAt(groupBy);

    final query = _db.remoteAssetEntity.selectOnly()
      ..addColumns([assetCountExp, dateExp])
      ..join([
        innerJoin(
          _db.remoteExifEntity,
          _db.remoteExifEntity.assetId.equalsExp(_db.remoteAssetEntity.id),
          useColumns: false,
        ),
      ])
      ..where(
        _db.remoteExifEntity.city.equals(place) &
            _db.remoteAssetEntity.deletedAt.isNull() &
            _db.remoteAssetEntity.visibility.equalsValue(AssetVisibility.timeline),
      )
      ..groupBy([dateExp])
      ..orderBy([OrderingTerm.desc(dateExp)]);

    return query.map((row) {
      final timeline = row.read(dateExp)!.truncateDate(groupBy);
      final assetCount = row.read(assetCountExp)!;
      return TimeBucket(date: timeline, assetCount: assetCount);
    }).watch();
  }

  Future<List<BaseAsset>> _getPlaceBucketAssets(
    String place, {
    required int offset,
    required int count,
    GroupAssetsBy groupBy = GroupAssetsBy.day,
  }) {
    final query =
        _db.remoteAssetEntity.select().join([
            innerJoin(
              _db.remoteExifEntity,
              _db.remoteExifEntity.assetId.equalsExp(_db.remoteAssetEntity.id),
              useColumns: false,
            ),
          ])
          ..where(
            _db.remoteAssetEntity.deletedAt.isNull() &
                _db.remoteAssetEntity.visibility.equalsValue(AssetVisibility.timeline) &
                _db.remoteExifEntity.city.equals(place),
          )
          ..orderBy(_assetDateOrder(groupBy).map((order) => order(_db.remoteAssetEntity)).toList())
          ..limit(count, offset: offset);
    return query.map((row) => row.readTable(_db.remoteAssetEntity).toDto()).get();
  }

  /// Aspect ratio (width / height) of every place-timeline asset, in the same order as [_getPlaceBucketAssets].
  Future<List<double>> placeAspectRatios(String place, GroupAssetsBy groupBy) async {
    final query = _db.remoteAssetEntity.selectOnly()
      ..addColumns([_db.remoteAssetEntity.width, _db.remoteAssetEntity.height])
      ..join([
        innerJoin(
          _db.remoteExifEntity,
          _db.remoteExifEntity.assetId.equalsExp(_db.remoteAssetEntity.id),
          useColumns: false,
        ),
      ])
      ..where(
        _db.remoteAssetEntity.deletedAt.isNull() &
            _db.remoteAssetEntity.visibility.equalsValue(AssetVisibility.timeline) &
            _db.remoteExifEntity.city.equals(place),
      )
      ..orderBy(_assetDateOrder(groupBy).map((order) => order(_db.remoteAssetEntity)).toList());
    final rows = await query.get();
    return rows
        .map(
          (row) => _aspectRatioFromDims(row.read(_db.remoteAssetEntity.width), row.read(_db.remoteAssetEntity.height)),
        )
        .toList(growable: false);
  }

  Expression<bool> _personAssetFilter(String userId, String personId) {
    final faceAssetIds = _db.assetFaceEntity.selectOnly()
      ..addColumns([_db.assetFaceEntity.assetId])
      ..where(
        _db.assetFaceEntity.personId.equals(personId) &
            _db.assetFaceEntity.isVisible.equals(true) &
            _db.assetFaceEntity.deletedAt.isNull(),
      );
    final partnerIds = _db.partnerEntity.selectOnly()
      ..addColumns([_db.partnerEntity.sharedById])
      ..where(_db.partnerEntity.sharedWithId.equals(userId));
    final albumAssetIds = _db.remoteAlbumAssetEntity.selectOnly()..addColumns([_db.remoteAlbumAssetEntity.assetId]);
    return _db.remoteAssetEntity.id.isInQuery(faceAssetIds) &
        (_db.remoteAssetEntity.ownerId.equals(userId) |
            _db.remoteAssetEntity.ownerId.isInQuery(partnerIds) |
            _db.remoteAssetEntity.id.isInQuery(albumAssetIds)) &
        _db.remoteAssetEntity.deletedAt.isNull() &
        _db.remoteAssetEntity.visibility.equalsValue(AssetVisibility.timeline);
  }

  Stream<List<Bucket>> _watchPersonBucket(String userId, String personId, {GroupAssetsBy groupBy = GroupAssetsBy.day}) {
    if (groupBy == GroupAssetsBy.none) {
      final query = _db.remoteAssetEntity.selectOnly()
        ..addColumns([_db.remoteAssetEntity.id.count()])
        ..where(_personAssetFilter(userId, personId));

      return query.map((row) {
        final count = row.read(_db.remoteAssetEntity.id.count())!;
        return _generateBuckets(count);
      }).watchSingle();
    }

    final assetCountExp = _db.remoteAssetEntity.id.count();
    final dateExp = _db.remoteAssetEntity.effectiveCreatedAt(groupBy);

    final query = _db.remoteAssetEntity.selectOnly()
      ..addColumns([assetCountExp, dateExp])
      ..where(_personAssetFilter(userId, personId))
      ..groupBy([dateExp])
      ..orderBy([OrderingTerm.desc(dateExp)]);

    return query.map((row) {
      final timeline = row.read(dateExp)!.truncateDate(groupBy);
      final assetCount = row.read(assetCountExp)!;
      return TimeBucket(date: timeline, assetCount: assetCount);
    }).watch();
  }

  Future<List<BaseAsset>> _getPersonBucketAssets(
    String userId,
    String personId, {
    required int offset,
    required int count,
    GroupAssetsBy groupBy = GroupAssetsBy.day,
  }) {
    final query = _db.remoteAssetEntity.select()
      ..where((_) => _personAssetFilter(userId, personId))
      ..orderBy(_assetDateOrder(groupBy))
      ..limit(count, offset: offset);

    return query.map((row) => row.toDto()).get();
  }

  /// Aspect ratio (width / height) of every person-timeline asset, in the same order as [_getPersonBucketAssets].
  Future<List<double>> personAspectRatios(String userId, String personId, GroupAssetsBy groupBy) async {
    final query = _db.remoteAssetEntity.selectOnly()
      ..addColumns([_db.remoteAssetEntity.width, _db.remoteAssetEntity.height])
      ..where(_personAssetFilter(userId, personId))
      ..orderBy(_assetDateOrder(groupBy).map((order) => order(_db.remoteAssetEntity)).toList());
    final rows = await query.get();
    return rows
        .map(
          (row) => _aspectRatioFromDims(row.read(_db.remoteAssetEntity.width), row.read(_db.remoteAssetEntity.height)),
        )
        .toList(growable: false);
  }

  /// Creates a geographic map query that can dynamically filter on changing [TimelineMapOptions]
  /// (most notably the active map bounds)
  TimelineQuery geographicMap(
    List<String> userIds,
    TimelineMapOptions Function() currentOptions,
    Stream<TimelineMapOptions> optionsStream,
    GroupAssetsBy groupBy,
  ) => (
    bucketSource: () => Stream.value(currentOptions())
        .followedBy(optionsStream)
        .switchMap(
          // Any error would kill the stream for all options; make sure the stream stays alive
          (options) => _watchMapBucket(userIds, options, groupBy: groupBy).handleError((_) {}),
        ),
    assetSource: (offset, count) => _getMapBucketAssets(userIds, currentOptions(), offset: offset, count: count),
    origin: TimelineOrigin.map,
  );

  Stream<List<Bucket>> _watchMapBucket(
    List<String> userId,
    TimelineMapOptions options, {
    GroupAssetsBy groupBy = GroupAssetsBy.day,
  }) {
    if (groupBy == GroupAssetsBy.none) {
      // TODO: Support GroupAssetsBy.none
      throw UnsupportedError("GroupAssetsBy.none is not supported for _watchMapBucket");
    }

    final assetCountExp = _db.remoteAssetEntity.id.count();
    final dateExp = _db.remoteAssetEntity.effectiveCreatedAt(groupBy);

    final query = _db.remoteAssetEntity.selectOnly()
      ..addColumns([assetCountExp, dateExp])
      ..join([
        innerJoin(
          _db.remoteExifEntity,
          _db.remoteExifEntity.assetId.equalsExp(_db.remoteAssetEntity.id),
          useColumns: false,
        ),
      ])
      ..where(
        _db.remoteAssetEntity.ownerId.isIn(userId) &
            _db.remoteExifEntity.inBounds(options.bounds) &
            _db.remoteAssetEntity.visibility.isIn([
              AssetVisibility.timeline.index,
              if (options.includeArchived) AssetVisibility.archive.index,
            ]) &
            _db.remoteAssetEntity.deletedAt.isNull(),
      )
      ..groupBy([dateExp])
      ..orderBy([OrderingTerm.desc(dateExp)]);

    if (options.onlyFavorites) {
      query.where(_db.remoteAssetEntity.isFavorite.equals(true));
    }

    final timeRange = options.timeRange;

    final hasCustomRange = timeRange.from != null || timeRange.to != null;

    if (hasCustomRange) {
      if (timeRange.from != null) {
        query.where(_db.remoteAssetEntity.createdAt.isBiggerOrEqualValue(timeRange.from!));
      }

      if (timeRange.to != null) {
        query.where(_db.remoteAssetEntity.createdAt.isSmallerOrEqualValue(timeRange.to!));
      }
    } else if (options.relativeDays > 0) {
      final cutoffDate = DateTime.now().toUtc().subtract(Duration(days: options.relativeDays));

      query.where(_db.remoteAssetEntity.createdAt.isBiggerOrEqualValue(cutoffDate));
    }

    return query.map((row) {
      final timeline = row.read(dateExp)!.truncateDate(groupBy);
      final assetCount = row.read(assetCountExp)!;
      return TimeBucket(date: timeline, assetCount: assetCount);
    }).watch();
  }

  Future<List<BaseAsset>> _getMapBucketAssets(
    List<String> userId,
    TimelineMapOptions options, {
    required int offset,
    required int count,
  }) {
    final query =
        _db.remoteAssetEntity.select().join([
            innerJoin(
              _db.remoteExifEntity,
              _db.remoteExifEntity.assetId.equalsExp(_db.remoteAssetEntity.id),
              useColumns: false,
            ),
          ])
          ..where(
            _db.remoteAssetEntity.ownerId.isIn(userId) &
                _db.remoteExifEntity.inBounds(options.bounds) &
                _db.remoteAssetEntity.visibility.isIn([
                  AssetVisibility.timeline.index,
                  if (options.includeArchived) AssetVisibility.archive.index,
                ]) &
                _db.remoteAssetEntity.deletedAt.isNull(),
          )
          ..orderBy([OrderingTerm.desc(_db.remoteAssetEntity.createdAt)])
          ..limit(count, offset: offset);

    if (options.onlyFavorites) {
      query.where(_db.remoteAssetEntity.isFavorite.equals(true));
    }

    final timeRange = options.timeRange;

    final hasCustomRange = timeRange.from != null || timeRange.to != null;

    if (hasCustomRange) {
      if (timeRange.from != null) {
        query.where(_db.remoteAssetEntity.createdAt.isBiggerOrEqualValue(timeRange.from!));
      }

      if (timeRange.to != null) {
        query.where(_db.remoteAssetEntity.createdAt.isSmallerOrEqualValue(timeRange.to!));
      }
    } else if (options.relativeDays > 0) {
      final cutoffDate = DateTime.now().toUtc().subtract(Duration(days: options.relativeDays));

      query.where(_db.remoteAssetEntity.createdAt.isBiggerOrEqualValue(cutoffDate));
    }

    return query.map((row) => row.readTable(_db.remoteAssetEntity).toDto()).get();
  }

  /// Aspect ratio (width / height) of every map-timeline asset for the current options,
  /// in the same order as [_getMapBucketAssets].
  Future<List<double>> mapAspectRatios(List<String> userIds, TimelineMapOptions options) async {
    final query = _db.remoteAssetEntity.selectOnly()
      ..addColumns([_db.remoteAssetEntity.width, _db.remoteAssetEntity.height])
      ..join([
        innerJoin(
          _db.remoteExifEntity,
          _db.remoteExifEntity.assetId.equalsExp(_db.remoteAssetEntity.id),
          useColumns: false,
        ),
      ])
      ..where(
        _db.remoteAssetEntity.ownerId.isIn(userIds) &
            _db.remoteExifEntity.inBounds(options.bounds) &
            _db.remoteAssetEntity.visibility.isIn([
              AssetVisibility.timeline.index,
              if (options.includeArchived) AssetVisibility.archive.index,
            ]) &
            _db.remoteAssetEntity.deletedAt.isNull(),
      )
      ..orderBy([OrderingTerm.desc(_db.remoteAssetEntity.createdAt)]);

    if (options.onlyFavorites) {
      query.where(_db.remoteAssetEntity.isFavorite.equals(true));
    }

    final timeRange = options.timeRange;
    final hasCustomRange = timeRange.from != null || timeRange.to != null;

    if (hasCustomRange) {
      if (timeRange.from != null) {
        query.where(_db.remoteAssetEntity.createdAt.isBiggerOrEqualValue(timeRange.from!));
      }
      if (timeRange.to != null) {
        query.where(_db.remoteAssetEntity.createdAt.isSmallerOrEqualValue(timeRange.to!));
      }
    } else if (options.relativeDays > 0) {
      final cutoffDate = DateTime.now().toUtc().subtract(Duration(days: options.relativeDays));
      query.where(_db.remoteAssetEntity.createdAt.isBiggerOrEqualValue(cutoffDate));
    }

    final rows = await query.get();
    return rows
        .map(
          (row) => _aspectRatioFromDims(row.read(_db.remoteAssetEntity.width), row.read(_db.remoteAssetEntity.height)),
        )
        .toList(growable: false);
  }

  Future<List<double>> _remoteAspectRatios({
    required Expression<bool> Function($RemoteAssetEntityTable row) filter,
    SortAssetsBy sortBy = SortAssetsBy.taken,
  }) async {
    final query = _db.remoteAssetEntity.selectOnly()
      ..addColumns([_db.remoteAssetEntity.width, _db.remoteAssetEntity.height])
      ..where(filter(_db.remoteAssetEntity))
      ..orderBy([
        OrderingTerm.desc(
          sortBy == SortAssetsBy.uploaded ? _db.remoteAssetEntity.uploadedAt : _db.remoteAssetEntity.createdAt,
        ),
      ]);
    final rows = await query.get();
    return rows
        .map(
          (row) => _aspectRatioFromDims(row.read(_db.remoteAssetEntity.width), row.read(_db.remoteAssetEntity.height)),
        )
        .toList(growable: false);
  }

  @pragma('vm:prefer-inline')
  TimelineQuery _remoteQueryBuilder({
    required Expression<bool> Function($RemoteAssetEntityTable row) filter,
    required TimelineOrigin origin,
    GroupAssetsBy groupBy = GroupAssetsBy.day,
    bool joinLocal = false,
    SortAssetsBy sortBy = SortAssetsBy.taken,
  }) {
    return (
      bucketSource: () => _watchRemoteBucket(filter: filter, groupBy: groupBy, sortBy: sortBy),
      assetSource: (offset, count) =>
          _getRemoteAssets(filter: filter, offset: offset, count: count, joinLocal: joinLocal, sortBy: sortBy),
      origin: origin,
    );
  }

  Stream<List<Bucket>> _watchRemoteBucket({
    required Expression<bool> Function($RemoteAssetEntityTable row) filter,
    GroupAssetsBy groupBy = GroupAssetsBy.day,
    SortAssetsBy sortBy = SortAssetsBy.taken,
  }) {
    if (groupBy == GroupAssetsBy.none) {
      final query = _db.remoteAssetEntity.count(where: filter);
      return query.map(_generateBuckets).watchSingle();
    }

    final assetCountExp = _db.remoteAssetEntity.id.count();
    final dateExp = _db.remoteAssetEntity.effectiveCreatedAt(groupBy, sortBy: sortBy);

    final query = _db.remoteAssetEntity.selectOnly()
      ..addColumns([assetCountExp, dateExp])
      ..where(filter(_db.remoteAssetEntity))
      ..groupBy([dateExp])
      ..orderBy([OrderingTerm.desc(dateExp)]);

    return query.map((row) {
      final timeline = row.read(dateExp)!.truncateDate(groupBy);
      final assetCount = row.read(assetCountExp)!;
      return TimeBucket(date: timeline, assetCount: assetCount);
    }).watch();
  }

  @pragma('vm:prefer-inline')
  Future<List<BaseAsset>> _getRemoteAssets({
    required Expression<bool> Function($RemoteAssetEntityTable row) filter,
    required int offset,
    required int count,
    bool joinLocal = false,
    SortAssetsBy sortBy = SortAssetsBy.taken,
  }) {
    if (joinLocal) {
      final query =
          _db.remoteAssetEntity.select().join([
              leftOuterJoin(
                _db.localAssetEntity,
                _db.remoteAssetEntity.checksum.equalsExp(_db.localAssetEntity.checksum),
                useColumns: false,
              ),
            ])
            ..addColumns([_db.localAssetEntity.id])
            ..where(filter(_db.remoteAssetEntity))
            ..orderBy([
              OrderingTerm.desc(
                sortBy == SortAssetsBy.uploaded ? _db.remoteAssetEntity.uploadedAt : _db.remoteAssetEntity.createdAt,
              ),
            ])
            ..limit(count, offset: offset);

      return query
          .map((row) => row.readTable(_db.remoteAssetEntity).toDto(localId: row.read(_db.localAssetEntity.id)))
          .get();
    } else {
      final query = _db.remoteAssetEntity.select()
        ..where(filter)
        ..orderBy([(row) => OrderingTerm.desc(sortBy == SortAssetsBy.uploaded ? row.uploadedAt : row.createdAt)])
        ..limit(count, offset: offset);

      return query.map((row) => row.toDto()).get();
    }
  }
}

List<Bucket> _generateBuckets(int count) => count == 0 ? const [] : [Bucket(assetCount: count)];

double _aspectRatioFromDims(int? width, int? height) {
  final w = width ?? 1;
  final h = height ?? 1;
  return w > 0 && h > 0 ? w / h : 1.0;
}

List<OrderingTerm Function($RemoteAssetEntityTable)> _assetDateOrder(GroupAssetsBy groupBy, {bool ascending = false}) {
  OrderingTerm order(Expression<Object> exp) => ascending ? OrderingTerm.asc(exp) : OrderingTerm.desc(exp);
  return [
    if (groupBy != GroupAssetsBy.none) (row) => order(row.effectiveCreatedAt(groupBy)),
    (row) => order(row.createdAt),
  ];
}

extension on Expression<DateTime> {
  Expression<String> dateFmt(GroupAssetsBy groupBy, {bool toLocal = false}) {
    // DateTimes are stored in UTC, so we need to convert them to local time inside the query before formatting
    // to create the correct time bucket when toLocal is true
    // toLocal is false for remote assets where localDateTime is already in the correct timezone
    final localTimeExp = toLocal ? modify(const DateTimeModifier.localTime()) : this;
    return switch (groupBy) {
      GroupAssetsBy.day || GroupAssetsBy.auto => localTimeExp.date,
      GroupAssetsBy.month => localTimeExp.strftime("%Y-%m"),
      GroupAssetsBy.none => throw ArgumentError("GroupAssetsBy.none is not supported for date formatting"),
    };
  }
}

extension on $RemoteAssetEntityTable {
  Expression<String> effectiveCreatedAt(GroupAssetsBy groupBy, {SortAssetsBy sortBy = SortAssetsBy.taken}) {
    if (sortBy == SortAssetsBy.uploaded) {
      return uploadedAt.dateFmt(groupBy, toLocal: true);
    }

    return coalesce([localDateTime.dateFmt(groupBy), createdAt.dateFmt(groupBy, toLocal: true)]);
  }
}

extension on String {
  DateTime truncateDate(GroupAssetsBy groupBy) {
    final format = switch (groupBy) {
      GroupAssetsBy.day || GroupAssetsBy.auto => "y-M-d",
      GroupAssetsBy.month => "y-M",
      GroupAssetsBy.none => throw ArgumentError("GroupAssetsBy.none is not supported for date formatting"),
    };
    return DateFormat(format, 'en').parse(this);
  }
}
