import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/presentation/widgets/timeline/constants.dart';
import 'package:immich_mobile/presentation/widgets/timeline/fixed/segment_builder.dart';
import 'package:immich_mobile/presentation/widgets/timeline/segment.model.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline_style.dart';
import 'package:immich_mobile/providers/infrastructure/settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';

part 'timeline.state.freezed.dart';

@freezed
abstract class TimelineArgs with _$TimelineArgs {
  const factory TimelineArgs({
    required double maxWidth,
    required double maxHeight,
    @Default(kTimelineSpacing) double spacing,
    @Default(kTimelineColumnCount) int columnCount,
    @Default(false) bool showStorageIndicator,
    @Default(false) bool withStack,
    GroupAssetsBy? groupBy,
  }) = _TimelineArgs;
}

class TimelineState {
  final bool isScrolling;

  /// Indicates whether the timeline is scrolling beyond some configured "high" speed,
  /// such as when programmatically scrolling to the top or a really fast user fling
  final bool recommendDeferredLoading;

  const TimelineState({this.isScrolling = false, this.recommendDeferredLoading = false});

  bool get isInteracting => isScrolling || recommendDeferredLoading;

  @override
  bool operator ==(covariant TimelineState other) {
    return isScrolling == other.isScrolling && recommendDeferredLoading == other.recommendDeferredLoading;
  }

  @override
  int get hashCode => isScrolling.hashCode ^ recommendDeferredLoading.hashCode;

  TimelineState copyWith({bool? isScrolling, bool? recommendDeferredLoading}) {
    return TimelineState(
      isScrolling: isScrolling ?? this.isScrolling,
      recommendDeferredLoading: recommendDeferredLoading ?? this.recommendDeferredLoading,
    );
  }
}

class TimelineStateNotifier extends Notifier<TimelineState> {
  void setScrolling(bool isScrolling) {
    if (state.isScrolling != isScrolling) {
      state = state.copyWith(isScrolling: isScrolling);
    }
  }

  void setRecommendDeferredLoading(bool recommendDeferredLoading) {
    state = state.copyWith(recommendDeferredLoading: recommendDeferredLoading);
  }

  @override
  TimelineState build() => const TimelineState(isScrolling: false, recommendDeferredLoading: false);
}

// This provider watches the buckets from the timeline service & args and serves the segments.
// It should be used only after the timeline service and timeline args provider is overridden
final timelineSegmentProvider = StreamProvider.autoDispose<List<Segment>>((ref) async* {
  // maxHeight is left out on purpose, a height-only change must not restart the bucket stream
  final (maxWidth, columnCount, spacing, groupByArg) = ref.watch(
    timelineArgsProvider.select((args) => (args.maxWidth, args.columnCount, args.spacing, args.groupBy)),
  );
  final availableTileWidth = maxWidth - (spacing * (columnCount - 1));
  final tileExtent = math.max(0, availableTileWidth) / columnCount;

  final groupBy = groupByArg ?? ref.watch(appConfigProvider.select((config) => config.timeline.groupAssetsBy));
  final justifiedTiles = ref.watch(appConfigProvider.select((config) => config.timeline.justifiedTilesPerRow));

  final timelineService = ref.watch(timelineServiceProvider);

  List<double>? cachedRatios;
  yield* timelineService.watchBuckets().asyncMap((buckets) async {
    final totalAssets = buckets.fold<int>(0, (acc, bucket) => acc + bucket.assetCount);

    // Justified rows (phone, 1-2 photos per row): row heights and widths come from the asset aspect
    // ratios when the timeline can supply them; every other timeline keeps the fixed square grid.
    // Reload when the asset count changes so timelines that grow in place (search results) stay justified.
    List<double>? aspectRatios;
    if (columnCount <= 2) {
      if (cachedRatios == null || cachedRatios!.length != totalAssets) {
        cachedRatios = await timelineService.loadAspectRatios();
      }
      aspectRatios = cachedRatios;
    }
    if (aspectRatios != null && aspectRatios.length == totalAssets) {
      return JustifiedSegmentBuilder(
        buckets: buckets,
        ratios: aspectRatios,
        maxWidth: maxWidth,
        targetRowHeight: tileExtent * TimelineStyleConfig.targetRowHeightFactor,
        maxRowHeight: maxWidth * TimelineStyleConfig.maxTailRowHeightFactor,
        minRowHeight: maxWidth * TimelineStyleConfig.minRowHeightFactor,
        maxItemsPerRow: TimelineStyleConfig.maxTilesPerRow(maxWidth, portraitMax: justifiedTiles),
        tileHeight: tileExtent,
        spacing: spacing,
        groupBy: groupBy!,
      ).generate();
    }
    return FixedSegmentBuilder(
      buckets: buckets,
      tileHeight: tileExtent,
      columnCount: columnCount,
      spacing: spacing,
      groupBy: groupBy!,
    ).generate();
  });
}, dependencies: [timelineServiceProvider, timelineArgsProvider]);

final timelineStateProvider = NotifierProvider<TimelineStateNotifier, TimelineState>(TimelineStateNotifier.new);
