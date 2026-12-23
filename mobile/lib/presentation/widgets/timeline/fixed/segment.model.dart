import 'dart:async';
import 'dart:math' as math;

import 'package:auto_route/auto_route.dart';
import 'package:collection/collection.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/asset_viewer.page.dart';
import 'package:immich_mobile/presentation/widgets/images/thumbnail_tile.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/fixed/row.dart';
import 'package:immich_mobile/presentation/widgets/timeline/header.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/segment.model.dart';
import 'package:immich_mobile/presentation/widgets/timeline/segment_builder.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.state.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline_drag_region.dart';
import 'package:immich_mobile/widgets/asset_grid/thumbnail_placeholder.dart';
import 'package:immich_mobile/providers/asset_viewer/is_motion_video_playing.provider.dart';
import 'package:immich_mobile/providers/haptic_feedback.provider.dart';
import 'package:immich_mobile/providers/infrastructure/current_album.provider.dart';
import 'package:immich_mobile/providers/infrastructure/readonly_mode.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:immich_mobile/providers/timeline/multiselect.provider.dart';
import 'package:immich_mobile/routing/router.dart';

class FixedSegment extends Segment {
  final double tileHeight;
  final int columnCount;
  final double mainAxisExtend;

  const FixedSegment({
    required super.firstIndex,
    required super.lastIndex,
    required super.startOffset,
    required super.endOffset,
    required super.firstAssetIndex,
    required super.bucket,
    required this.tileHeight,
    required this.columnCount,
    required super.headerExtent,
    required super.spacing,
    required super.header,
  }) : assert(tileHeight != 0),
       mainAxisExtend = tileHeight + spacing;

  @override
  double indexToLayoutOffset(int index) {
    final relativeIndex = index - gridIndex;
    return relativeIndex < 0 ? startOffset : gridOffset + (mainAxisExtend * relativeIndex);
  }

  @override
  int getMinChildIndexForScrollOffset(double scrollOffset) {
    final adjustedOffset = scrollOffset - gridOffset;
    if (!adjustedOffset.isFinite || adjustedOffset < 0) {
      return firstIndex;
    }
    return gridIndex + (adjustedOffset / mainAxisExtend).floor();
  }

  @override
  int getMaxChildIndexForScrollOffset(double scrollOffset) {
    final adjustedOffset = scrollOffset - gridOffset;
    if (!adjustedOffset.isFinite || adjustedOffset < 0) {
      return firstIndex;
    }
    return gridIndex + (adjustedOffset / mainAxisExtend).ceil() - 1;
  }

  @override
  Widget builder(BuildContext context, int index) {
    final rowIndexInSegment = index - (firstIndex + 1);
    final assetIndex = rowIndexInSegment * columnCount;
    final assetCount = bucket.assetCount;
    final numberOfAssets = math.min(columnCount, assetCount - assetIndex);

    if (index == firstIndex) {
      return TimelineHeader(bucket: bucket, header: header, height: headerExtent, assetOffset: firstAssetIndex);
    }

    return _FixedSegmentRow(
      assetIndex: firstAssetIndex + assetIndex,
      assetCount: numberOfAssets,
      tileHeight: tileHeight,
      spacing: spacing,
      columnCount: columnCount,
    );
  }

  @override
  int rowIndexForAssetIndex(int assetIndexInSegment) => assetIndexInSegment ~/ columnCount;

  @override
  int assetIndexForRow(int rowIndexInSegment) => rowIndexInSegment * columnCount;
}

class _FixedSegmentRow extends ConsumerWidget {
  final int assetIndex;
  final int assetCount;
  final double tileHeight;
  final double spacing;
  final int columnCount;

  const _FixedSegmentRow({
    required this.assetIndex,
    required this.assetCount,
    required this.tileHeight,
    required this.spacing,
    required this.columnCount,
  });

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final timelineService = ref.watch(timelineServiceProvider);
    final isDynamicLayout = columnCount <= (context.isMobile ? 2 : 3);

    if (timelineService.hasRange(assetIndex, assetCount)) {
      return _buildAssetRow(
        context,
        timelineService.getAssets(assetIndex, assetCount),
        timelineService,
        isDynamicLayout,
      );
    }

