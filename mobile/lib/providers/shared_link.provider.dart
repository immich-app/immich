import 'dart:async';

import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/models/shared_link/shared_link.model.dart';
import 'package:immich_mobile/services/shared_link.service.dart';

class SharedLinksNotifier extends StateNotifier<AsyncValue<List<SharedLink>>> {
  final SharedLinkService _sharedLinkService;

  SharedLinksNotifier(this._sharedLinkService) : super(const AsyncLoading()) {
    unawaited(fetchLinks());
  }

  Future<void> fetchLinks() async {
    state = await _sharedLinkService.getAllSharedLinks();
  }

  Future<void> deleteLink(String id) async {
    await _sharedLinkService.deleteSharedLink(id);
    state = const AsyncLoading();
    unawaited(fetchLinks());
  }
}

final sharedLinksStateProvider = StateNotifierProvider<SharedLinksNotifier, AsyncValue<List<SharedLink>>>((ref) {
  return SharedLinksNotifier(ref.watch(sharedLinkServiceProvider));
});

final albumSharedLinksProvider = FutureProvider.autoDispose.family<List<SharedLink>, String>((ref, albumId) async {
  final result = await ref.watch(sharedLinkServiceProvider).getAllSharedLinks(albumId: albumId);
  return result.when(
    data: (links) => links,
    error: (error, stackTrace) => Error.throwWithStackTrace(error, stackTrace),
    loading: () => const [],
  );
});
