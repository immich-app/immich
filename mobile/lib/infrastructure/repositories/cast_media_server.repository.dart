import 'dart:async';
import 'dart:io';
import 'dart:math';

import 'package:logging/logging.dart';

class CastMediaServer {
  static final _log = Logger('CastMediaServer');
  static final _random = Random.secure();

  HttpServer? _server;
  _PublishedFile? _published;

  Future<Uri> publish(File file, String contentType, String receiverHost) async {
    final token = List.generate(16, (_) => _random.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
    _published = _PublishedFile(file, contentType, '/$token');
    final address = await _addressReachableFrom(receiverHost);
    final server = await _start();
    return Uri(scheme: 'http', host: address, port: server.port, path: token);
  }

  void unpublish() => _published = null;

  Future<void> close() async {
    unpublish();
    final server = _server;
    _server = null;
    await server?.close(force: true);
  }

  Future<HttpServer> _start() async {
    final running = _server;
    if (running != null) {
      return running;
    }
    final server = await HttpServer.bind(InternetAddress.anyIPv4, 0);
    if (_server case final concurrent?) {
      await server.close(force: true);
      return concurrent;
    }
    server.listen((request) => unawaited(_handle(request)));
    return _server = server;
  }

  Future<void> _handle(HttpRequest request) async {
    try {
      await _respond(request);
    } catch (error, stack) {
      _log.fine('Cast device closed the media connection', error, stack);
    }
  }

  Future<void> _respond(HttpRequest request) async {
    final response = request.response;
    final published = _published;
    if (published == null || request.uri.path != published.path) {
      response.statusCode = HttpStatus.notFound;
      await response.close();
      return;
    }

    response.headers
      ..set(HttpHeaders.accessControlAllowOriginHeader, '*')
      ..set(HttpHeaders.accessControlAllowMethodsHeader, 'GET, HEAD, OPTIONS')
      ..set(HttpHeaders.accessControlAllowHeadersHeader, 'Range')
      ..set(HttpHeaders.accessControlExposeHeadersHeader, 'Accept-Ranges, Content-Length, Content-Range')
      ..set('Access-Control-Allow-Private-Network', 'true')
      ..set(HttpHeaders.acceptRangesHeader, 'bytes')
      ..set(HttpHeaders.cacheControlHeader, 'no-store');

    if (request.method == 'OPTIONS') {
      response.statusCode = HttpStatus.noContent;
      await response.close();
      return;
    }
    if (request.method != 'GET' && request.method != 'HEAD') {
      response.statusCode = HttpStatus.methodNotAllowed;
      await response.close();
      return;
    }

    final length = await published.file.length();
    final header = request.headers.value(HttpHeaders.rangeHeader);
    final range = ByteRange.parse(header, length);
    if (range == null) {
      response.statusCode = HttpStatus.requestedRangeNotSatisfiable;
      response.headers.set(HttpHeaders.contentRangeHeader, 'bytes */$length');
      await response.close();
      return;
    }

    if (range.isPartial) {
      response.statusCode = HttpStatus.partialContent;
      response.headers.set(HttpHeaders.contentRangeHeader, 'bytes ${range.start}-${range.end - 1}/$length');
    }
    response.headers.set(HttpHeaders.contentTypeHeader, published.contentType);
    response.contentLength = range.end - range.start;
    if (request.method == 'GET') {
      await response.addStream(published.file.openRead(range.start, range.end));
    }
    await response.close();
  }

  Future<String> _addressReachableFrom(String receiverHost) async {
    final receiver =
        InternetAddress.tryParse(receiverHost) ??
        (await InternetAddress.lookup(receiverHost, type: InternetAddressType.IPv4)).first;
    final interfaces = await NetworkInterface.list(
      type: InternetAddressType.IPv4,
      includeLoopback: receiver.isLoopback,
    );
    final address = closestAddress(receiver, interfaces.expand((interface) => interface.addresses));
    if (address == null) {
      throw StateError('No local network address is available for casting');
    }
    return address.address;
  }
}

InternetAddress? closestAddress(InternetAddress target, Iterable<InternetAddress> candidates) {
  InternetAddress? closest;
  var longestPrefix = -1;
  for (final candidate in candidates) {
    final prefix = _commonPrefixLength(target.rawAddress, candidate.rawAddress);
    if (prefix > longestPrefix) {
      closest = candidate;
      longestPrefix = prefix;
    }
  }
  return closest;
}

int _commonPrefixLength(List<int> first, List<int> second) {
  if (first.length != second.length) {
    return 0;
  }
  var length = 0;
  for (var i = 0; i < first.length; i++) {
    final difference = first[i] ^ second[i];
    if (difference != 0) {
      return length + 8 - difference.bitLength;
    }
    length += 8;
  }
  return length;
}

class ByteRange {
  static final _pattern = RegExp(r'^bytes=(\d*)-(\d*)$');

  final int start;
  final int end;
  final bool isPartial;

  const ByteRange(this.start, this.end, {required this.isPartial});

  static ByteRange? parse(String? header, int length) {
    final match = header == null ? null : _pattern.firstMatch(header.trim());
    final first = int.tryParse(match?.group(1) ?? '');
    final last = int.tryParse(match?.group(2) ?? '');
    if (first == null && last == null) {
      return ByteRange(0, length, isPartial: false);
    }

    final start = first ?? max(0, length - last!);
    final end = first == null || last == null ? length : min(last + 1, length);
    return start < end ? ByteRange(start, end, isPartial: true) : null;
  }
}

class _PublishedFile {
  final File file;
  final String contentType;
  final String path;

  const _PublishedFile(this.file, this.contentType, this.path);
}
