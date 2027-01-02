import 'dart:async';
import 'dart:convert';
import 'dart:io' as io;
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/infrastructure/repositories/io_web_socket.dart';
import 'package:web_socket/web_socket.dart';

const _webSocketGuid = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

// Self-signed EC P-256 certificate for 127.0.0.1, valid until 2036.
// Used only by the loopback TLS tests below.
const _testCertificate = '''-----BEGIN CERTIFICATE-----
MIIBeDCCAR6gAwIBAgIULjwjSUTSjT4Bir6T1vvI6USVBcgwCgYIKoZIzj0EAwIw
FDESMBAGA1UEAwwJbG9jYWxob3N0MB4XDTI3MDEwMjAzMTMxMFoXDTM2MTIzMDAz
MTMxMFowFDESMBAGA1UEAwwJbG9jYWxob3N0MFkwEwYHKoZIzj0CAQYIKoZIzj0D
AQcDQgAEDsYLXtmcM8+O//scinjOXN/4YWbUa7xuDF3ZBLBhINNR5IxsKlEygisd
5VzjcWdDxoIl0prUzZXM6CIGWZmu2qNOMEwwHQYDVR0OBBYEFDKUYwpiIJfZSy27
o2Th2Om4pW7cMA8GA1UdEwEB/wQFMAMBAf8wGgYDVR0RBBMwEYIJbG9jYWxob3N0
hwR/AAABMAoGCCqGSM49BAMCA0gAMEUCIANS9FrELEL/uCwRQYJJ9GFFInk7jPoB
xX73cVRaESHgAiEAji0UZ3pLWr2hM1uh4sjYgKDgRTKtt3euI0PqE2KKwsA=
-----END CERTIFICATE-----
''';

const _testPrivateKey = '''-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgCqHCBo8DbJrW90EN
SV3sZlCucXKwOHUM/rkn9ORuXaWhRANCAAQOxgte2Zwzz47/+xyKeM5c3/hhZtRr
vG4MXdkEsGEg01HkjGwqUTKCKx3lXONxZ0PGgiXSmtTNlczoIgZZma7a
-----END PRIVATE KEY-----
''';

class _SingleUseProtocols extends Iterable<String> {
  bool _used = false;

  @override
  Iterator<String> get iterator {
    if (_used) {
      throw StateError('protocols iterated more than once');
    }
    _used = true;
    return const ['chat', 'other'].iterator;
  }
}

