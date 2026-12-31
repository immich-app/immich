import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/album/album.model.dart';
import 'package:immich_mobile/presentation/widgets/bottom_sheet/remote_album_bottom_sheet.widget.dart';
import 'package:mocktail/mocktail.dart';

import '../factories/remote_album_factory.dart';
import '../factories/remote_asset_factory.dart';
import 'presentation_context.dart';

void main() {
  late PresentationContext context;

  setUp(() async {
    context = await PresentationContext.create();
  });

  tearDown(() async {
    await context.dispose();
  });

  Future<void> pumpSheet(WidgetTester tester, {required AlbumUserRole role}) async {
    final album = RemoteAlbumFactory.create();
    when(
      () => context.service.album.service.getUserRole(album.id, context.currentUser.id),
    ).thenAnswer((_) async => role);

    await tester.pumpTestWidget(
      context,
      RemoteAlbumBottomSheet(album: album),
      overrides: context.selected({RemoteAssetFactory.create()}),
    );
  }

  testWidgets('an editor can remove an asset of another user', (tester) async {
    await pumpSheet(tester, role: AlbumUserRole.editor);

    expect(find.byIcon(Icons.remove_circle_outline), findsOneWidget);
  });

  testWidgets('a viewer cannot remove an asset', (tester) async {
    await pumpSheet(tester, role: AlbumUserRole.viewer);

    expect(find.byIcon(Icons.remove_circle_outline), findsNothing);
  });
}
