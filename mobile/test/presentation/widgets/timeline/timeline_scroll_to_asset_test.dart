import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/config/app_config.dart';
import 'package:immich_mobile/domain/models/events.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/domain/utils/event_stream.dart';
import 'package:immich_mobile/presentation/widgets/images/thumbnail_tile.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.widget.dart';
import 'package:immich_mobile/providers/infrastructure/settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';

import '../../../unit/factories/remote_asset_factory.dart';
import '../../../unit/presentation/presentation_context.dart';

void main() {
  RemoteAsset photo(String id, DateTime createdAt, {String? stackId}) =>
      RemoteAssetFactory.create(id: id, stackId: stackId).copyWith(createdAt: createdAt.toUtc());

  List<RemoteAsset> photos(String prefix, int count, DateTime createdAt) =>
      List.generate(count, (i) => photo('$prefix$i', createdAt));

  Future<void> pumpMainTimeline(
    WidgetTester tester, {
    required GroupAssetsBy groupBy,
    required List<(DateTime, List<BaseAsset>)> buckets,
  }) async {
    final context = await PresentationContext.create();
    addTearDown(context.dispose);
    tester.view.devicePixelRatio = 3.0;
    tester.view.physicalSize = const Size(1206, 2622);
    tester.view.padding = const FakeViewPadding(top: 90, bottom: 72);
    addTearDown(tester.view.reset);

    final assets = [for (final (_, bucketAssets) in buckets) ...bucketAssets];
    final service = TimelineService((
      assetSource: (index, count) async => assets.skip(index).take(count).toList(),
      bucketSource: () => Stream.value([
        for (final (date, bucketAssets) in buckets) TimeBucket(date: date, assetCount: bucketAssets.length),
      ]),
      origin: TimelineOrigin.main,
    ));
    addTearDown(service.dispose);

    final router = RootStackRouter.build(
      routes: [
        AutoRoute(
          initial: true,
          page: PageInfo(
            'Timeline',
            builder: (_) => Scaffold(
              body: Timeline(
                withScrubber: false,
                groupBy: groupBy,
                appBar: const SliverAppBar(floating: true, title: Text('photos')),
                topSliverWidget: const SliverToBoxAdapter(child: SizedBox(height: 200)),
              ),
              bottomNavigationBar: NavigationBar(
                destinations: const [
                  NavigationDestination(icon: Icon(Icons.photo), label: 'photos'),
                  NavigationDestination(icon: Icon(Icons.search), label: 'search'),
                ],
              ),
            ),
          ),
        ),
      ],
    );

    await tester.pumpTestWidget(
      context,
      Router.withConfig(config: router.config()),
      overrides: [
        timelineServiceProvider.overrideWithValue(service),
        appConfigProvider.overrideWithValue(const AppConfig()),
      ],
      expectSettle: false,
    );
    await tester.pump();
    await tester.pump();
  }

  Future<void> viewInTimeline(WidgetTester tester, BaseAsset asset) async {
    EventStream.shared.emit(ScrollToAssetEvent(asset));
    await tester.pumpAndSettle();
  }

  void expectUncoveredNearTop(WidgetTester tester, String id) {
    final tile = find.byWidgetPredicate((w) => w is ThumbnailTile && w.asset?.id == id);
    expect(tile.hitTestable(at: const Alignment(0, -0.9)), findsOneWidget, reason: 'top of the photo is not covered');
    expect(tile.hitTestable(at: const Alignment(0, 0.9)), findsOneWidget, reason: 'bottom of the photo is not covered');
    expect(tester.getRect(tile).top, lessThan(874 / 4), reason: 'near the top of the screen');
  }

  testWidgets('view in timeline brings a photo deep inside a month into view, also one not loaded yet', (tester) async {
    final december = photos('dec', 600, DateTime(2025, 12, 20, 12));
    final november = photos('nov', 1500, DateTime(2025, 11, 15, 12));
    await pumpMainTimeline(
      tester,
      groupBy: GroupAssetsBy.month,
      buckets: [
        (DateTime(2025, 12), december),
        (DateTime(2025, 11), november),
        (DateTime(2025, 10), photos('oct', 600, DateTime(2025, 10, 10, 12))),
      ],
    );

    await viewInTimeline(tester, november[1400]);
    expectUncoveredNearTop(tester, 'nov1400');

    await viewInTimeline(tester, december[300]);
    expectUncoveredNearTop(tester, 'dec300');
  });

  testWidgets('view in timeline finds a photo filed under the day before or after its local creation date', (
    tester,
  ) async {
    final takenInALaterTimeZone = photos('nov5_', 40, DateTime(2025, 11, 4, 23));
    final takenInAnEarlierTimeZone = photos('nov3_', 400, DateTime(2025, 11, 4, 1));
    await pumpMainTimeline(
      tester,
      groupBy: GroupAssetsBy.day,
      buckets: [
        (DateTime(2025, 11, 5), takenInALaterTimeZone),
        (DateTime(2025, 11, 4), photos('nov4_', 300, DateTime(2025, 11, 4, 12))),
        (DateTime(2025, 11, 3), takenInAnEarlierTimeZone),
        (DateTime(2025, 11, 2), photos('nov2_', 40, DateTime(2025, 11, 2, 12))),
      ],
    );

    await viewInTimeline(tester, takenInAnEarlierTimeZone[350]);
    expectUncoveredNearTop(tester, 'nov3_350');

    await viewInTimeline(tester, takenInALaterTimeZone[30]);
    expectUncoveredNearTop(tester, 'nov5_30');
  });

  testWidgets('view in timeline of a photo inside a stack shows the stack', (tester) async {
    final november = photos('nov', 300, DateTime(2025, 11, 15, 12));
    november[250] = photo('primary', DateTime(2025, 11, 15, 12), stackId: 'stack');
    await pumpMainTimeline(
      tester,
      groupBy: GroupAssetsBy.month,
      buckets: [(DateTime(2025, 12), photos('dec', 300, DateTime(2025, 12, 20, 12))), (DateTime(2025, 11), november)],
    );

    await viewInTimeline(tester, photo('member', DateTime(2025, 11, 15, 12), stackId: 'stack'));
    expectUncoveredNearTop(tester, 'primary');
  });
}