    // Purposefully created outside of the FutureBuilder so it's created only once
    late final assets = timelineService.loadAssets(assetIndex, assetCount);
    return _DeferredRowLoader(
      key: ValueKey(assetIndex),
      placeholder: _buildPlaceholder,
      builder: (context) => FutureBuilder<List<BaseAsset>>(
        future: assets,
        builder: (context, snapshot) {
          if (snapshot.connectionState != ConnectionState.done) {
            return _buildPlaceholder(context);
          }
          return _buildAssetRow(context, snapshot.requireData, timelineService, isDynamicLayout);
        },
      ),
    );
  }

  Widget _buildPlaceholder(BuildContext context) {
    return SegmentBuilder.buildPlaceholder(context, assetCount, size: Size.square(tileHeight), spacing: spacing);
  }

  Widget _buildAssetRow(
    BuildContext context,
    List<BaseAsset> assets,
    TimelineService timelineService,
    bool isDynamicLayout,
  ) {
    final widths = List.filled(assets.length, tileHeight);

    if (isDynamicLayout) {
      final aspectRatios = assets.map((e) => (e.width ?? 1) / (e.height ?? 1)).toList();
      final meanAspectRatio = aspectRatios.sum / assets.length;

      // 1: mean width
      // 0.5: width < mean - threshold
      // 1.5: width > mean + threshold
      final arConfiguration = aspectRatios.map((e) {
        if (e - meanAspectRatio > 0.3) {
          return 1.5;
        }
        if (e - meanAspectRatio < -0.3) {
          return 0.5;
        }
        return 1.0;
      });

      // Normalize to get width distribution
      final sum = arConfiguration.sum;

      int index = 0;
      for (final ratio in arConfiguration) {
        // Distribute the available width proportionally based on aspect ratio configuration
        widths[index++] = ((ratio * assets.length) / sum) * tileHeight;
      }
    }

    final children = [
      for (int i = 0; i < assets.length; i++)
        TimelineAssetIndexWrapper(
          assetIndex: assetIndex + i,
          segmentIndex: 0, // For simplicity, using 0 for now
          child: _AssetTileWidget(
            key: ValueKey(Object.hash(assets[i].heroTag, assetIndex + i, timelineService.hashCode)),
            asset: assets[i],
            assetIndex: assetIndex + i,
            size: Size(widths[i], tileHeight),
          ),
        ),
    ];

    return TimelineDragRegion(
      child: TimelineRow(
        height: tileHeight,
        widths: widths,
        spacing: spacing,
        textDirection: Directionality.of(context),
        children: children,
      ),
    );
  }
}

/// Lock to displaying placeholders while the timeline is quickly scrolling
/// Automatically stops watching the deferred loading flag once the row has started loading, preventing ever rebuilding the view and losing state
class _DeferredRowLoader extends ConsumerStatefulWidget {
  final WidgetBuilder placeholder;
  final WidgetBuilder builder;

  const _DeferredRowLoader({super.key, required this.placeholder, required this.builder});

  @override
  ConsumerState<_DeferredRowLoader> createState() => _DeferredRowLoaderState();
}

class _DeferredRowLoaderState extends ConsumerState<_DeferredRowLoader> {
  bool _isLoading = false;

  @override
  Widget build(BuildContext context) {
    if (!_isLoading && ref.watch(timelineStateProvider.select((state) => state.recommendDeferredLoading))) {
      return widget.placeholder(context);
    }

    _isLoading = true;
    return widget.builder(context);
  }
}

class _AssetTileWidget extends ConsumerWidget {
  final BaseAsset asset;
  final int assetIndex;
  final Size size;
  final BoxFit fit;

  const _AssetTileWidget({
    super.key,
    required this.asset,
    required this.assetIndex,
    required this.size,
    this.fit = BoxFit.cover,
  });

  Future _handleOnTap(
    BuildContext ctx,
    WidgetRef ref,
    int assetIndex,
    BaseAsset asset,
    int? heroOffset,
    Size remoteSize,
  ) async {
    final multiSelectState = ref.read(multiSelectProvider);

    if (multiSelectState.forceEnable || multiSelectState.isEnabled) {
      ref.read(multiSelectProvider.notifier).toggleAssetSelection(asset);
    } else {
      await ref.read(timelineServiceProvider).loadAssets(assetIndex, 1);
      if (!ctx.mounted) {
        return;
      }

      ref.read(isPlayingMotionVideoProvider.notifier).playing = false;
      AssetViewer.setAsset(ref, asset, thumbnailSize: remoteSize);
      unawaited(
        ctx.pushRoute(
          AssetViewerRoute(
            initialIndex: assetIndex,
            timelineService: ref.read(timelineServiceProvider),
            heroOffset: heroOffset,
            currentAlbum: ref.read(currentRemoteAlbumProvider),
          ),
        ),
      );
    }
  }

