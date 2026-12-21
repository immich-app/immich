import 'dart:async';
import 'dart:math' as math;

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

typedef _Buckets = List<(DateTime, List<BaseAsset>)>;

class _FakeLibrary {
  _Buckets buckets;
  Completer<void>? lookupGate;
  final _changes = StreamController<void>.broadcast();

  _FakeLibrary(this.buckets);

  List<BaseAsset> get _assets => [for (final (_, bucketAssets) in buckets) ...bucketAssets];

  List<Bucket> get _timeBuckets => [
    for (final (date, bucketAssets) in buckets) TimeBucket(date: date, assetCount: bucketAssets.length),
  ];

  void replace(_Buckets newBuckets) {
    buckets = newBuckets;
    _changes.add(null);
  }

  Stream<List<Bucket>> _watchBuckets() => Stream.multi((controller) {
    controller.add(_timeBuckets);
    final subscription = _changes.stream.listen((_) => controller.add(_timeBuckets));
    controller.onCancel = subscription.cancel;
  });

  Future<int?> _indexOf(BaseAsset asset) async {
    final stackId = asset is RemoteAsset ? asset.stackId : null;
    final index = _assets.indexWhere(
      (tile) => tile.refersToSameAsset(asset) || (stackId != null && tile is RemoteAsset && tile.stackId == stackId),
    );
    await lookupGate?.future;
    return index == -1 ? null : index;
  }

  TimelineService service() => TimelineService((
    assetSource: (index, count) async => _assets.skip(index).take(count).toList(),
    bucketSource: _watchBuckets,
    origin: TimelineOrigin.main,
  ), indexSource: _indexOf);

  void dispose() => unawaited(_changes.close());
}

