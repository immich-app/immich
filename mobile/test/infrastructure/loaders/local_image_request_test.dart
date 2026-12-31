import 'dart:async';
import 'dart:ffi';
import 'dart:ui' as ui;

import 'package:ffi/ffi.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/infrastructure/loaders/image_request.dart';
import 'package:immich_mobile/platform/local_image_api.g.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const api = 'dev.flutter.pigeon.immich_mobile.LocalImageApi';
  const channel = BasicMessageChannel<Object?>('$api.requestImage', LocalImageApi.pigeonChannelCodec);
  const cancelChannel = BasicMessageChannel<Object?>('$api.cancelRequest', LocalImageApi.pigeonChannelCodec);
  const releaseChannel = BasicMessageChannel<Object?>('$api.releaseHeldImage', LocalImageApi.pigeonChannelCodec);
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  late int releases;

  setUp(() {
    releases = 0;
    messenger.setMockDecodedMessageHandler(releaseChannel, (_) async {
      releases++;
      return <Object?>[null];
    });
  });

  tearDown(() {
    messenger
      ..setMockDecodedMessageHandler(channel, null)
      ..setMockDecodedMessageHandler(cancelChannel, null)
      ..setMockDecodedMessageHandler(releaseChannel, null);
  });

  Map<Object?, Object?> heldReply() {
    final pointer = malloc<Uint8>(8)..asTypedList(8).setAll(0, [255, 0, 0, 255, 0, 0, 255, 255]);
    return <Object?, Object?>{'pointer': pointer.address, 'width': 2, 'height': 1, 'rowBytes': 8, 'held': 1};
  }

  test('releases a held image only after its frame is made', () async {
    messenger.setMockDecodedMessageHandler(channel, (_) async => <Object?>[heldReply()]);
    int? releasesAtFrame;
    final onCreate = ui.Image.onCreate;
    addTearDown(() => ui.Image.onCreate = onCreate);
    ui.Image.onCreate = (image) {
      releasesAtFrame = releases;
      onCreate?.call(image);
    };
    final request = LocalImageRequest(localId: 'asset', size: ui.Size.zero, assetType: AssetType.image);

    final image = (await request.load((_, {getTargetSize}) => throw UnimplementedError()))!;
    addTearDown(image.dispose);
    expect(releasesAtFrame, 0);
    expect(releases, 1);
  });

  test('releases a held image when the load is cancelled', () async {
    final reply = Completer<Object?>();
    messenger
      ..setMockDecodedMessageHandler(channel, (_) => reply.future)
      ..setMockDecodedMessageHandler(cancelChannel, (_) async => const <Object?>[null]);
    final request = LocalImageRequest(localId: 'asset', size: ui.Size.zero, assetType: AssetType.image);
    final load = request.load((_, {getTargetSize}) => throw UnimplementedError());

    request.cancel();
    reply.complete(<Object?>[heldReply()]);

    expect(await load, isNull);
    expect(releases, 1);
  });
}