  void _handleOnLongPress(WidgetRef ref, BaseAsset asset) {
    final multiSelectState = ref.read(multiSelectProvider);
    if (multiSelectState.isEnabled || multiSelectState.forceEnable) {
      return;
    }

    ref.read(hapticFeedbackProvider.notifier).heavyImpact();
    ref.read(multiSelectProvider.notifier).toggleAssetSelection(asset);
  }

  bool _getLockSelectionStatus(WidgetRef ref) {
    final lockSelectionAssets = ref.read(multiSelectProvider.select((state) => state.lockedSelectionAssets));

    if (lockSelectionAssets.isEmpty) {
      return false;
    }

    // Iterate with `==` instead of `Set.contains` because `RemoteAsset.hashCode`
    // includes `localId` while `==` does not — so the same server asset can
    // hash to a different bucket when its `localId` differs (e.g., album-fetched
    // copy has localId=null, merged-timeline copy has it populated).
    return lockSelectionAssets.any((a) => a == asset);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final remoteSize = size * MediaQuery.devicePixelRatioOf(context);

    final heroOffset = TabsRouterScope.of(context)?.controller.activeIndex ?? 0;

    final lockSelection = _getLockSelectionStatus(ref);
    final showStorageIndicator = ref.watch(timelineArgsProvider.select((args) => args.showStorageIndicator));
    final isReadonlyModeEnabled = ref.watch(readonlyModeProvider);
    final showStackIndicator = ref.watch(timelineServiceProvider).origin != TimelineOrigin.trash;

    return RepaintBoundary(
      child: GestureDetector(
        onTap: () => lockSelection ? null : _handleOnTap(context, ref, assetIndex, asset, heroOffset, remoteSize),
        onLongPress: () => lockSelection || isReadonlyModeEnabled ? null : _handleOnLongPress(ref, asset),
        child: ThumbnailTile(
          asset,
          remoteSize: remoteSize,
          lockSelection: lockSelection,
          showStorageIndicator: showStorageIndicator,
          showStackIndicator: showStackIndicator,
          heroOffset: heroOffset,
          fit: fit,
        ),
      ),
    );
  }
}

/// Justified timeline segment: the extra arguments are the row plan computed from the asset aspect
/// ratios (see [JustifiedSegmentBuilder]). Every row spans the full width of the timeline, while
/// tile widths follow each photo's ratio and row heights vary from row to row.
class JustifiedSegment extends Segment {
  final List<double> rowHeights;
  final List<int> rowStarts;
  final List<int> rowCounts;

  JustifiedSegment({
    required super.firstIndex,
    required super.lastIndex,
    required super.startOffset,
    required super.endOffset,
    required super.firstAssetIndex,
    required super.bucket,
    required super.headerExtent,
    required super.spacing,
    required super.header,
    required this.rowHeights,
    required this.rowStarts,
    required this.rowCounts,
  });

  late final List<double> _prefix = _buildPrefix(rowHeights, spacing);

  static List<double> _buildPrefix(List<double> heights, double spacing) {
    final prefix = <double>[];
    var acc = 0.0;
    for (final height in heights) {
      prefix.add(acc);
      acc += height + spacing;
    }
    return prefix;
  }

  int get rowCount => rowHeights.length;

  @override
  double indexToLayoutOffset(int index) {
    if (index <= firstIndex) {
      return startOffset;
    }
    final rowIndex = index - gridIndex;
    if (rowIndex >= rowCount) {
      return endOffset + spacing;
    }
    return gridOffset + _prefix[rowIndex];
  }

