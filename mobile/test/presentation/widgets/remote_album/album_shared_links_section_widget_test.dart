import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/models/shared_link/shared_link.model.dart';
import 'package:immich_mobile/presentation/widgets/remote_album/album_shared_links_section.widget.dart';
import 'package:immich_mobile/providers/shared_link.provider.dart';
import 'package:immich_mobile/services/shared_link.service.dart';
import 'package:mocktail/mocktail.dart';

import '../../../unit/factories/remote_album_factory.dart';
import '../../../widget_tester_extensions.dart';

class _MockSharedLinkService extends Mock implements SharedLinkService {}

SharedLink _makeLink({
  String id = 'link-1',
  String title = 'MY ALBUM',
  String? description,
  bool allowDownload = true,
  bool allowUpload = false,
  bool showMetadata = true,
  String? password,
  DateTime? expiresAt,
  String key = 'secret-key',
  String? slug,
}) {
  return SharedLink(
    id: id,
    title: title,
    allowDownload: allowDownload,
    allowUpload: allowUpload,
    thumbAssetId: null,
    description: description,
    password: password,
    expiresAt: expiresAt,
    key: key,
    showMetadata: showMetadata,
    type: SharedLinkSource.album,
    slug: slug,
  );
}

void main() {
  group('AlbumSharedLinksSection', () {
    testWidgets('shows create shared link action when album has no shared links', (tester) async {
      final album = RemoteAlbumFactory.create(id: 'album-1', name: 'Vacation');

      await tester.pumpConsumerWidget(
        AlbumSharedLinksSection(album: album),
        overrides: [albumSharedLinksProvider(album.id).overrideWith((ref) async => const [])],
      );

      expect(find.byIcon(Icons.add_link_rounded), findsOneWidget);
      expect(find.byIcon(Icons.link_rounded), findsNothing);
      expect(find.byIcon(Icons.copy_rounded), findsNothing);
    });

    testWidgets('lists existing shared links with description fallback and actions', (tester) async {
      final album = RemoteAlbumFactory.create(id: 'album-1', name: 'Vacation');
      final links = [
        _makeLink(
          id: 'link-1',
          description: 'Family link',
          allowUpload: true,
          allowDownload: true,
          showMetadata: true,
          password: 'pass',
        ),
        _makeLink(
          id: 'link-2',
          description: null,
          expiresAt: DateTime.now().subtract(const Duration(days: 1)),
          allowDownload: true,
          showMetadata: false,
        ),
      ];

      await tester.pumpConsumerWidget(
        AlbumSharedLinksSection(album: album),
        overrides: [albumSharedLinksProvider(album.id).overrideWith((ref) async => links)],
      );

      expect(find.text('Family link'), findsOneWidget);
      expect(find.text('Vacation'), findsOneWidget);
      expect(find.byIcon(Icons.link_rounded), findsOneWidget);
      expect(find.byIcon(Icons.link_off_rounded), findsOneWidget);
      expect(find.byIcon(Icons.copy_rounded), findsNWidgets(2));
      expect(find.byIcon(Icons.delete_outline_rounded), findsNWidgets(2));
    });

    testWidgets('deletes shared link after confirmation', (tester) async {
      final album = RemoteAlbumFactory.create(id: 'album-1', name: 'Vacation');
      final mockService = _MockSharedLinkService();
      when(() => mockService.deleteSharedLink('link-1')).thenAnswer((_) async {});

      final links = [_makeLink(id: 'link-1', description: 'Temp link')];

      await tester.pumpConsumerWidget(
        AlbumSharedLinksSection(album: album),
        overrides: [
          sharedLinkServiceProvider.overrideWithValue(mockService),
          albumSharedLinksProvider(album.id).overrideWith((ref) async => links),
        ],
      );

      await tester.tap(find.byIcon(Icons.delete_outline_rounded));
      await tester.pumpAndSettle();

      // Confirm dialog should appear
      expect(find.byType(AlertDialog), findsOneWidget);

      await tester.tap(find.byType(TextButton).last);
      await tester.pumpAndSettle();

      verify(() => mockService.deleteSharedLink('link-1')).called(1);
    });
  });
}
