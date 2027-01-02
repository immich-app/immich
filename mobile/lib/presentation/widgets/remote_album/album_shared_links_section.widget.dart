import 'dart:async';

import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:fluttertoast/fluttertoast.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/album/album.model.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/extensions/theme_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/models/shared_link/shared_link.model.dart';
import 'package:immich_mobile/providers/server_info.provider.dart';
import 'package:immich_mobile/providers/shared_link.provider.dart';
import 'package:immich_mobile/routing/router.dart';
import 'package:immich_mobile/services/shared_link.service.dart';
import 'package:immich_mobile/utils/url_helper.dart';
import 'package:immich_mobile/widgets/common/confirm_dialog.dart';
import 'package:immich_mobile/widgets/common/immich_toast.dart';

class AlbumSharedLinksSection extends ConsumerWidget {
  final RemoteAlbum album;

  const AlbumSharedLinksSection({super.key, required this.album});

  bool _isExpired(SharedLink link) => link.expiresAt?.isBefore(DateTime.now()) ?? false;

  String _buildPropertiesText(BuildContext context, SharedLink link) {
    final properties = <String>[
      if (_isExpired(link)) context.t.expired,
      if (link.allowUpload) context.t.upload,
      if (link.allowDownload) context.t.download,
      if (link.showMetadata) context.t.shared_link_info_chip_metadata,
      if (link.password != null && link.password!.isNotEmpty) context.t.password,
    ];

    return properties.join(' • ');
  }

  Future<void> _copyLink(BuildContext context, WidgetRef ref, SharedLink link) async {
    final externalDomain = ref.read(serverInfoProvider.select((s) => s.serverConfig.externalDomain));
    final serverUrl = externalDomain.isNotEmpty ? externalDomain : getServerUrl();
    final shareUrl = buildSharedLinkUrl(baseUrl: serverUrl, slug: link.slug, key: link.key);

    if (shareUrl == null) {
      ImmichToast.show(
        context: context,
        gravity: ToastGravity.BOTTOM,
        toastType: ToastType.error,
        msg: context.t.shared_link_error_server_url_fetch,
      );
      return;
    }

    await Clipboard.setData(ClipboardData(text: shareUrl));
    if (!context.mounted) {
      return;
    }

    context.scaffoldMessenger.showSnackBar(
      SnackBar(
        content: Text(
          context.t.shared_link_clipboard_copied_massage,
          style: context.textTheme.bodyLarge?.copyWith(color: context.primaryColor),
        ),
        duration: const Duration(seconds: 2),
      ),
    );
  }

  Future<void> _deleteLink(BuildContext context, WidgetRef ref, SharedLink link) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (BuildContext context) => ConfirmDialog(
        title: context.t.delete_shared_link_dialog_title,
        content: context.t.confirm_delete_shared_link,
        onOk: () {},
      ),
    );

    if (confirmed == true && context.mounted) {
      await ref.read(sharedLinkServiceProvider).deleteSharedLink(link.id);
      ref.invalidate(sharedLinksStateProvider);
      ref.invalidate(albumSharedLinksProvider(album.id));
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final sharedLinksAsync = ref.watch(albumSharedLinksProvider(album.id));

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.all(16.0),
          child: Text(context.t.shared_links.toUpperCase(), style: context.textTheme.bodySmall),
        ),
        ListTile(
          leading: const Icon(Icons.add_link_rounded),
          title: Text(context.t.create_shared_link),
          onTap: () => unawaited(context.pushRoute(SharedLinkEditRoute(albumId: album.id))),
        ),
        sharedLinksAsync.when(
          data: (links) {
            if (links.isEmpty) {
              return const SizedBox.shrink();
            }

            return Column(
              children: [
                const Divider(indent: 16),
                for (final link in links)
                  ListTile(
                    leading: Icon(
                      _isExpired(link) ? Icons.link_off_rounded : Icons.link_rounded,
                      color: _isExpired(link) ? context.colorScheme.error : null,
                    ),
                    title: Text(
                      link.description?.isNotEmpty == true ? link.description! : album.name,
                      style: const TextStyle(fontWeight: FontWeight.w500),
                      overflow: TextOverflow.ellipsis,
                    ),
                    subtitle: _buildPropertiesText(context, link).isNotEmpty
                        ? Text(
                            _buildPropertiesText(context, link),
                            style: TextStyle(
                              color: _isExpired(link)
                                  ? context.colorScheme.error
                                  : context.colorScheme.onSurfaceSecondary,
                            ),
                            overflow: TextOverflow.ellipsis,
                          )
                        : null,
                    trailing: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        IconButton(
                          icon: const Icon(Icons.copy_rounded),
                          tooltip: context.t.copy_link,
                          onPressed: () => unawaited(_copyLink(context, ref, link)),
                        ),
                        IconButton(
                          icon: Icon(Icons.delete_outline_rounded, color: context.colorScheme.error),
                          tooltip: context.t.delete,
                          onPressed: () => unawaited(_deleteLink(context, ref, link)),
                        ),
                      ],
                    ),
                    onTap: () => unawaited(context.pushRoute(SharedLinkEditRoute(existingLink: link))),
                  ),
              ],
            );
          },
          loading: () => const Padding(
            padding: EdgeInsets.symmetric(vertical: 16),
            child: Center(child: CircularProgressIndicator()),
          ),
          error: (_, _) => const SizedBox.shrink(),
        ),
      ],
    );
  }
}
