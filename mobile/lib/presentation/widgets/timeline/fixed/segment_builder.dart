import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/presentation/widgets/timeline/fixed/segment.model.dart';
import 'package:immich_mobile/presentation/widgets/timeline/segment.model.dart';
import 'package:immich_mobile/presentation/widgets/timeline/segment_builder.dart';

class FixedSegmentBuilder extends SegmentBuilder {
  final double tileHeight;
  final int columnCount;

  const FixedSegmentBuilder({
    required super.buckets,
    required this.tileHeight,
    required this.columnCount,
    super.spacing,
    super.groupBy,
  });

  List<Segment> generate() {
    final segments = <Segment>[];
    int firstIndex = 0;
    double startOffset = 0;
    int assetIndex = 0;
    DateTime? previousDate;

    for (int i = 0; i < buckets.length; i++) {
      final bucket = buckets[i];

      final assetCount = bucket.assetCount;
      final numberOfRows = (assetCount / columnCount).ceil();
      final segmentCount = numberOfRows + 1;

      final segmentFirstIndex = firstIndex;
      firstIndex += segmentCount;
      final segmentLastIndex = firstIndex - 1;

      final timelineHeader = switch (groupBy) {
        GroupAssetsBy.month => HeaderType.month,
        GroupAssetsBy.day || GroupAssetsBy.auto =>
          bucket is TimeBucket && bucket.date.month != previousDate?.month ? HeaderType.monthAndDay : HeaderType.day,
        GroupAssetsBy.none => HeaderType.none,
      };
      final headerExtent = SegmentBuilder.headerExtent(timelineHeader);

      final segmentStartOffset = startOffset;
      startOffset += headerExtent + (tileHeight * numberOfRows) + spacing * (numberOfRows - 1);
      final segmentEndOffset = startOffset;

      segments.add(
        FixedSegment(
          firstIndex: segmentFirstIndex,
          lastIndex: segmentLastIndex,
          startOffset: segmentStartOffset,
          endOffset: segmentEndOffset,
          firstAssetIndex: assetIndex,
          bucket: bucket,
          tileHeight: tileHeight,
          columnCount: columnCount,
          headerExtent: headerExtent,
          spacing: spacing,
          header: timelineHeader,
        ),
      );

      assetIndex += assetCount;
      if (bucket is TimeBucket) {
        previousDate = bucket.date;
      }
    }
    return segments;
  }
}

/// Builds [JustifiedSegment]s: each row is filled edge to edge by scaling its height to the aspect
/// ratios of the photos it contains. [ratios] holds one width/height ratio per asset, aligned with
/// the global timeline asset index (as returned by the timeline repository).
class JustifiedSegmentBuilder extends SegmentBuilder {
  final List<double> ratios;
  final double maxWidth;
  final double targetRowHeight;
  final double maxRowHeight;
  final double minRowHeight;
  final int maxItemsPerRow;
  final double tileHeight;

  const JustifiedSegmentBuilder({
    required super.buckets,
    required this.ratios,
    required this.maxWidth,
    required this.targetRowHeight,
    required this.maxRowHeight,
    required this.minRowHeight,
    required this.maxItemsPerRow,
    required this.tileHeight,
    super.spacing,
    super.groupBy,
  });

  List<Segment> generate() {
    final segments = <Segment>[];
    int firstIndex = 0;
    double startOffset = 0;
    int assetIndex = 0;
    DateTime? previousDate;

    for (int i = 0; i < buckets.length; i++) {
      final bucket = buckets[i];
      final assetCount = bucket.assetCount;

      final rowHeights = <double>[];
      final rowStarts = <int>[];
      final rowCounts = <int>[];
      var rowStart = 0;
      var sumAspect = 0.0;
      for (var j = 0; j < assetCount; j++) {
        final raw = assetIndex + j < ratios.length ? ratios[assetIndex + j] : 1.0;
        final aspect = raw > 0 && raw.isFinite ? raw : 1.0;
        sumAspect += aspect;
        final count = j - rowStart + 1;
        final widthAtTarget = sumAspect * targetRowHeight + spacing * (count - 1);
        final isLast = j == assetCount - 1;
        if (widthAtTarget >= maxWidth || isLast || count >= maxItemsPerRow) {
          // Justify every row to the full width; a lone/short tail row is only capped so a single
          // portrait photo cannot grow to fill more than about a screen.
          var height = (maxWidth - spacing * (count - 1)) / sumAspect;
          if (isLast && height > maxRowHeight) {
            height = maxRowHeight;
          }
          if (height < minRowHeight) {
            height = minRowHeight;
          }
          rowHeights.add(height);
          rowStarts.add(rowStart);
          rowCounts.add(count);
          rowStart = j + 1;
          sumAspect = 0;
        }
      }

      final numberOfRows = rowHeights.length;
      final segmentCount = numberOfRows + 1;

      final segmentFirstIndex = firstIndex;
      firstIndex += segmentCount;
      final segmentLastIndex = firstIndex - 1;

      final timelineHeader = switch (groupBy) {
        GroupAssetsBy.month => HeaderType.month,
        GroupAssetsBy.day || GroupAssetsBy.auto =>
          bucket is TimeBucket && bucket.date.month != previousDate?.month ? HeaderType.monthAndDay : HeaderType.day,
        GroupAssetsBy.none => HeaderType.none,
      };
      final headerExtent = SegmentBuilder.headerExtent(timelineHeader);

      final gridExtent = numberOfRows == 0
          ? 0.0
          : rowHeights.fold<double>(0, (sum, height) => sum + height) + spacing * (numberOfRows - 1);

      final segmentStartOffset = startOffset;
      startOffset += headerExtent + gridExtent;
      final segmentEndOffset = startOffset;

      segments.add(
        JustifiedSegment(
          firstIndex: segmentFirstIndex,
          lastIndex: segmentLastIndex,
          startOffset: segmentStartOffset,
          endOffset: segmentEndOffset,
          firstAssetIndex: assetIndex,
          bucket: bucket,
          headerExtent: headerExtent,
          spacing: spacing,
          header: timelineHeader,
          rowHeights: rowHeights,
          rowStarts: rowStarts,
          rowCounts: rowCounts,
        ),
      );

      assetIndex += assetCount;
      if (bucket is TimeBucket) {
        previousDate = bucket.date;
      }
    }
    return segments;
  }
}
