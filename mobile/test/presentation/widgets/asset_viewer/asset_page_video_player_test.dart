import 'dart:async';
import 'dart:io';

import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/constants/locales.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/events.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/domain/utils/event_stream.dart';
import 'package:immich_mobile/generated/codegen_loader.g.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/asset_page.widget.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/video_viewer.widget.dart';
import 'package:immich_mobile/providers/asset_viewer/asset_viewer.provider.dart';
import 'package:immich_mobile/providers/infrastructure/storage.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:mocktail/mocktail.dart';

import '../../../infrastructure/repository.mock.dart';
import '../../../unit/factories/local_asset_factory.dart';
import '../../../unit/factories/remote_asset_factory.dart';
import '../../../unit/presentation/presentation_context.dart';

class _SwappableTimelineService extends TimelineService {
  BaseAsset asset;

  _SwappableTimelineService(this.asset)
    : super((
        assetSource: (_, _) async => [],
        bucketSource: () => Stream.value(const [Bucket(assetCount: 1)]),
        origin: TimelineOrigin.main,
      ));

  @override
  int get totalAssets => 1;

  @override
  BaseAsset? getAssetSafe(int index) => index == 0 ? asset : null;
}

void main() {
  late PresentationContext context;

  final localOnly = LocalAssetFactory.create(
    id: 'local-1',
  ).copyWith(type: .video, playbackStyle: .video, checksum: 'checksum-1');
  final uploaded = RemoteAssetFactory.create(
    type: .video,
    localId: localOnly.id,
  ).copyWith(checksum: localOnly.checksum);

  setUp(() async {
    context = await PresentationContext.create();
  });

  tearDown(() async {
    await context.dispose();
  });

  testWidgets('keeps the video player when the playing local video finishes uploading', (tester) async {
    final assets = context.service.asset.service;
    final storage = MockStorageRepository();
    final watchedAsset = StreamController<BaseAsset?>(sync: true);
    when(() => assets.watchAsset(localOnly)).thenAnswer((_) => watchedAsset.stream);
    when(() => assets.getAsset(localOnly)).thenAnswer((_) async => localOnly);
    when(() => storage.getFileForAsset(localOnly.id)).thenAnswer((_) async => File('/videos/local-1.mp4'));

    final timeline = _SwappableTimelineService(localOnly);
    final container = ProviderContainer(
      overrides: [
        ...context.overrides,
        timelineServiceProvider.overrideWithValue(timeline),
        storageRepositoryProvider.overrideWithValue(storage),
      ],
    );
    addTearDown(container.dispose);
    container.read(assetViewerProvider.notifier).setAsset(localOnly);

    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: EasyLocalization(
          supportedLocales: locales.values.toList(),
          path: translationsPath,
          startLocale: locales.values.first,
          fallbackLocale: locales.values.first,
          saveLocale: false,
          useFallbackTranslations: true,
          assetLoader: const CodegenLoader(),
          child: Builder(
            builder: (context) => MaterialApp(
              localizationsDelegates: context.localizationDelegates,
              supportedLocales: context.supportedLocales,
              locale: context.locale,
              home: const Material(child: AssetPage(index: 0, heroOffset: 0)),
            ),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 600));

    final player = tester.state<NativeVideoViewerState>(find.byType(NativeVideoViewer));

    watchedAsset.add(localOnly.copyWith(remoteId: uploaded.id));
    timeline.asset = uploaded;
    EventStream.shared.emit(const TimelineReloadEvent());

    await tester.idle();
    await tester.pump();

    expect(tester.state<NativeVideoViewerState>(find.byType(NativeVideoViewer)), same(player));
    expect(player.widget.asset.id, container.read(assetViewerProvider).currentAsset?.id);

    await tester.pumpWidget(const SizedBox.shrink());
    unawaited(watchedAsset.close());
  });
}
