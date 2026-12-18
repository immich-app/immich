import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:background_downloader/background_downloader.dart';
import 'package:drift/drift.dart';
import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/io_client.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/domain/models/store.model.dart';
import 'package:immich_mobile/domain/services/store.service.dart';
import 'package:immich_mobile/entities/store.entity.dart';
import 'package:immich_mobile/infrastructure/repositories/store.repository.dart';
import 'package:immich_mobile/repositories/upload.repository.dart';
import 'package:logging/logging.dart';
import 'package:mocktail/mocktail.dart';

class _MockHttpClient extends Mock implements http.Client {}

class _FakeBaseRequest extends Fake implements http.BaseRequest {}

// keeps the FileDownloader singleton off the disk and off the platform channels
class _NoStorage extends Fake implements PersistentStorage {
  @override
  Future<void> initialize() async {}
}

void main() {
  late _MockHttpClient client;
  late UploadRepository sut;
  late File file;

  setUpAll(() async {
    TestWidgetsFlutterBinding.ensureInitialized();
    FileDownloader(persistentStorage: _NoStorage());
    final db = Drift(DatabaseConnection(NativeDatabase.memory(), closeStreamsSynchronously: true));
    await StoreService.init(storeRepository: StoreRepository(db));
    await Store.put(StoreKey.serverEndpoint, 'http://demo.immich.app/api');
    registerFallbackValue(_FakeBaseRequest());
    file = File('${Directory.systemTemp.createTempSync().path}/photo.jpg')..writeAsStringSync('bytes');
  });

  setUp(() {
    client = _MockHttpClient();
    sut = UploadRepository();
  });

  // consumes the body like a real client would, so a reused request would blow up on the second send
  void stubSend(FutureOr<http.StreamedResponse> Function(int attempt) answer) {
    var attempt = 0;
    when(() => client.send(any())).thenAnswer((invocation) async {
      final request = invocation.positionalArguments.single as http.BaseRequest;
      await request.finalize().drain<void>();
      return answer(++attempt);
    });
  }

  http.StreamedResponse response(int status, String body) =>
      http.StreamedResponse(Stream.value(utf8.encode(body)), status);

  http.StreamedResponse responseWithHeaders(int status, Map<String, String> headers, [String body = '']) =>
      http.StreamedResponse(Stream.value(utf8.encode(body)), status, headers: headers);

  Future<UploadResult> upload() => sut.uploadFile(
    file: file,
    originalFileName: 'photo.jpg',
    fields: const {'isFavorite': 'false'},
    cancelToken: null,
    logContext: 'a1',
    httpClient: client,
  );

  test('resends once when the first send dies before a response', () async {
    stubSend((attempt) {
      if (attempt == 1) {
        throw http.ClientException('Broken pipe');
      }
      return response(201, '{"id":"remote-1"}');
    });

    final result = await upload();

    expect(result.isSuccess, isTrue);
    expect(result.remoteAssetId, 'remote-1');
    verify(() => client.send(any())).called(2);
  });

  test('a second transport failure is an error, no third send', () async {
    stubSend((_) => throw http.ClientException('Connection reset'));

    final result = await upload();

    expect(result.isSuccess, isFalse);
    expect(result.isCancelled, isFalse);
    verify(() => client.send(any())).called(2);
  });

  test('a cancelled upload is not resent', () async {
    stubSend((_) => throw http.RequestAbortedException());

    final result = await upload();

    expect(result.isCancelled, isTrue);
    verify(() => client.send(any())).called(1);
  });

  test('a cancel during the resend still counts as cancelled', () async {
    stubSend((attempt) {
      if (attempt == 1) {
        throw http.ClientException('Broken pipe');
      }
      throw http.RequestAbortedException();
    });

    final result = await upload();

    expect(result.isCancelled, isTrue);
    verify(() => client.send(any())).called(2);
  });

  test('a server error response is not resent', () async {
    stubSend((_) => response(500, '{"message":"boom"}'));

    final result = await upload();

    expect(result.statusCode, 500);
    expect(result.errorMessage, 'boom');
    verify(() => client.send(any())).called(1);
  });

  test('a transport failure is logged as the error, not in the message', () async {
    final error = http.ClientException('Failed to connect to /203.0.113.9:2283');
    stubSend((_) => throw error);
    final level = Logger.root.level;
    addTearDown(() => Logger.root.level = level);
    Logger.root.level = Level.ALL;
    final records = <LogRecord>[];
    final subscription = sut.logger.onRecord.listen(records.add);

    final result = await upload();
    await subscription.cancel();

    expect(records.map((r) => r.error), [error, error]);
    expect(records.map((r) => r.message), everyElement(isNot(contains('203.0.113.9'))));
    expect(result.error, error);
  });

  test('large uploads use the resumable endpoint and announced append limit', () async {
    final largeFile = File('${Directory.systemTemp.createTempSync().path}/large.jpg');
    const size = 100 * 1024 * 1024;
    final largeHandle = await largeFile.open(mode: FileMode.write);
    await largeHandle.truncate(size);
    await largeHandle.close();
    addTearDown(() => largeFile.delete());
    final requests = <http.BaseRequest>[];
    final progress = <(int, int)>[];
    var attempt = 0;
    when(() => client.send(any())).thenAnswer((invocation) async {
      final request = invocation.positionalArguments.single as http.BaseRequest;
      requests.add(request);
      await request.finalize().drain<void>();
      return switch (attempt++) {
        0 => responseWithHeaders(200, {'upload-limit': 'max-append-size=33554432, min-append-size=0'}),
        1 => responseWithHeaders(201, {'location': '/api/uploads/upload-1', 'upload-offset': '33554432'}),
        2 => throw http.ClientException('Connection reset'),
        3 => responseWithHeaders(204, {'upload-offset': '33554432'}),
        4 => responseWithHeaders(204, {'upload-offset': '67108864'}),
        5 => responseWithHeaders(204, {'upload-offset': '100663296'}),
        6 => responseWithHeaders(200, {}, '{"id":"remote-large"}'),
        _ => throw StateError('Unexpected request'),
      };
    });

    final result = await sut.uploadFile(
      file: largeFile,
      originalFileName: 'large.jpg',
      fields: const {'isFavorite': 'true', 'duration': '0'},
      cancelToken: null,
      onProgress: (bytes, totalBytes) => progress.add((bytes, totalBytes)),
      logContext: 'large',
      httpClient: client,
    );

    expect(result.remoteAssetId, 'remote-large');
    expect(requests.map((request) => request.method), ['OPTIONS', 'POST', 'PATCH', 'HEAD', 'PATCH', 'PATCH', 'PATCH']);
    expect(requests[1].url.path, '/api/uploads');
    expect(requests[1].headers['x-immich-asset-data'], contains('is-favorite'));
    expect(requests[2].headers['upload-offset'], '33554432');
    expect(requests[4].headers['upload-offset'], '33554432');
    expect(requests[5].headers['upload-offset'], '67108864');
    expect(requests[6].headers['upload-offset'], '100663296');
    expect(progress.last, (size, size));
  });

  test('an outage that also breaks the offset check does not discard the upload', () async {
    final largeFile = File('${Directory.systemTemp.createTempSync().path}/outage.jpg');
    const size = 100 * 1024 * 1024;
    final largeHandle = await largeFile.open(mode: FileMode.write);
    await largeHandle.truncate(size);
    await largeHandle.close();
    addTearDown(() => largeFile.delete());
    final methods = <String>[];
    final progress = <int>[];
    when(() => client.send(any())).thenAnswer((invocation) async {
      final request = invocation.positionalArguments.single as http.BaseRequest;
      expect(request, isNot(isA<http.Request>()), reason: 'a Request body is copied whole into the Java heap');
      methods.add(request.method);
      final sent = await request.finalize().fold<int>(0, (total, data) => total + data.length);
      expect(sent, request.contentLength ?? 0);
      return switch (methods.length) {
        1 => responseWithHeaders(200, {'upload-limit': 'min-size=1'}),
        2 => responseWithHeaders(201, {'location': '/api/uploads/outage'}),
        3 || 4 => throw http.ClientException('Network is unreachable'),
        5 => responseWithHeaders(200, {}, '{"id":"remote-outage"}'),
        _ => throw StateError('Unexpected request'),
      };
    });

    final result = await sut.uploadFile(
      file: largeFile,
      originalFileName: 'outage.jpg',
      fields: const {'isFavorite': 'false'},
      cancelToken: null,
      onProgress: (bytes, _) => progress.add(bytes),
      logContext: 'outage',
      httpClient: client,
    );

    expect(result.remoteAssetId, 'remote-outage');
    expect(methods, ['OPTIONS', 'POST', 'PATCH', 'HEAD', 'PATCH']);
    expect(progress.first, lessThan(1024 * 1024));
    expect(progress.last, size);
  });

  test('a proxy that breaks the first resumable request falls back to multipart', () async {
    final largeFile = File('${Directory.systemTemp.createTempSync().path}/proxy.jpg');
    final largeHandle = await largeFile.open(mode: FileMode.write);
    await largeHandle.truncate(100 * 1024 * 1024);
    await largeHandle.close();
    addTearDown(() => largeFile.delete());
    final metadata = jsonEncode([
      {
        'key': 'mobile-app',
        'value': {'iCloudId': 'icloud/L0/001'},
      },
    ]);

    for (final failure in [() => throw http.ClientException('unexpected end of stream'), () => response(502, '')]) {
      final requests = <http.BaseRequest>[];
      when(() => client.send(any())).thenAnswer((invocation) async {
        final request = invocation.positionalArguments.single as http.BaseRequest;
        requests.add(request);
        await request.finalize().drain<void>();
        return switch ((request.method, request.url.path)) {
          ('OPTIONS', _) => responseWithHeaders(200, {'upload-limit': 'min-size=1'}),
          (_, '/api/uploads') => failure(),
          _ => response(201, '{"id":"classic"}'),
        };
      });

      final result = await sut.uploadFile(
        file: largeFile,
        originalFileName: 'proxy.jpg',
        fields: {'isFavorite': 'false', 'metadata': metadata},
        cancelToken: null,
        logContext: 'proxy',
        httpClient: client,
      );

      expect(result.remoteAssetId, 'classic');
      expect(requests[1].headers['x-immich-asset-data'], contains('i-cloud-id="icloud/L0/001"'));
      expect(requests.last.url.path, '/api/assets');
    }
  });

  test('files that fit in one request use multipart without probing the resumable endpoint', () async {
    final handle = await file.open(mode: FileMode.write);
    await handle.truncate(90 * 1024 * 1024);
    await handle.close();
    final methods = <String>[];
    when(() => client.send(any())).thenAnswer((invocation) async {
      final request = invocation.positionalArguments.single as http.BaseRequest;
      methods.add('${request.method} ${request.url.path}');
      await request.finalize().drain<void>();
      return response(201, '{"id":"single"}');
    });

    final result = await upload();

    expect(result.remoteAssetId, 'single');
    expect(methods, ['POST /api/assets']);
  });

  test('large uploads fall back when the server does not expose resumable uploads', () async {
    final largeFile = File('${Directory.systemTemp.createTempSync().path}/large.jpg');
    final largeHandle = await largeFile.open(mode: FileMode.write);
    await largeHandle.truncate(100 * 1024 * 1024);
    await largeHandle.close();
    addTearDown(() => largeFile.delete());
    var attempt = 0;
    when(() => client.send(any())).thenAnswer((invocation) async {
      final request = invocation.positionalArguments.single as http.BaseRequest;
      await request.finalize().drain<void>();
      return attempt++ == 0 ? responseWithHeaders(404, {}) : response(201, '{"id":"legacy"}');
    });

    final result = await sut.uploadFile(
      file: largeFile,
      originalFileName: 'large.jpg',
      fields: const {'isFavorite': 'false'},
      cancelToken: null,
      logContext: 'large-legacy',
      httpClient: client,
    );

    expect(result.remoteAssetId, 'legacy');
    verify(() => client.send(any())).called(2);
  });

  test('cancelling the initial resumable request does not retry the POST', () async {
    final largeFile = File('${Directory.systemTemp.createTempSync().path}/cancelled-large.jpg');
    final largeHandle = await largeFile.open(mode: FileMode.write);
    await largeHandle.truncate(100 * 1024 * 1024);
    await largeHandle.close();
    addTearDown(() => largeFile.delete());
    final methods = <String>[];
    when(() => client.send(any())).thenAnswer((invocation) async {
      final request = invocation.positionalArguments.single as http.BaseRequest;
      methods.add(request.method);
      await request.finalize().drain<void>();
      if (request.method == 'OPTIONS') {
        return responseWithHeaders(200, {'upload-limit': 'max-append-size=16777216'});
      }
      throw http.RequestAbortedException();
    });

    final result = await sut.uploadFile(
      file: largeFile,
      originalFileName: 'cancelled-large.jpg',
      fields: const {'isFavorite': 'false'},
      cancelToken: null,
      logContext: 'cancelled-large',
      httpClient: client,
    );

    expect(result.isCancelled, isTrue);
    expect(methods, ['OPTIONS', 'POST']);
  });

  test('large server append limits are capped below a 100 MB proxy limit', () async {
    final largeFile = File('${Directory.systemTemp.createTempSync().path}/proxy-limit.jpg');
    const size = 105 * 1024 * 1024;
    final largeHandle = await largeFile.open(mode: FileMode.write);
    await largeHandle.truncate(size);
    await largeHandle.close();
    addTearDown(() => largeFile.delete());
    final requests = <http.BaseRequest>[];
    var attempt = 0;
    when(() => client.send(any())).thenAnswer((invocation) async {
      final request = invocation.positionalArguments.single as http.BaseRequest;
      requests.add(request);
      await request.finalize().drain<void>();
      return switch (attempt++) {
        0 => responseWithHeaders(200, {'upload-limit': 'max-append-size=209715200, min-append-size=1'}),
        1 => responseWithHeaders(201, {'location': '/api/uploads/proxy-1', 'upload-offset': '94371840'}),
        2 => responseWithHeaders(200, {}, '{"id":"remote-proxy"}'),
        _ => throw StateError('Unexpected request'),
      };
    });

    final result = await sut.uploadFile(
      file: largeFile,
      originalFileName: 'proxy-limit.jpg',
      fields: const {'isFavorite': 'false'},
      cancelToken: null,
      logContext: 'proxy-limit',
      httpClient: client,
    );

    expect(result.remoteAssetId, 'remote-proxy');
    expect(requests.map((request) => request.method), ['OPTIONS', 'POST', 'PATCH']);
    expect(requests[1].contentLength, lessThan(100 * 1000 * 1000));
    expect(requests[1].headers['upload-complete'], '?0');
    expect(requests[2].contentLength, lessThan(100 * 1000 * 1000));
    expect(requests[2].headers['upload-complete'], '?1');
  });

  test('a 105 MiB upload succeeds through a real HTTP proxy with a 100 MB limit', () async {
    final largeFile = File('${Directory.systemTemp.createTempSync().path}/real-proxy-limit.jpg');
    const fileSize = 105 * 1024 * 1024;
    final largeHandle = await largeFile.open(mode: FileMode.write);
    await largeHandle.truncate(fileSize);
    await largeHandle.close();
    addTearDown(() => largeFile.delete());

    const proxyLimit = 100 * 1000 * 1000;
    var acceptedRequests = 0;
    var receivedBytes = 0;
    final proxy = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    proxy.listen((request) async {
      final response = request.response;
      if (request.method == 'OPTIONS') {
        response.headers.set('upload-limit', 'max-append-size=209715200, min-append-size=1');
        response.statusCode = HttpStatus.ok;
        await response.close();
        return;
      }

      if (request.contentLength >= proxyLimit) {
        response.statusCode = HttpStatus.requestEntityTooLarge;
        await response.close();
        return;
      }
      acceptedRequests++;

      var bodyLength = 0;
      await for (final data in request) {
        bodyLength += data.length;
      }

      if (request.method == 'POST') {
        receivedBytes = bodyLength;
        response.headers
          ..set('location', '/api/uploads/proxy-asset')
          ..set('upload-offset', '$receivedBytes');
        response.statusCode = HttpStatus.created;
        await response.close();
        return;
      }

      if (request.method == 'PATCH') {
        if (int.parse(request.headers.value('upload-offset')!) != receivedBytes) {
          response.headers.set('upload-offset', '$receivedBytes');
          response.statusCode = HttpStatus.conflict;
          await response.close();
          return;
        }
        receivedBytes += bodyLength;
        if (request.headers.value('upload-complete') == '?1') {
          response.headers.contentType = ContentType.json;
          response.statusCode = HttpStatus.ok;
          response.write('{"id":"proxy-asset"}');
        } else {
          response.headers.set('upload-offset', '$receivedBytes');
          response.statusCode = HttpStatus.noContent;
        }
        await response.close();
        return;
      }

      response.statusCode = HttpStatus.methodNotAllowed;
      await response.close();
    });

    final previousEndpoint = Store.get(StoreKey.serverEndpoint);
    await Store.put(StoreKey.serverEndpoint, 'http://${proxy.address.address}:${proxy.port}/api');
    final testHttpOverrides = HttpOverrides.current;
    HttpOverrides.global = null;
    final httpClient = IOClient(HttpClient());
    HttpOverrides.global = testHttpOverrides;
    addTearDown(() async {
      httpClient.close();
      await proxy.close(force: true);
      await Store.put(StoreKey.serverEndpoint, previousEndpoint);
    });

    final result = await sut.uploadFile(
      file: largeFile,
      originalFileName: 'real-proxy-limit.jpg',
      fields: const {'isFavorite': 'false'},
      cancelToken: null,
      logContext: 'real-proxy-limit',
      httpClient: httpClient,
    );

    expect(result.remoteAssetId, 'proxy-asset');
    expect(acceptedRequests, 2);
    expect(receivedBytes, fileSize);
  });
}