void main() {
  group(connectIoWebSocket, () {
    late io.HttpServer server;
    late io.HttpServer secureServer;
    late Uri baseUri;
    late Uri secureBaseUri;
    late List<io.HttpHeaders> receivedHeaders;

    setUp(() async {
      receivedHeaders = [];
      server = await io.HttpServer.bind(io.InternetAddress.loopbackIPv4, 0);
      Future<void> handle(io.HttpRequest request) async {
        receivedHeaders.add(request.headers);
        switch (request.uri.path) {
          case '/echo':
            final socket = await io.WebSocketTransformer.upgrade(request);
            await for (final data in socket) {
              socket.add(data);
            }
            await socket.close();
          case '/proto':
            final socket = await io.WebSocketTransformer.upgrade(
              request,
              protocolSelector: (List<String> protocols) => protocols.first,
            );
            await for (final data in socket) {
              socket.add(data);
            }
            await socket.close();
          case '/proto-mismatch':
            final key = request.headers.value('sec-websocket-key')!;
            final accept = base64.encode(sha1.convert(utf8.encode('$key$_webSocketGuid')).bytes);
            request.response
              ..statusCode = io.HttpStatus.switchingProtocols
              ..headers.set(io.HttpHeaders.connectionHeader, 'Upgrade')
              ..headers.set(io.HttpHeaders.upgradeHeader, 'websocket')
              ..headers.set('Sec-WebSocket-Accept', accept)
              ..headers.set('Sec-WebSocket-Protocol', 'other');
            final socket = await request.response.detachSocket();
            final firstFrame = Completer<void>();
            socket.listen((_) {
              if (!firstFrame.isCompleted) {
                firstFrame.complete();
              }
            });
            await firstFrame.future;
            socket.add(const [0x88, 0x02, 0x03, 0xe8]);
            await socket.flush();
            await socket.close();
          case '/close':
            final socket = await io.WebSocketTransformer.upgrade(request);
            unawaited(socket.close(4000, 'bye'));
          default:
            request.response.statusCode = io.HttpStatus.notFound;
            await request.response.close();
        }
      }

      server = await io.HttpServer.bind(io.InternetAddress.loopbackIPv4, 0);
      server.listen(
        handle,
        onError: (Object error, StackTrace stack) {
          // Expected when a client rejects the self-signed test certificate.
        },
      );
      final context = io.SecurityContext()
        ..useCertificateChainBytes(utf8.encode(_testCertificate))
        ..usePrivateKeyBytes(utf8.encode(_testPrivateKey));
      secureServer = await io.HttpServer.bindSecure(io.InternetAddress.loopbackIPv4, 0, context);
      secureServer.listen(
        handle,
        onError: (Object error, StackTrace stack) {
          // Expected when a client rejects the self-signed test certificate.
        },
      );
      baseUri = Uri.parse('ws://127.0.0.1:${server.port}');
      secureBaseUri = Uri.parse('wss://127.0.0.1:${secureServer.port}');
    });

    tearDown(() async {
      await server.close(force: true);
      await secureServer.close(force: true);
    });

    test('sends request headers and forwards text and binary data', () async {
      final socket = await connectIoWebSocket(
        baseUri.replace(path: '/echo'),
        headers: {'Cookie': 'session=abc', 'X-Test': 'one'},
      );
      final events = StreamIterator<WebSocketEvent>(socket.events);

      socket.sendText('hello');
      expect(await events.moveNext(), isTrue);
      expect(events.current, TextDataReceived('hello'));

      socket.sendBytes(Uint8List.fromList([1, 2, 3]));
      expect(await events.moveNext(), isTrue);
      expect(events.current, BinaryDataReceived(Uint8List.fromList([1, 2, 3])));

      final headers = receivedHeaders.single;
      expect(headers.value(io.HttpHeaders.cookieHeader), 'session=abc');
      expect(headers.value('x-test'), 'one');

      await socket.close();
      await events.cancel();
    });

    test('delivers the close code and reason sent by the peer', () async {
      final socket = await connectIoWebSocket(baseUri.replace(path: '/close'));
      final events = StreamIterator<WebSocketEvent>(socket.events);

      expect(await events.moveNext(), isTrue);
      expect(events.current, CloseReceived(4000, 'bye'));
      expect(await events.moveNext(), isFalse);
      await events.cancel();
    });

    test('negotiates a requested subprotocol', () async {
      final socket = await connectIoWebSocket(baseUri.replace(path: '/proto'), protocols: ['chat', 'other']);

      expect(socket.protocol, 'chat');
      await socket.close();
    });

    test('rejects a subprotocol the client did not offer', () async {
      await expectLater(
        connectIoWebSocket(baseUri.replace(path: '/proto-mismatch'), protocols: ['chat']),
        throwsA(isA<WebSocketException>()),
      );
    });

    test('propagates upgrade failures as dart:io exceptions', () async {
      await expectLater(connectIoWebSocket(baseUri.replace(path: '/reject')), throwsA(isA<io.WebSocketException>()));
    });

    test('does not add a Dart User-Agent when a custom client is supplied', () async {
      final client = io.HttpClient()..userAgent = null;
      addTearDown(() => client.close());
      final socket = await connectIoWebSocket(
        baseUri.replace(path: '/echo'),
        headers: {'X-Test': 'ua'},
        customClient: client,
      );
      final events = StreamIterator<WebSocketEvent>(socket.events);

      socket.sendText('hello');
      expect(await events.moveNext(), isTrue);
      expect(receivedHeaders.single.value(io.HttpHeaders.userAgentHeader), isNull);
      expect(receivedHeaders.single.value('x-test'), 'ua');

      await socket.close();
      await events.cancel();
    });

    test('uses TLS for wss and forwards headers and data', () async {
      final client = io.HttpClient()
        ..badCertificateCallback = (io.X509Certificate certificate, String host, int port) => true;
      addTearDown(() => client.close());
      final socket = await connectIoWebSocket(
        secureBaseUri.replace(path: '/echo'),
        headers: {'Cookie': 'session=secure', 'X-Test': 'tls'},
        customClient: client,
      );
      final events = StreamIterator<WebSocketEvent>(socket.events);

      socket.sendText('hello over tls');
      expect(await events.moveNext(), isTrue);
      expect(events.current, TextDataReceived('hello over tls'));

      socket.sendBytes(Uint8List.fromList([4, 5, 6]));
      expect(await events.moveNext(), isTrue);
      expect(events.current, BinaryDataReceived(Uint8List.fromList([4, 5, 6])));

      final headers = receivedHeaders.single;
      expect(headers.value(io.HttpHeaders.cookieHeader), 'session=secure');
      expect(headers.value('x-test'), 'tls');

      await socket.close();
      await events.cancel();
    });

    test('reports an untrusted server certificate as a HandshakeException', () async {
      final client = io.HttpClient();
      addTearDown(() => client.close());

      try {
        await connectIoWebSocket(secureBaseUri.replace(path: '/echo'), customClient: client);
        fail('expected an untrusted certificate to fail the handshake');
      } on io.HandshakeException catch (error) {
        expect(error, isA<io.IOException>());
      }
    });

    test('accepts a single-use protocols iterable', () async {
      final socket = await connectIoWebSocket(baseUri.replace(path: '/proto'), protocols: _SingleUseProtocols());

      expect(socket.protocol, 'chat');
      await socket.close();
    });

    test('rejects non-websocket schemes', () async {
      await expectLater(connectIoWebSocket(Uri.parse('http://127.0.0.1/socket')), throwsArgumentError);
    });
  });
}
