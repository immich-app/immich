import 'dart:async';
import 'dart:ffi';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:ffi/ffi.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/infrastructure/loaders/image_request.dart';
import 'package:immich_mobile/platform/remote_image_api.g.dart';
import 'package:immich_mobile/presentation/widgets/images/remote_image_provider.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const channel = BasicMessageChannel<Object?>(
    'dev.flutter.pigeon.immich_mobile.RemoteImageApi.requestImage',
    RemoteImageApi.pigeonChannelCodec,
  );
  const cancelChannel = BasicMessageChannel<Object?>(
    'dev.flutter.pigeon.immich_mobile.RemoteImageApi.cancelRequest',
    RemoteImageApi.pigeonChannelCodec,
  );
  const releaseChannel = BasicMessageChannel<Object?>(
    'dev.flutter.pigeon.immich_mobile.RemoteImageApi.releaseHeldImage',
    RemoteImageApi.pigeonChannelCodec,
  );
  late List<Object?> args;
  late int releases;

  setUp(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockDecodedMessageHandler(channel, (
      message,
    ) async {
      args = message! as List<Object?>;
      return <Object?>[null];
    });
    releases = 0;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockDecodedMessageHandler(releaseChannel, (
      _,
    ) async {
      releases++;
      return <Object?>[null];
    });
  });

  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockDecodedMessageHandler(channel, null);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockDecodedMessageHandler(cancelChannel, null);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockDecodedMessageHandler(
      releaseChannel,
      null,
    );
  });

  Map<Object?, Object?> heldReply() {
    final pointer = malloc<Uint8>(8)..asTypedList(8).setAll(0, [255, 0, 0, 255, 0, 0, 255, 255]);
    return <Object?, Object?>{'pointer': pointer.address, 'width': 2, 'height': 1, 'rowBytes': 8, 'held': 1};
  }

  Future<ui.Image> loadEncoded(String path, ui.Size decodeSize) async {
    final bytes = await File(path).readAsBytes();
    final pointer = malloc<Uint8>(bytes.length)..asTypedList(bytes.length).setAll(0, bytes);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockDecodedMessageHandler(channel, (
      message,
    ) async {
      return <Object?>[
        <Object?, Object?>{'pointer': pointer.address, 'length': bytes.length},
      ];
    });
    final request = RemoteImageRequest(uri: 'https://example.test/fallback', decodeSize: decodeSize);

    return (await request.load((_, {getTargetSize}) => throw UnimplementedError()))!.image;
  }

  test('passes the requested decode size to the platform', () async {
    final request = RemoteImageRequest(uri: 'https://example.test/thumbnail', decodeSize: const ui.Size(319.1, 179.1));

    await request.load((_, {getTargetSize}) => throw UnimplementedError());

    expect(args[0], 'https://example.test/thumbnail');
    expect(args[2], isFalse);
    expect(args[3], 320);
    expect(args[4], 180);
  });

  test('leaves requests without a size unbounded', () async {
    final request = RemoteImageRequest(uri: 'https://example.test/thumbnail');

    await request.load((_, {getTargetSize}) => throw UnimplementedError());

    expect(args[3], isNull);
    expect(args[4], isNull);
  });

  test('leaves encoded animation requests unbounded', () async {
    final request = RemoteImageRequest(uri: 'https://example.test/animation', decodeSize: const ui.Size(320, 180));

    await request.loadCodec();

    expect(args[2], isTrue);
    expect(args[3], isNull);
    expect(args[4], isNull);
  });

  test('accepts a decoded image for an animation request', () async {
    final pointer = malloc<Uint8>(8)..asTypedList(8).setAll(0, [255, 0, 0, 255, 0, 0, 255, 255]);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockDecodedMessageHandler(channel, (
      message,
    ) async {
      return <Object?>[
        <Object?, Object?>{'pointer': pointer.address, 'width': 2, 'height': 1, 'rowBytes': 8},
      ];
    });

    final codec = (await RemoteImageRequest(uri: 'https://example.test/animation').loadCodec())!;
    final image = (await codec.getNextFrame()).image;

    expect((image.width, image.height), (2, 1));
    image.dispose();
    codec.dispose();
  });

  test('releases a held image only after its frame is made', () async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockDecodedMessageHandler(
      channel,
      (_) async => <Object?>[heldReply()],
    );
    int? releasesAtFrame;
    final onCreate = ui.Image.onCreate;
    addTearDown(() => ui.Image.onCreate = onCreate);
    ui.Image.onCreate = (image) {
      releasesAtFrame = releases;
      onCreate?.call(image);
    };
    final request = RemoteImageRequest(uri: 'https://example.test/original');

    final image = (await request.load((_, {getTargetSize}) => throw UnimplementedError()))!.image;
    expect(releasesAtFrame, 0);
    expect(releases, 1);
    image.dispose();
  });

  test('releases a held image when the load is cancelled', () async {
    final reply = Completer<Object?>();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
      ..setMockDecodedMessageHandler(channel, (_) => reply.future)
      ..setMockDecodedMessageHandler(cancelChannel, (_) async => const <Object?>[null]);
    final request = RemoteImageRequest(uri: 'https://example.test/original');
    final load = request.load((_, {getTargetSize}) => throw UnimplementedError());

    request.cancel();
    reply.complete(<Object?>[heldReply()]);

    expect(await load, isNull);
    expect(releases, 1);
  });

  test('keeps portrait cover quality in a wide tile', () async {
    final image = await loadEncoded('assets/feature_message/ocr.webp', const ui.Size(963, 642));

    expect(image.width, 963);
    expect(image.height, 1453);
    image.dispose();
  });

  test('preserves cover quality for extreme aspect ratios', () async {
    final image = await loadEncoded('assets/immich-logo-inline-light.png', const ui.Size.square(320));

    expect(image.width, 1311);
    expect(image.height, 320);
    image.dispose();
  });

  test('does not upscale encoded fallback', () async {
    final image = await loadEncoded('assets/feature_message/ocr.webp', const ui.Size.square(2000));

    expect(image.width, 1206);
    expect(image.height, 1819);
    image.dispose();
  });

  test('uses the decode size in the provider cache key', () {
    const small = RemoteImageProvider(url: 'https://example.test/thumbnail', decodeSize: ui.Size.square(160));
    const large = RemoteImageProvider(url: 'https://example.test/thumbnail', decodeSize: ui.Size.square(320));

    expect(small, isNot(large));
  });

  test('shares the cache key when no decode size is set', () {
    // ignore: prefer_const_constructors
    final first = RemoteImageProvider(url: 'https://example.test/thumbnail');
    // ignore: prefer_const_constructors
    final second = RemoteImageProvider(url: 'https://example.test/thumbnail');

    expect(first, second);
    expect(first.hashCode, second.hashCode);
  });
}
