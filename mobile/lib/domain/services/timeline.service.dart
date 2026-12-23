import 'dart:async';
import 'dart:math' as math;

import 'package:collection/collection.dart';
import 'package:immich_mobile/constants/constants.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/events.model.dart';
import 'package:immich_mobile/domain/models/map.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/utils/event_stream.dart';
import 'package:immich_mobile/infrastructure/repositories/settings.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/timeline.repository.dart';
import 'package:immich_mobile/utils/async_mutex.dart';

typedef TimelineAssetSource = Future<List<BaseAsset>> Function(int index, int count);

typedef TimelineBucketSource = Stream<List<Bucket>> Function();

typedef TimelineQuery = ({TimelineAssetSource assetSource, TimelineBucketSource bucketSource, TimelineOrigin origin});

/// Loads one width/height ratio per asset for the whole timeline, in timeline order (optional).
typedef TimelineAspectSource = Future<List<double>> Function();

/// Loads the top city names of one day bucket for the sticky date pill (optional).
typedef TimelineDayCitiesSource = Future<List<String>> Function(DateTime day);

/// Loads the number of assets in each stack, keyed by stack id (optional).
typedef TimelineStackCountSource = Future<Map<String, int>> Function();

enum TimelineOrigin {
  main,
  localAlbum,
  remoteAlbum,
  remoteAssets,
  favorite,
  trash,
  archive,
  lockedFolder,
  video,
  place,
  person,
  map,
  search,
  deepLink,
  albumActivities,
  folder,
  recentlyAdded,
}

class TimelineFactory {
  final TimelineRepository _timelineRepository;
  final SettingsRepository _settingsRepository;

  const TimelineFactory({required this._timelineRepository, required this._settingsRepository});

  GroupAssetsBy get groupBy {
    final group = _settingsRepository.appConfig.timeline.groupAssetsBy;
    // We do not support auto grouping in the new timeline yet, fallback to day grouping
    return group == GroupAssetsBy.auto ? GroupAssetsBy.day : group;
  }

  TimelineService main(List<String> timelineUsers) => TimelineService(
    _timelineRepository.main(timelineUsers, groupBy),
    aspectSource: () => _timelineRepository.mainAspectRatios(timelineUsers),
    dayCitiesSource: (day) => _timelineRepository.mainDayCities(timelineUsers, day),
    stackCountSource: () => _timelineRepository.mainStackCounts(timelineUsers),
  );

  TimelineService localAlbum({required String albumId}) => TimelineService(
    _timelineRepository.localAlbum(albumId, groupBy),
    aspectSource: () => _timelineRepository.localAlbumAspectRatios(albumId),
  );

  TimelineService remoteAlbum({required String albumId}) => TimelineService(
    _timelineRepository.remoteAlbum(albumId, groupBy),
    aspectSource: () => _timelineRepository.remoteAlbumAspectRatios(albumId, groupBy),
    dayCitiesSource: (day) => _timelineRepository.remoteAlbumDayCities(albumId, day),
    stackCountSource: () => _timelineRepository.remoteAlbumStackCounts(albumId),
  );

  TimelineService remoteAssets(String userId) => TimelineService(
    _timelineRepository.remote(userId, groupBy),
    aspectSource: () => _timelineRepository.remoteAspectRatios(userId),
    dayCitiesSource: (day) => _timelineRepository.remoteDayCities(userId, day),
    stackCountSource: () => _timelineRepository.remoteStackCounts(userId),
  );

  TimelineService recentlyAdded(String userId) => TimelineService(
    _timelineRepository.recentlyAdded(userId, groupBy),
    aspectSource: () => _timelineRepository.recentlyAddedAspectRatios(userId),
    dayCitiesSource: (day) => _timelineRepository.recentlyAddedDayCities(userId, day),
    stackCountSource: () => _timelineRepository.recentlyAddedStackCounts(userId),
  );

  TimelineService favorite(String userId) => TimelineService(
    _timelineRepository.favorite(userId, groupBy),
    aspectSource: () => _timelineRepository.favoriteAspectRatios(userId),
    dayCitiesSource: (day) => _timelineRepository.favoriteDayCities(userId, day),
    stackCountSource: () => _timelineRepository.favoriteStackCounts(userId),
  );

  TimelineService trash(String userId) => TimelineService(
    _timelineRepository.trash(userId, groupBy),
    aspectSource: () => _timelineRepository.trashAspectRatios(userId),
    dayCitiesSource: (day) => _timelineRepository.trashDayCities(userId, day),
    stackCountSource: () => _timelineRepository.trashStackCounts(userId),
  );

  TimelineService archive(String userId) => TimelineService(
    _timelineRepository.archived(userId, groupBy),
    aspectSource: () => _timelineRepository.archivedAspectRatios(userId),
    dayCitiesSource: (day) => _timelineRepository.archivedDayCities(userId, day),
    stackCountSource: () => _timelineRepository.archivedStackCounts(userId),
  );

