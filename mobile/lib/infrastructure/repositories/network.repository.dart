import 'dart:ffi';
import 'dart:io';

import 'package:cupertino_http/cupertino_http.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:immich_mobile/infrastructure/repositories/io_web_socket.dart';
import 'package:immich_mobile/providers/infrastructure/platform.provider.dart';
import 'package:immich_mobile/utils/debug_print.dart';
import 'package:ok_http/ok_http.dart';
import 'package:web_socket/web_socket.dart';

class NetworkRepository {
  static http.Client? _client;
  static Pointer<Void>? _clientPointer;

  static Future<void> init() async {
    final clientPointer = Pointer<Void>.fromAddress(await networkApi.getClientPointer());
    if (clientPointer == _clientPointer) {
      return;
    }
    _clientPointer = clientPointer;
    _client?.close();
    if (Platform.isIOS) {
      final session = URLSession.fromRawPointer(clientPointer.cast());
      _client = CupertinoClient.fromSharedSession(session);
    } else {
      _client = OkHttpClient.fromJniGlobalRef(
        clientPointer,
        configuration: const OkHttpClientConfiguration(
          connectTimeout: Duration(seconds: 30),
          readTimeout: Duration(seconds: 60),
          writeTimeout: Duration(seconds: 60),
        ),
      );
    }
  }

  static Future<void> setHeaders(Map<String, String> headers, List<String> serverUrls, {String? token}) async {
    await networkApi.setRequestHeaders(headers, serverUrls, token);
    if (Platform.isIOS) {
      await init();
    }
  }

  /// The dart:io WebSocket attempt connects through this client. The connection
  /// timeout bounds opening the TCP/TLS connection, so the fallback below can run
  /// before socket.io's 20 second connect timeout; waiting for the upgrade
  /// response is still bounded by socket.io's timeout.
  static final HttpClient _socketClient = HttpClient()
    // The native client's headers (including User-Agent) are applied per
    // request; stop HttpClient from adding its own Dart/... User-Agent too.
    ..userAgent = null
    ..connectionTimeout = const Duration(seconds: 8);

  /// Opens the WebSocket used by socket.io. [headers] are added to the dart:io
  /// handshake; the iOS and OkHttp connectors do not take caller headers.
  static Future<WebSocket> createWebSocket(Uri uri, {Map<String, String>? headers, Iterable<String>? protocols}) async {
    if (Platform.isIOS) {
      final session = URLSession.fromRawPointer(_clientPointer!.cast());
      return CupertinoWebSocket.connectWithSession(session, uri, protocols: protocols);
    }
    if (await networkApi.hasCertificate()) {
      // The app's client certificate is held by the native OkHttp client and is
      // not exposed to dart:io. Keep mTLS installs there.
      return OkHttpWebSocket.connectFromJniGlobalRef(_clientPointer!, uri, protocols: protocols);
    }
    // Cronet has no WebSocket API, so an OkHttp socket goes through the
    // platform Conscrypt provider, whose group list depends on the device's
    // system updates. dart:io ships BoringSSL, which negotiates
    // X25519MLKEM768 today; use it unless a client certificate is installed.
    final authHeaders = await networkApi.requestAuthHeaders(_httpEquivalent(uri).toString());
    try {
      return await connectIoWebSocket(
        uri,
        headers: {...authHeaders, ...?headers},
        protocols: protocols,
        customClient: _socketClient,
      );
    } on IOException catch (error) {
      // Fall back to the native client on any failure before the socket is
      // open: it trusts user-installed CAs (dart:io does not; the handshake
      // fails with HandshakeException), uses the Android system HTTP proxy
      // (dart:io does not), and may succeed where dart:io sees a non-101
      // upgrade response. The fallback uses a classical key exchange.
      dPrint(() => 'WebSocket: dart:io failed for ${uri.host}; using native client (${error.runtimeType})');
      return OkHttpWebSocket.connectFromJniGlobalRef(_clientPointer!, uri, protocols: protocols);
    }
  }

  /// The native header/cookie lookup goes through OkHttp's `HttpUrl`, which
  /// rejects the `ws`/`wss` schemes, so ask for the equivalent http(s) URL.
  static Uri _httpEquivalent(Uri uri) => switch (uri.scheme) {
    'wss' => uri.replace(scheme: 'https'),
    'ws' => uri.replace(scheme: 'http'),
    _ => uri,
  };

  /// Returns a shared HTTP client that uses native SSL configuration.
  ///
  /// On iOS: Uses SharedURLSessionManager's URLSession.
  /// On Android: Uses SharedHttpClientManager's OkHttpClient.
  ///
  /// Must call [init] before using this method.
  static http.Client get client => _client!;

  @visibleForTesting
  static set client(http.Client client) => _client = client;
}
