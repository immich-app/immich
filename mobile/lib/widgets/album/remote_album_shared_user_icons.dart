import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/providers/infrastructure/current_album.provider.dart';
import 'package:immich_mobile/providers/infrastructure/remote_album.provider.dart';
import 'package:immich_mobile/providers/shared_link.provider.dart';
import 'package:immich_mobile/providers/user.provider.dart';
import 'package:immich_mobile/routing/router.dart';
import 'package:immich_mobile/widgets/common/user_circle_avatar.dart';

class RemoteAlbumSharedUserIcons extends ConsumerWidget {
  const RemoteAlbumSharedUserIcons({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final currentAlbum = ref.watch(currentRemoteAlbumProvider);
    if (currentAlbum == null) {
      return const SizedBox();
    }

    final currentUser = ref.watch(currentUserProvider);
    final isOwner = currentUser != null && currentUser.id == currentAlbum.ownerId;
    final sharedUsers = ref.watch(remoteAlbumSharedUsersProvider(currentAlbum.id)).valueOrNull ?? const [];
    final hasSharedLinks =
        isOwner && (ref.watch(albumSharedLinksProvider(currentAlbum.id)).valueOrNull?.isNotEmpty ?? false);

    if (sharedUsers.isEmpty && !hasSharedLinks) {
      return const SizedBox();
    }

    final itemCount = sharedUsers.length + (hasSharedLinks ? 1 : 0);

    return GestureDetector(
      onTap: () => context.pushRoute(AlbumOptionsRoute(album: currentAlbum)),
      child: SizedBox(
        height: 50,
        child: ListView.builder(
          scrollDirection: Axis.horizontal,
          itemCount: itemCount,
          itemBuilder: (context, index) {
            if (index < sharedUsers.length) {
              return Padding(
                padding: const EdgeInsets.only(right: 4.0),
                child: UserCircleAvatar(user: sharedUsers[index], size: 36, hasBorder: true),
              );
            }

            return Padding(
              padding: const EdgeInsets.only(right: 4.0),
              child: Tooltip(
                message: context.t.shared_links,
                child: UnconstrainedBox(
                  child: Container(
                    width: 36,
                    height: 36,
                    decoration: BoxDecoration(
                      color: context.colorScheme.secondaryContainer,
                      shape: BoxShape.circle,
                      border: Border.all(color: context.colorScheme.secondaryContainer, width: 1.5),
                    ),
                    child: Icon(Icons.link_rounded, size: 20, color: context.colorScheme.onSecondaryContainer),
                  ),
                ),
              ),
            );
          },
        ),
      ),
    );
  }
}
