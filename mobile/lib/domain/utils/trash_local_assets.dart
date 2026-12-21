import 'dart:async';
import 'dart:isolate';
import 'dart:ui' show IsolateNameServer;

import 'package:collection/collection.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/infrastructure/repositories/trashed_local_asset.repository.dart';
import 'package:immich_mobile/repositories/asset_media.repository.dart';
import 'package:logging/logging.dart';

const _maxTrashRequestSize = 2000;

const _trashSyncLock = 'immich.android.trashSync';

Future<void> withTrashSyncLock(Future<void> Function() action, {required bool Function() isCancelled}) async {
  final port = RawReceivePort();
  final waiting = Stopwatch()..start();
  try {
    while (!IsolateNameServer.registerPortWithName(port.sendPort, _trashSyncLock)) {
      if (isCancelled()) {
        throw StateError('Trash sync cancelled');
      }
      if (waiting.elapsed >= const Duration(minutes: 2)) {
        throw TimeoutException('Timed out waiting for device trash sync');
      }
      await Future<void>.delayed(const Duration(milliseconds: 100));
    }
    try {
      if (isCancelled()) {
        throw StateError('Trash sync cancelled');
      }
      await action();
    } finally {
      IsolateNameServer.removePortNameMapping(_trashSyncLock);
    }
  } finally {
    port.close();
  }
}

Future<bool> trashLocalAssetsInBatches(
  Map<String, List<LocalAsset>> assetsByAlbum, {
  required AssetMediaRepository media,
  required TrashedLocalAssetRepository trash,
  required bool Function() isCancelled,
  required Logger log,
}) async {
  final byId = <String, List<TrashedAsset>>{};
  for (final entry in assetsByAlbum.entries) {
    for (final asset in entry.value) {
      (byId[asset.id] ??= []).add((albumId: entry.key, asset: asset));
    }
  }

  for (final ids in byId.keys.slices(_maxTrashRequestSize)) {
    if (isCancelled()) {
      throw StateError('Trash sync cancelled');
    }

    log.info('Moving ${ids.length} assets to trash');
    final moved = (await media.deleteAll(ids)).toSet().intersection(ids.toSet());
    final confirmed = <String, List<LocalAsset>>{};
    for (final id in moved) {
      for (final link in byId[id]!) {
        (confirmed[link.albumId] ??= []).add(link.asset);
      }
    }
    if (confirmed.isNotEmpty) {
      await trash.trashLocalAsset(confirmed);
    }
    if (moved.length != ids.length) {
      return false;
    }
  }
  return true;
}
