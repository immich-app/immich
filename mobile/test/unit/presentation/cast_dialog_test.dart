import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/widgets/asset_viewer/cast_dialog.dart';
import 'package:mocktail/mocktail.dart';

import 'presentation_context.dart';

void main() {
  late PresentationContext context;

  const airPlayHint = 'For AirPlay, turn on Screen Mirroring in Control Center';

  setUp(() async {
    context = await PresentationContext.create();
    when(() => context.service.cast.getDevices()).thenAnswer((_) async => []);
  });

  tearDown(() async {
    await context.dispose();
  });

  group('CastDialog', () {
    testWidgets('explains how to start AirPlay on iOS', (tester) async {
      await tester.pumpTestWidget(context, const CastDialog());

      expect(find.text(airPlayHint), findsOneWidget);
    }, variant: TargetPlatformVariant.only(TargetPlatform.iOS));

    testWidgets('omits the AirPlay hint on Android', (tester) async {
      await tester.pumpTestWidget(context, const CastDialog());

      expect(find.text(airPlayHint), findsNothing);
    }, variant: TargetPlatformVariant.only(TargetPlatform.android));
  });
}