void main() {
  const topPadding = 30.0;

  RemoteAsset photo(String id, DateTime createdAt, {String? stackId}) =>
      RemoteAssetFactory.create(id: id, stackId: stackId).copyWith(createdAt: createdAt.toUtc());

  List<RemoteAsset> photos(String prefix, int count, DateTime createdAt) =>
      List.generate(count, (i) => photo('$prefix$i', createdAt));

  Future<_FakeLibrary> pumpMainTimeline(
    WidgetTester tester, {
    required GroupAssetsBy groupBy,
    required _Buckets buckets,
  }) async {
    final context = await PresentationContext.create();
    addTearDown(context.dispose);
    tester.view.devicePixelRatio = 3.0;
    tester.view.physicalSize = const Size(1206, 2622);
    tester.view.padding = const FakeViewPadding(top: topPadding * 3, bottom: 72);
    addTearDown(tester.view.reset);

    final library = _FakeLibrary(buckets);
    addTearDown(library.dispose);
    final service = library.service();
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
    return library;
  }

  Future<void> viewInTimeline(WidgetTester tester, BaseAsset asset) async {
    EventStream.shared.emit(ScrollToAssetEvent(asset));
    await tester.pumpAndSettle();
  }

  Finder tileOf(String id) => find.byWidgetPredicate((w) => w is ThumbnailTile && w.asset?.id == id);

  void expectUncovered(String id) {
    final tile = tileOf(id);
    expect(tile.hitTestable(at: const Alignment(0, -0.9)), findsOneWidget, reason: 'top of the photo is not covered');
    expect(tile.hitTestable(at: const Alignment(0, 0.9)), findsOneWidget, reason: 'bottom of the photo is not covered');
  }

  void expectJustBelowTopBars(WidgetTester tester, String id) {
    expectUncovered(id);
    final appBar = find.byType(AppBar);
    final topBarsBottom = appBar.evaluate().isEmpty ? topPadding : math.max(topPadding, tester.getRect(appBar).bottom);
    expect(tester.getRect(tileOf(id)).top, moreOrLessEquals(topBarsBottom, epsilon: 0.5));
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
    expectJustBelowTopBars(tester, 'nov1400');

    await viewInTimeline(tester, december[300]);
    expectJustBelowTopBars(tester, 'dec300');
  });

  testWidgets('view in timeline shows a photo in the last row when the timeline cannot scroll further', (tester) async {
    final october = photos('oct', 600, DateTime(2025, 10, 10, 12));
    await pumpMainTimeline(
      tester,
      groupBy: GroupAssetsBy.month,
      buckets: [(DateTime(2025, 11), photos('nov', 600, DateTime(2025, 11, 15, 12))), (DateTime(2025, 10), october)],
    );

    await viewInTimeline(tester, october.last);
    expectUncovered(october.last.id);
    final scrollable = tester.state<ScrollableState>(find.byType(Scrollable).first);
    expect(scrollable.position.pixels, scrollable.position.maxScrollExtent);
  });

  testWidgets('view in timeline of a photo inside a stack shows the stack, also when the cover is in another month', (
    tester,
  ) async {
    final october = photos('oct', 300, DateTime(2025, 10, 15, 12));
    october[250] = photo('cover', DateTime(2025, 10, 1, 12), stackId: 'stack');
    await pumpMainTimeline(
      tester,
      groupBy: GroupAssetsBy.month,
      buckets: [
        (DateTime(2025, 11), photos('nov', 300, DateTime(2025, 11, 20, 12))),
        (DateTime(2025, 10), october),
        (DateTime(2025, 9), photos('sep', 300, DateTime(2025, 9, 15, 12))),
      ],
    );

    await viewInTimeline(tester, photo('member', DateTime(2025, 9, 15, 12), stackId: 'stack'));
    expectJustBelowTopBars(tester, 'cover');
  });

  testWidgets('view in timeline finds a photo filed days away from its device-local creation date', (tester) async {
    final filedLater = photos('nov12_', 400, DateTime(2025, 11, 9, 12));
    await pumpMainTimeline(
      tester,
      groupBy: GroupAssetsBy.day,
      buckets: [
        (DateTime(2025, 11, 12), filedLater),
        (DateTime(2025, 11, 11), photos('nov11_', 300, DateTime(2025, 11, 11, 12))),
        (DateTime(2025, 11, 10), photos('nov10_', 300, DateTime(2025, 11, 10, 12))),
        (DateTime(2025, 11, 9), photos('nov9_', 300, DateTime(2025, 11, 9, 12))),
      ],
    );

    await viewInTimeline(tester, filedLater[350]);
    expectJustBelowTopBars(tester, 'nov12_350');
  });

  group('when the timeline changes during the lookup', () {
    final december = photos('dec', 600, DateTime(2025, 12, 20, 12));
    final november = photos('nov', 1500, DateTime(2025, 11, 15, 12));
    final october = photos('oct', 600, DateTime(2025, 10, 10, 12));

    Future<void> viewInChangingTimeline(WidgetTester tester, BaseAsset asset, _Buckets after) async {
      final library = await pumpMainTimeline(
        tester,
        groupBy: GroupAssetsBy.month,
        buckets: [(DateTime(2025, 12), december), (DateTime(2025, 11), november), (DateTime(2025, 10), october)],
      );
      final gate = library.lookupGate = Completer<void>();
      EventStream.shared.emit(ScrollToAssetEvent(asset));
      await tester.pump();
      library.replace(after);
      await tester.pump();
      await tester.pump();
      gate.complete();
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
    }

    testWidgets('it looks the photo up again in the new order', (tester) async {
      await viewInChangingTimeline(tester, november[1400], [
        (DateTime(2025, 11), november),
        (DateTime(2025, 10), october),
      ]);
      expectJustBelowTopBars(tester, 'nov1400');
    });

    testWidgets('it does not fail when the old position is past the end of the new timeline', (tester) async {
      await viewInChangingTimeline(tester, october[500], [
        (DateTime(2025, 12), december),
        (DateTime(2025, 10), october),
      ]);
      expectJustBelowTopBars(tester, 'oct500');
    });

    testWidgets('it falls back to the date when the photo was removed', (tester) async {
      await viewInChangingTimeline(tester, november[1400], [
        (DateTime(2025, 12), december),
        (DateTime(2025, 11), november.take(1000).toList()),
        (DateTime(2025, 10), october),
      ]);
      expect(tileOf('nov0').hitTestable(), findsOneWidget);
    });
  });
}