  TimelineService lockedFolder(String userId) => TimelineService(
    _timelineRepository.locked(userId, groupBy),
    aspectSource: () => _timelineRepository.lockedAspectRatios(userId),
    dayCitiesSource: (day) => _timelineRepository.lockedDayCities(userId, day),
    stackCountSource: () => _timelineRepository.lockedStackCounts(userId),
  );

  TimelineService video(String userId) => TimelineService(
    _timelineRepository.video(userId, groupBy),
    aspectSource: () => _timelineRepository.videoAspectRatios(userId),
    dayCitiesSource: (day) => _timelineRepository.videoDayCities(userId, day),
    stackCountSource: () => _timelineRepository.videoStackCounts(userId),
  );

  TimelineService place(String place) => TimelineService(
    _timelineRepository.place(place, groupBy),
    aspectSource: () => _timelineRepository.placeAspectRatios(place, groupBy),
    dayCitiesSource: (day) async => [place],
  );

  TimelineService person(String userId, String personId) => TimelineService(
    _timelineRepository.person(userId, personId, groupBy),
    aspectSource: () => _timelineRepository.personAspectRatios(userId, personId, groupBy),
    dayCitiesSource: (day) => _timelineRepository.personDayCities(userId, personId, day),
    stackCountSource: () => _timelineRepository.personStackCounts(userId, personId),
  );

  TimelineService fromAssets(List<BaseAsset> assets, TimelineOrigin type) => TimelineService(
    _timelineRepository.fromAssets(assets, type),
    aspectSource: () async => assets.map(_assetAspectRatio).toList(growable: false),
  );

  TimelineService fromAssetStream(List<BaseAsset> Function() getAssets, Stream<int> assetCount, TimelineOrigin type) =>
      TimelineService(
        _timelineRepository.fromAssetStream(getAssets, assetCount, type),
        aspectSource: () async => getAssets().map(_assetAspectRatio).toList(growable: false),
      );

  TimelineService fromAssetsWithBuckets(List<BaseAsset> assets, TimelineOrigin type) {
    // Same sort as TimelineRepository.fromAssetsWithBuckets so the ratio list stays index-aligned.
    final sorted = List<BaseAsset>.from(assets)..sort((a, b) => b.createdAt.compareTo(a.createdAt));
    return TimelineService(
      _timelineRepository.fromAssetsWithBuckets(assets, type),
      aspectSource: () async => sorted.map(_assetAspectRatio).toList(growable: false),
    );
  }

  /// Creates a TimelineService for serving geographical map queries, such assets within bounded locations
  TimelineService geographicMap(
    List<String> userIds,
    TimelineMapOptions Function() currentOptions,
    Stream<TimelineMapOptions> optionsStream,
  ) => TimelineService(
    _timelineRepository.geographicMap(userIds, currentOptions, optionsStream, groupBy),
    aspectSource: () => _timelineRepository.mapAspectRatios(userIds, currentOptions()),
  );
}

double _assetAspectRatio(BaseAsset asset) {
  final width = asset.width;
  final height = asset.height;
  if (width == null || height == null || width <= 0 || height <= 0) {
    return 1.0;
  }
  return width / height;
}

class TimelineService {
  final TimelineAssetSource _assetSource;
  final TimelineBucketSource _bucketSource;
  final TimelineAspectSource? _aspectSource;
  final TimelineDayCitiesSource? _dayCitiesSource;
  final TimelineStackCountSource? _stackCountSource;
  final TimelineOrigin origin;
  final AsyncMutex _mutex = AsyncMutex();
  int _bufferOffset = 0;
  List<BaseAsset> _buffer = [];
  StreamSubscription? _bucketSubscription;

  int _totalAssets = 0;
  int get totalAssets => _totalAssets;

  TimelineService(
    TimelineQuery query, {
    TimelineAspectSource? aspectSource,
    TimelineDayCitiesSource? dayCitiesSource,
    TimelineStackCountSource? stackCountSource,
  }) : this._(
         assetSource: query.assetSource,
         bucketSource: query.bucketSource,
         origin: query.origin,
         aspectSource: aspectSource,
         dayCitiesSource: dayCitiesSource,
         stackCountSource: stackCountSource,
       );

  TimelineService._({
    required this._assetSource,
    required this._bucketSource,
    required this.origin,
    TimelineAspectSource? aspectSource,
    TimelineDayCitiesSource? dayCitiesSource,
    TimelineStackCountSource? stackCountSource,
  }) : _aspectSource = aspectSource,
       _dayCitiesSource = dayCitiesSource,
       _stackCountSource = stackCountSource {
    _bucketSubscription = _bucketSource().listen((buckets) {
      unawaited(
        _mutex.run(() async {
          final totalAssets = buckets.fold<int>(0, (acc, bucket) => acc + bucket.assetCount);

          if (totalAssets == 0) {
            _bufferOffset = 0;
            _buffer = [];
          } else {
            final int offset;
            final int count;
            // When the buffer is empty or the old bufferOffset is greater than the new total assets,
            // we need to reset the buffer and load the first batch of assets.
            if (_bufferOffset >= totalAssets || _buffer.isEmpty) {
              offset = 0;
              count = kTimelineAssetLoadBatchSize;
            } else {
              offset = _bufferOffset;
              count = math.min(_buffer.length, totalAssets - _bufferOffset);
            }
            _buffer = await _assetSource(offset, count);
            _bufferOffset = offset;
          }

          // change the state's total assets count only after the buffer is reloaded
          _totalAssets = totalAssets;
          EventStream.shared.emit(const TimelineReloadEvent());
        }),
      );
    });
  }