  @override
  int getMinChildIndexForScrollOffset(double scrollOffset) {
    if (scrollOffset <= gridOffset || rowCount == 0) {
      return firstIndex;
    }
    final relative = scrollOffset - gridOffset;
    var lo = 0;
    var hi = rowCount - 1;
    var ans = 0;
    while (lo <= hi) {
      final mid = (lo + hi) >> 1;
      if (_prefix[mid] <= relative) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return gridIndex + ans;
  }

  @override
  int getMaxChildIndexForScrollOffset(double scrollOffset) => getMinChildIndexForScrollOffset(scrollOffset);

  @override
  int rowIndexForAssetIndex(int assetIndexInSegment) {
    if (rowStarts.isEmpty) {
      return 0;
    }
    var lo = 0;
    var hi = rowStarts.length - 1;
    var ans = 0;
    while (lo <= hi) {
      final mid = (lo + hi) >> 1;
      if (rowStarts[mid] <= assetIndexInSegment) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans;
  }

  @override
  int assetIndexForRow(int rowIndexInSegment) {
    if (rowStarts.isEmpty || rowIndexInSegment < 0) {
      return 0;
    }
    if (rowIndexInSegment >= rowStarts.length) {
      return rowStarts.last;
    }
    return rowStarts[rowIndexInSegment];
  }

  @override
  Widget builder(BuildContext context, int index) {
    if (index == firstIndex) {
      return TimelineHeader(bucket: bucket, header: header, height: headerExtent, assetOffset: firstAssetIndex);
    }
    final rowIndex = index - gridIndex;
    if (rowIndex < 0 || rowIndex >= rowCount) {
      return const SizedBox.shrink();
    }
    return _JustifiedSegmentRow(
      assetIndex: firstAssetIndex + rowStarts[rowIndex],
      assetCount: rowCounts[rowIndex],
      height: rowHeights[rowIndex],
      spacing: spacing,
    );
  }
}

class _JustifiedSegmentRow extends ConsumerWidget {
  final int assetIndex;
  final int assetCount;
  final double height;
  final double spacing;

  const _JustifiedSegmentRow({
    required this.assetIndex,
    required this.assetCount,
    required this.height,
    required this.spacing,
  });

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final timelineService = ref.watch(timelineServiceProvider);

    if (timelineService.hasRange(assetIndex, assetCount)) {
      return _buildAssetRow(context, ref, timelineService.getAssets(assetIndex, assetCount), timelineService);
    }

    // Purposefully created outside of the FutureBuilder so it's created only once
    late final assets = timelineService.loadAssets(assetIndex, assetCount);
    return _DeferredRowLoader(
      key: ValueKey(assetIndex),
      placeholder: (context) => _buildPlaceholder(context, ref),
      builder: (context) => FutureBuilder<List<BaseAsset>>(
        future: assets,
        builder: (context, snapshot) {
          if (snapshot.connectionState != ConnectionState.done) {
            return _buildPlaceholder(context, ref);
          }
          return _buildAssetRow(context, ref, snapshot.requireData, timelineService);
        },
      ),
    );
  }

  Widget _buildPlaceholder(BuildContext context, WidgetRef ref) {
    final maxWidth = ref.read(timelineArgsProvider).maxWidth;
    final width = math.max(0.0, (maxWidth - spacing * (assetCount - 1)) / assetCount);
    return RepaintBoundary(
      child: TimelineRow(
        height: height,
        widths: List.filled(assetCount, width),
        spacing: spacing,
        textDirection: Directionality.of(context),
        children: List.generate(assetCount, (_) => ThumbnailPlaceholder(width: width, height: height)),
      ),
    );
  }

  Widget _buildAssetRow(BuildContext context, WidgetRef ref, List<BaseAsset> assets, TimelineService timelineService) {
    final maxWidth = ref.read(timelineArgsProvider).maxWidth;
    final aspects = assets.map(_aspectRatioOf).toList();
    final available = math.max(0.0, maxWidth - spacing * (assets.length - 1));
    // Every tile keeps the photo's own aspect ratio (width = ratio * row height). Complete rows were
    // solved to fill the width exactly; an unfinished row simply stops short — no letterboxing.
    final widths = [for (final aspect in aspects) aspect * height];
    final total = widths.fold<double>(0, (sum, width) => sum + width);
    if (total > available && total > 0) {
      final scale = available / total;
      for (var i = 0; i < widths.length; i++) {
        widths[i] *= scale;
      }
    }

    final children = [
      for (int i = 0; i < assets.length; i++)
        TimelineAssetIndexWrapper(
          assetIndex: assetIndex + i,
          segmentIndex: 0,
          child: _AssetTileWidget(
            key: ValueKey(Object.hash(assets[i].heroTag, assetIndex + i, timelineService.hashCode)),
            asset: assets[i],
            assetIndex: assetIndex + i,
            size: Size(widths[i], height),
            fit: BoxFit.contain,
          ),
        ),
    ];

    return TimelineDragRegion(
      child: TimelineRow(
        height: height,
        widths: widths,
        spacing: spacing,
        textDirection: Directionality.of(context),
        children: children,
      ),
    );
  }
}

double _aspectRatioOf(BaseAsset asset) {
  final width = asset.width;
  final height = asset.height;
  if (width == null || height == null || width <= 0 || height <= 0) {
    return 1.0;
  }
  return width / height;
}
