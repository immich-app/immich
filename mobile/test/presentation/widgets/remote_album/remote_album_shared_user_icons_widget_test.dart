import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/album/album.model.dart';
import 'package:immich_mobile/domain/models/user.model.dart';
import 'package:immich_mobile/domain/services/user.service.dart';
import 'package:immich_mobile/models/shared_link/shared_link.model.dart';
import 'package:immich_mobile/providers/infrastructure/current_album.provider.dart';
import 'package:immich_mobile/providers/infrastructure/remote_album.provider.dart';
import 'package:immich_mobile/providers/infrastructure/user.provider.dart';
import 'package:immich_mobile/providers/shared_link.provider.dart';
import 'package:immich_mobile/widgets/album/remote_album_shared_user_icons.dart';
import 'package:mocktail/mocktail.dart';

import '../../../unit/factories/remote_album_factory.dart';
import '../../../widget_tester_extensions.dart';

class _MockUserService extends Mock implements UserService {}

class _FixedCurrentAlbumNotifier extends CurrentAlbumNotifier {
  final RemoteAlbum _album;

  _FixedCurrentAlbumNotifier(this._album);

  @override
  RemoteAlbum? build() => _album;
}

UserDto _makeUser(String id, String name) => UserDto(
  id: id,
  email: '$id@example.com',
  name: name,
  profileChangedAt: DateTime(2025),
  hasProfileImage: false,
  avatarColor: AvatarColor.primary,
);

_MockUserService _mockUserServiceWith(UserDto user) {
  final service = _MockUserService();
  when(service.tryGetMyUser).thenReturn(user);
  when(service.watchMyUser).thenAnswer((_) => const Stream.empty());
  return service;
}

SharedLink _makeAlbumLink() => const SharedLink(
  id: 'link-1',
  title: 'ALBUM',
  allowDownload: true,
  allowUpload: false,
  thumbAssetId: null,
  description: null,
  password: null,
  expiresAt: null,
  key: 'abc',
  showMetadata: true,
  type: SharedLinkSource.album,
  slug: null,
);

void main() {
  group('RemoteAlbumSharedUserIcons', () {
    testWidgets('hides row when there are no shared users and no shared links', (tester) async {
      final owner = _makeUser('owner-1', 'Alice');
      final album = RemoteAlbumFactory.create(id: 'album-1', ownerId: owner.id);

      await tester.pumpConsumerWidget(
        const RemoteAlbumSharedUserIcons(),
        overrides: [
          currentRemoteAlbumProvider.overrideWith(() => _FixedCurrentAlbumNotifier(album)),
          userServiceProvider.overrideWithValue(_mockUserServiceWith(owner)),
          remoteAlbumSharedUsersProvider(album.id).overrideWith((ref) async => const []),
          albumSharedLinksProvider(album.id).overrideWith((ref) async => const []),
        ],
      );

      expect(find.byIcon(Icons.link_rounded), findsNothing);
      expect(find.byType(ListView), findsNothing);
    });

    testWidgets('shows link icon when owner has shared links even without shared users', (tester) async {
      final owner = _makeUser('owner-1', 'Alice');
      final album = RemoteAlbumFactory.create(id: 'album-1', ownerId: owner.id);

      await tester.pumpConsumerWidget(
        const RemoteAlbumSharedUserIcons(),
        overrides: [
          currentRemoteAlbumProvider.overrideWith(() => _FixedCurrentAlbumNotifier(album)),
          userServiceProvider.overrideWithValue(_mockUserServiceWith(owner)),
          remoteAlbumSharedUsersProvider(album.id).overrideWith((ref) async => const []),
          albumSharedLinksProvider(album.id).overrideWith((ref) async => [_makeAlbumLink()]),
        ],
      );

      expect(find.byIcon(Icons.link_rounded), findsOneWidget);
      expect(find.byType(ListView), findsOneWidget);
    });

    testWidgets('hides link icon when current user is not the album owner', (tester) async {
      final otherUser = _makeUser('user-2', 'Bob');
      final album = RemoteAlbumFactory.create(id: 'album-1', ownerId: 'owner-1');

      await tester.pumpConsumerWidget(
        const RemoteAlbumSharedUserIcons(),
        overrides: [
          currentRemoteAlbumProvider.overrideWith(() => _FixedCurrentAlbumNotifier(album)),
          userServiceProvider.overrideWithValue(_mockUserServiceWith(otherUser)),
          remoteAlbumSharedUsersProvider(album.id).overrideWith((ref) async => const []),
          albumSharedLinksProvider(album.id).overrideWith((ref) async => [_makeAlbumLink()]),
        ],
      );

      expect(find.byIcon(Icons.link_rounded), findsNothing);
      expect(find.byType(ListView), findsNothing);
    });
  });
}
