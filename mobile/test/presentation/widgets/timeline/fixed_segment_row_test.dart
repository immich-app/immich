import 'dart:async';
import 'dart:math' as math;

import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/config/app_config.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/presentation/widgets/images/thumbnail_tile.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.state.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.widget.dart';
import 'package:immich_mobile/providers/infrastructure/settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';

import '../../../fixtures/asset.stub.dart';

void main() {
  testWidgets('should not reload row data when toggling recommendDeferredLoading', (tester) async {
    final assets = List<BaseAsset>.generate(2000, (i) => LocalAssetStub.image1.copyWith(id: 'a$i'));
    final service = TimelineService((
      assetSource: (i, n) async => assets.sublist(i, math.min(i + n, assets.length)),
      bucketSource: () => Stream.value([TimeBucket(date: DateTime(2025), assetCount: assets.length)]),
      origin: TimelineOrigin.main,
    ));
    addTearDown(service.dispose);

    final container = ProviderContainer(
      overrides: [
        timelineServiceProvider.overrideWithValue(service),
        appConfigProvider.overrideWithValue(const AppConfig()),
      ],
    );
    addTearDown(container.dispose);

    final router = RootStackRouter.build(
      routes: [
        AutoRoute(
          initial: true,
          page: PageInfo(
            'Timeline',
            builder: (_) => const Timeline(
              withScrubber: false,
              readOnly: true,
              groupBy: GroupAssetsBy.none,
              appBar: SliverToBoxAdapter(child: SizedBox.shrink()),
            ),
          ),
        ),
      ],
    );

    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: MaterialApp.router(routerConfig: router.config()),
      ),
    );

    // Segment stream resolves, then the first buffer
    await tester.pump();
    await tester.pump();

    // Start past the first buffer
    tester
        .state<ScrollableState>(find.descendant(of: find.byType(Timeline), matching: find.byType(Scrollable)).first)
        .position
        .jumpTo(90000);

    await tester.pump(const Duration(milliseconds: 200));
    await tester.pump();

    // Thumbnails will fail to load
    tester.takeException();

    final drawn = find.byType(ThumbnailTile).evaluate().length;
    expect(drawn, greaterThan(0));

    container.read(timelineStateProvider.notifier).setRecommendDeferredLoading(true);
    await tester.pump();

    expect(find.byType(ThumbnailTile), findsNWidgets(drawn));
  });

  testWidgets('should not load old rows from a new timeline service', (tester) async {
    final assetsA = List<BaseAsset>.generate(100, (i) => LocalAssetStub.image1.copyWith(id: 'a$i'));
    final assetsB = List<BaseAsset>.generate(100, (i) => LocalAssetStub.image1.copyWith(id: 'b$i'));
    final bucketsB = Completer<List<Bucket>>();
    var loadsB = 0;

    var service = TimelineService((
      assetSource: (i, n) async => assetsA.skip(i).take(n).toList(),
      bucketSource: () => Stream.value([TimeBucket(date: DateTime(2025), assetCount: assetsA.length)]),
      origin: TimelineOrigin.main,
    ));
    final serviceB = TimelineService((
      assetSource: (i, n) async {
        loadsB++;
        return assetsB.skip(i).take(n).toList();
      },
      bucketSource: () => bucketsB.future.asStream(),
      origin: TimelineOrigin.main,
    ));

    final container = ProviderContainer(
      overrides: [
        timelineServiceProvider.overrideWith((ref) {
          ref.onDispose(service.dispose);
          return service;
        }),
        appConfigProvider.overrideWithValue(const AppConfig()),
      ],
    );
    addTearDown(container.dispose);

    final router = RootStackRouter.build(
      routes: [
        AutoRoute(
          initial: true,
          page: PageInfo(
            'Timeline',
            builder: (_) => const Timeline(
              withScrubber: false,
              readOnly: true,
              groupBy: GroupAssetsBy.none,
              appBar: SliverToBoxAdapter(child: SizedBox.shrink()),
            ),
          ),
        ),
      ],
    );

    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: MaterialApp.router(routerConfig: router.config()),
      ),
    );
    await tester.pump();
    await tester.pump();

    expect(find.byType(ThumbnailTile), findsWidgets);

    service = serviceB;
    container.invalidate(timelineServiceProvider);
    await tester.pump();

    expect(loadsB, 0);

    bucketsB.complete([TimeBucket(date: DateTime(2025), assetCount: assetsB.length)]);
    await tester.pump();

    final shownB = tester.widgetList<ThumbnailTile>(find.byType(ThumbnailTile)).map((tile) => tile.asset!);
    expect(shownB, isNotEmpty);
    expect(shownB, everyElement(isIn(assetsB)));
    expect(loadsB, 1);
  });
}
