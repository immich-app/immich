import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/platform/airplay_api.g.dart';
import 'package:immich_mobile/presentation/actions/action.widget.dart';
import 'package:immich_mobile/presentation/actions/cast.action.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/airplay.widget.dart';
import 'package:immich_mobile/providers/asset_viewer/asset_viewer.provider.dart';
import 'package:mocktail/mocktail.dart';

import '../../factories/remote_asset_factory.dart';
import '../presentation_context.dart';

void main() {
  late PresentationContext context;

  setUp(() async {
    context = await PresentationContext.create();
  });

  tearDown(() async {
    await context.dispose();
  });

  void Function(bool) captureConnectionListener() =>
      verify(() => context.service.cast.onConnectionState = captureAny()).captured.single as void Function(bool);

  group('CastAction', () {
    testWidgets('offers to cast when nothing is connected', (tester) async {
      await tester.pumpTestWidget(context, const ActionIconButton(action: CastAction()));

      expect(find.byIcon(Icons.cast_rounded), findsOneWidget);
    });

    testWidgets('ignores a pending AirPlay selection when the asset is locked', (tester) async {
      final asset = RemoteAssetFactory.create();
      final updates = StreamController<RemoteAsset>();
      addTearDown(updates.close);
      when(() => context.service.asset.service.watchAsset(asset)).thenAnswer((_) => updates.stream);
      when(context.service.cast.getDevices).thenAnswer((_) async => []);
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform_views, (_) async => null);

      await tester.pumpTestWidget(context, const ActionIconButton(action: CastAction()));
      final scope = ProviderScope.containerOf(tester.element(find.byType(ActionIconButton)), listen: false);
      scope.read(assetViewerProvider.notifier).setAsset(asset);
      await tester.tap(find.byIcon(Icons.cast_rounded));
      await tester.pumpAndSettle();
      expect(find.byType(UiKitView), findsOneWidget);
      final picker = tester.state(find.byType(AirPlayButton)) as AirPlayPickerFlutterApi;

      updates.add(asset.copyWith(visibility: .locked));
      await tester.pumpAndSettle();
      expect(find.byType(UiKitView), findsNothing);

      picker.onSelected();
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsOneWidget);
    }, variant: TargetPlatformVariant.only(TargetPlatform.iOS));

    testWidgets('switches to the connected icon once casting starts', (tester) async {
      await tester.pumpTestWidget(context, const ActionIconButton(action: CastAction()));

      captureConnectionListener()(true);
      await tester.pump();

      expect(find.byIcon(Icons.cast_connected_rounded), findsOneWidget);
      expect(find.byIcon(Icons.cast_rounded), findsNothing);
    });

    testWidgets('switches back when casting stops', (tester) async {
      await tester.pumpTestWidget(context, const ActionIconButton(action: CastAction()));

      final onConnectionState = captureConnectionListener();
      onConnectionState(true);
      await tester.pump();
      onConnectionState(false);
      await tester.pump();

      expect(find.byIcon(Icons.cast_rounded), findsOneWidget);
    });
  });
}