  Stream<List<Bucket>> Function() get watchBuckets => _bucketSource;

  /// One width/height ratio per asset in timeline order, or null when this timeline has no ratio source.
  Future<List<double>?> loadAspectRatios() async => _aspectSource?.call();

  /// Top city names for one day bucket, or an empty list when this timeline has no city source.
  Future<List<String>> loadDayCities(DateTime day) async => await _dayCitiesSource?.call(day) ?? const <String>[];

  /// Number of assets in each stack, keyed by stack id, or an empty map when unavailable.
  Future<Map<String, int>> loadStackCounts() async => await _stackCountSource?.call() ?? const <String, int>{};

  Future<List<BaseAsset>> loadAssets(int index, int count) => _mutex.run(() => _loadAssets(index, count));

  Future<List<BaseAsset>> _loadAssets(int index, int count) async {
    if (hasRange(index, count)) {
      return getAssets(index, count);
    }

    // if the requested offset is greater than the cached offset, the user scrolls forward "down"
    final bool forward = _bufferOffset < index;

    // make sure to load a meaningful amount of data (and not only the requested slice)
    // otherwise, each call to [loadAssets] would result in DB call trashing performance
    // fills small requests to [kTimelineAssetLoadBatchSize], adds some legroom into the opposite scroll direction for large requests
    final len = math.max(kTimelineAssetLoadBatchSize, count + kTimelineAssetLoadOppositeSize);
    // when scrolling forward, start shortly before the requested offset
    // when scrolling backward, end shortly after the requested offset to guard against the user scrolling
    // in the other direction a tiny bit resulting in another required load from the DB
    final start = math.max(
      0,
      forward
          ? index - kTimelineAssetLoadOppositeSize
          : (len > kTimelineAssetLoadBatchSize ? index : index + count - len),
    );

    _buffer = await _assetSource(start, len);
    _bufferOffset = start;

    return getAssets(index, count);
  }

  bool hasRange(int index, int count) =>
      index >= 0 &&
      index < _totalAssets &&
      index >= _bufferOffset &&
      index + count <= _bufferOffset + _buffer.length &&
      index + count <= _totalAssets;

  List<BaseAsset> getAssets(int index, int count) {
    if (!hasRange(index, count)) {
      throw RangeError('TimelineService::getAssets Index out of range');
    }
    final int start = index - _bufferOffset;
    return _buffer.slice(start, start + count);
  }

  // Preload assets around the given index for asset viewer
  Future<void> preloadAssets(int index) => _mutex.run(() => _loadAssets(index, math.min(5, _totalAssets - index)));

  BaseAsset getRandomAsset() => _buffer.elementAt(math.Random().nextInt(_buffer.length));

  /// Gets an asset at the given index, automatically loading the buffer if needed.
  /// This is an async version that can handle out-of-range indices by loading the appropriate buffer.
  Future<BaseAsset?> getAssetAsync(int index) async {
    if (index < 0 || index >= _totalAssets) {
      return null;
    }

    if (hasRange(index, 1)) {
      return _buffer.elementAt(index - _bufferOffset);
    }

    // Load the buffer containing the requested index
    try {
      final assets = await loadAssets(index, 1);
      return assets.isNotEmpty ? assets.first : null;
    } catch (e) {
      return null;
    }
  }

  /// Safely gets an asset at the given index without throwing a RangeError.
  /// Returns null if the index is out of bounds or not currently in the buffer.
  /// For automatic buffer loading, use getAssetAsync instead.
  BaseAsset? getAssetSafe(int index) {
    if (index < 0 || index >= _totalAssets || !hasRange(index, 1)) {
      return null;
    }
    return _buffer.elementAt(index - _bufferOffset);
  }

  /// Finds the index of an asset by its heroTag within the current buffer.
  /// Returns null if the asset is not found in the buffer.
  int? getIndex(String heroTag) {
    final index = _buffer.indexWhere((a) => a.heroTag == heroTag);
    return index >= 0 ? _bufferOffset + index : null;
  }

  Set<BaseAsset> refreshAssets(Set<BaseAsset> assets) {
    final byId = {
      for (final asset in assets) ?asset.remoteId: asset,
      for (final asset in assets) ?asset.localId: asset,
    };
    final reloaded = {for (final asset in _buffer) ?(byId[asset.remoteId] ?? byId[asset.localId]): asset};
    return {for (final asset in assets) reloaded[asset] ?? asset};
  }

  Future<void> dispose() async {
    await _bucketSubscription?.cancel();
    _bucketSubscription = null;
    _buffer = [];
    _bufferOffset = 0;
  }
}
