import 'dart:async';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/infrastructure/loaders/image_request.dart';
import 'package:immich_mobile/platform/remote_image_api.g.dart';
import 'package:immich_mobile/presentation/widgets/images/image_provider.dart';
import 'package:immich_mobile/presentation/widgets/images/one_frame_multi_image_stream_completer.dart';
import 'package:immich_mobile/presentation/widgets/images/remote_image_provider.dart';

class _Request extends Fake implements ImageRequest {
  _Request(this.image);

  final ui.Image image;

  @override
  Future<ImageInfo?> load(ImageDecoderCallback decode, {double scale = 1.0}) async => ImageInfo(image: image);
}

ImageStreamCompleter _load(ImageProvider key, ui.Image thumbnail, ui.Image original) {
  final loader = ImageLoader(key);
  return OneFramePlaceholderImageStreamCompleter(
    loader.loadRequest(_Request(original), PaintingBinding.instance.instantiateImageCodecWithSize, isFinal: true),
    initialImage: ImageInfo(image: thumbnail),
    onLastListenerRemoved: loader.cancel,
  );
}

void main() {
  const api = 'dev.flutter.pigeon.immich_mobile.RemoteImageApi';
  const requestImage = BasicMessageChannel<Object?>('$api.requestImage', RemoteImageApi.pigeonChannelCodec);
  const cancelRequest = BasicMessageChannel<Object?>('$api.cancelRequest', RemoteImageApi.pigeonChannelCodec);

  testWidgets('a face url that changes while the avatar animates still loads', (tester) async {
    final inFlight = <Object?, Object?>{};
    tester.binding.defaultBinaryMessenger
      ..setMockDecodedMessageHandler<Object?>(requestImage, (message) {
        final [url, id, ...] = message! as List<Object?>;
        inFlight[id] = url;
        return Completer<Object?>().future;
      })
      ..setMockDecodedMessageHandler<Object?>(cancelRequest, (message) async {
        inFlight.remove((message! as List<Object?>).first);
        return const <Object?>[null];
      });
    Widget avatar(String url) => MaterialApp(
      home: CircleAvatar(backgroundImage: RemoteImageProvider(url: url)),
    );

    await tester.pumpWidget(avatar('https://example.test/before'));
    await tester.pumpWidget(avatar('https://example.test/after'));
    await tester.pumpAndSettle();

    expect(inFlight.values, ['https://example.test/after']);
  });

  testWidgets('a cancelled load that fails late keeps the next load of the same image', (tester) async {
    final replies = <Completer<Object?>>[];
    tester.binding.defaultBinaryMessenger
      ..setMockDecodedMessageHandler<Object?>(requestImage, (_) {
        final reply = Completer<Object?>();
        replies.add(reply);
        return reply.future;
      })
      ..setMockDecodedMessageHandler<Object?>(cancelRequest, (_) async => const <Object?>[null]);
    const provider = RemoteImageProvider(url: 'https://example.test/face');
    final listener = ImageStreamListener((_, _) {});

    // Show the image and hide it again before it loads, which cancels the first load
    final first = provider.resolve(ImageConfiguration.empty)..addListener(listener);
    await tester.pump();
    first.removeListener(listener);
    // Showing the same image again has to start a second load
    provider.resolve(ImageConfiguration.empty);
    await tester.pump();
    expect(replies, hasLength(2));
    // The cancelled request only fails now, and that must not throw away the second load
    replies.first.complete(const <Object?>['error', 'late failure', null]);
    await tester.pump();

    expect(PaintingBinding.instance.imageCache.statusForKey(provider).pending, isTrue);
  });

  testWidgets('a finished image over 100 MiB leaves the cache once nothing shows it', (tester) async {
    final cache = PaintingBinding.instance.imageCache;
    const provider = RemoteImageProvider(url: 'https://example.test/big');
    final (thumbnail, original) = (await tester.runAsync(
      () async => (await createTestImage(), await createTestImage(width: 5121, height: 5121)),
    ))!;
    late int shownWidth;
    final listener = ImageStreamListener((image, _) {
      shownWidth = image.image.width;
      image.dispose();
    });

    final stream = cache.putIfAbsent(provider, () => _load(provider, thumbnail, original))!;
    stream.addListener(listener);
    await tester.pump();
    expect(shownWidth, 5121);
    expect(cache.statusForKey(provider).tracked, isTrue);

    stream.removeListener(listener);
    expect(cache.statusForKey(provider).untracked, isTrue);
  });

  testWidgets('a finished image under 100 MiB stays in the cache once nothing shows it', (tester) async {
    final cache = PaintingBinding.instance.imageCache;
    const provider = RemoteImageProvider(url: 'https://example.test/small');
    final (thumbnail, original) = (await tester.runAsync(
      () async => (await createTestImage(), await createTestImage(width: 64, height: 64)),
    ))!;
    late int shownWidth;
    final listener = ImageStreamListener((image, _) {
      shownWidth = image.image.width;
      image.dispose();
    });

    final stream = cache.putIfAbsent(provider, () => _load(provider, thumbnail, original))!;
    stream.addListener(listener);
    await tester.pump();
    expect(shownWidth, 64);

    stream.removeListener(listener);
    expect(cache.statusForKey(provider).tracked, isTrue);
  });

  for (final finished in [true, false]) {
    final state = finished ? 'finished' : 'unfinished';

    testWidgets('an old $state load does not drop the new load of the same image', (tester) async {
      final cache = PaintingBinding.instance.imageCache;
      final provider = RemoteImageProvider(url: 'https://example.test/$state');
      final (thumbnail, original) = (await tester.runAsync(
        () async => (await createTestImage(), await createTestImage(width: 5121, height: 5121)),
      ))!;
      final listener = ImageStreamListener((image, _) => image.dispose());

      final oldStream = cache.putIfAbsent(provider, () => _load(provider, thumbnail.clone(), original.clone()))!;
      oldStream.addListener(listener);
      if (finished) {
        await tester.pump();
      }

      cache.evict(provider);
      cache.putIfAbsent(provider, () => _load(provider, thumbnail, original));
      oldStream.removeListener(listener);

      expect(cache.statusForKey(provider).tracked, isTrue);
    });
  }
}
