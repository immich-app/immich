import 'dart:async';
import 'dart:math' as math;

import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/config/app_config.dart';
import 'package:immich_mobile/domain/models/config/timeline_config.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/presentation/widgets/timeline/segment.model.dart';
import 'package:immich_mobile/presentation/widgets/timeline/sliver_segmented_list.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.state.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.widget.dart';
import 'package:immich_mobile/providers/infrastructure/settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';

import '../../../fixtures/asset.stub.dart';

void main() {
  testWidgets('rows and headers follow the days when they split differently at the same count and height', (
    tester,
  ) async {
    final assets = List<BaseAsset>.generate(13, (i) => LocalAssetStub.image1.copyWith(id: 'a$i'));
    final buckets = StreamController<List<Bucket>>.broadcast();
    addTearDown(buckets.close);
    final service = TimelineService((
      assetSource: (i, n) async => assets.sublist(i, math.min(i + n, assets.length)),
      bucketSource: () => buckets.stream,
      origin: TimelineOrigin.main,
    ));
    addTearDown(service.dispose);

    final router = RootStackRouter.build(
      routes: [
        AutoRoute(
          initial: true,
          page: PageInfo('Timeline', builder: (_) => const Timeline(appBar: null, withScrubber: false, readOnly: true)),
        ),
      ],
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          timelineServiceProvider.overrideWithValue(service),
          appConfigProvider.overrideWithValue(
            const AppConfig(timeline: TimelineConfig(tilesPerRow: 4, groupAssetsBy: GroupAssetsBy.day)),
          ),
        ],
        child: MaterialApp.router(routerConfig: router.config()),
      ),
    );
    // The router builds the timeline on the next frame
    await tester.pump();

    Future<List<Segment>> showDays(List<int> assetCounts) async {
      buckets.add([
        for (var i = 0; i < assetCounts.length; i++)
          TimeBucket(date: DateTime(2025, 3, 20 - i), assetCount: assetCounts[i]),
      ]);
      await tester.pump();
      await tester.pump();
      final segments = ProviderScope.containerOf(
        tester.element(find.byType(SliverSegmentedList)),
        listen: false,
      ).read(timelineSegmentProvider).requireValue;
      expect([for (final segment in segments) segment.bucket.assetCount], assetCounts);
      return segments;
    }

    await showDays([5, 4, 4]);
    final segments = await showDays([4, 5, 4]);

    final list = tester.renderObject<RenderSliverMultiBoxAdaptor>(find.byType(SliverSegmentedList));
    for (var child = list.firstChild; child != null; child = list.childAfter(child)) {
      final index = list.indexOf(child);
      expect(list.childScrollOffset(child), segments.findByIndex(index)!.indexToLayoutOffset(index));
    }
  });
}
