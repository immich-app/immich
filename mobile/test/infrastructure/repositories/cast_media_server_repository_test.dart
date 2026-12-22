import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/infrastructure/repositories/cast_media_server.repository.dart';

void main() {
  late Directory directory;
  late File video;
  late CastMediaServer server;
  late HttpClient client;

  setUp(() async {
    directory = await Directory.systemTemp.createTemp('cast_media_server');
    video = File('${directory.path}/video.mp4');
    await video.writeAsBytes(List.generate(1000, (index) => index % 256));
    server = CastMediaServer();
    client = HttpClient();
  });

  tearDown(() async {
    client.close(force: true);
    await server.close();
    await directory.delete(recursive: true);
  });

  Future<(HttpClientResponse, List<int>)> request(Uri uri, {String method = 'GET', String? range}) async {
    final request = await client.openUrl(method, uri);
    if (range != null) {
      request.headers.set(HttpHeaders.rangeHeader, range);
    }
    final response = await request.close();
    return (response, await response.expand((bytes) => bytes).toList());
  }

  test('serves the published file with its content type', () async {
    final uri = await server.publish(video, 'video/mp4', '127.0.0.1');
    final (response, body) = await request(uri);

    expect(uri.host, '127.0.0.1');
    expect(response.statusCode, HttpStatus.ok);
    expect(response.headers.value(HttpHeaders.contentTypeHeader), 'video/mp4');
    expect(response.headers.value(HttpHeaders.accessControlAllowOriginHeader), '*');
    expect(body, await video.readAsBytes());
  });

  test('supports seeking with byte ranges', () async {
    final uri = await server.publish(video, 'video/mp4', '127.0.0.1');
    final bytes = await video.readAsBytes();

    for (final (range, start, end) in [
      ('bytes=0-1', 0, 2),
      ('bytes=990-', 990, 1000),
      ('bytes=-5', 995, 1000),
      ('bytes=998-5000', 998, 1000),
    ]) {
      final (response, body) = await request(uri, range: range);
      expect(response.statusCode, HttpStatus.partialContent, reason: range);
      expect(response.headers.value(HttpHeaders.contentRangeHeader), 'bytes $start-${end - 1}/1000');
      expect(body, bytes.sublist(start, end), reason: range);
    }

    final (invalid, _) = await request(uri, range: 'bytes=1000-');
    expect(invalid.statusCode, HttpStatus.requestedRangeNotSatisfiable);
  });

  test('answers HEAD and preflight requests without a body', () async {
    final uri = await server.publish(video, 'video/mp4', '127.0.0.1');

    final (head, headBody) = await request(uri, method: 'HEAD');
    expect(head.statusCode, HttpStatus.ok);
    expect(head.contentLength, 1000);
    expect(headBody, isEmpty);

    final (preflight, _) = await request(uri, method: 'OPTIONS');
    expect(preflight.statusCode, HttpStatus.noContent);
  });

  test('exposes only the latest published file', () async {
    final first = await server.publish(video, 'video/mp4', '127.0.0.1');
    final second = await server.publish(video, 'video/mp4', '127.0.0.1');

    expect((await request(first)).$1.statusCode, HttpStatus.notFound);
    expect((await request(second)).$1.statusCode, HttpStatus.ok);
    expect((await request(second.replace(path: '/'))).$1.statusCode, HttpStatus.notFound);

    server.unpublish();
    expect((await request(second)).$1.statusCode, HttpStatus.notFound);

    await server.close();
    await expectLater(request(second), throwsA(isA<IOException>()));
  });

  test('picks the address that shares a subnet with the receiver', () {
    final candidates = ['10.8.0.2', '192.168.1.20', '192.168.86.31'].map(InternetAddress.new).toList();

    expect(closestAddress(InternetAddress('192.168.86.12'), candidates)?.address, '192.168.86.31');
    expect(closestAddress(InternetAddress('192.168.1.9'), candidates)?.address, '192.168.1.20');
    expect(closestAddress(InternetAddress('192.168.1.9'), []), isNull);
  });
}
