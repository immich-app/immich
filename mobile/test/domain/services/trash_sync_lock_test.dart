import 'dart:async';
import 'dart:isolate';

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/utils/trash_local_assets.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('a second isolate waits for the current trash operation to finish', () async {
    final started = ReceivePort();
    final entered = ReceivePort();
    final release = Completer<void>();
    final first = withTrashSyncLock(() => release.future, isCancelled: () => false);
    final second = _runWorker(started.sendPort, entered.sendPort);
    final acquired = entered.first;
    try {
      await started.first;
      expect(await acquired.timeout(const Duration(milliseconds: 250), onTimeout: () => false), isFalse);
    } finally {
      release.complete();
      await first;
    }
    expect(await acquired.timeout(const Duration(seconds: 5)), isTrue);
    await second;
  });

  test('cancelling a waiter does not release the owner and exceptions release the lock', () async {
    await expectLater(
      withTrashSyncLock(() async {
        for (var i = 0; i < 2; i++) {
          await expectLater(
            withTrashSyncLock(() async => fail('cancelled waiter ran'), isCancelled: () => true),
            throwsStateError,
          );
        }
        throw ArgumentError('write failed');
      }, isCancelled: () => false),
      throwsArgumentError,
    );
    await withTrashSyncLock(() async {}, isCancelled: () => false).timeout(const Duration(seconds: 2));
  });
}

Future<void> _runWorker(SendPort started, SendPort entered) => Isolate.run(() async {
  started.send(true);
  await withTrashSyncLock(() async => entered.send(true), isCancelled: () => false);
});
