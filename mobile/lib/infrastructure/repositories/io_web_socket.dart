// Copyright 2024, the Dart project authors.
//
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions are
// met:
//
//     * Redistributions of source code must retain the above copyright
//       notice, this list of conditions and the following disclaimer.
//     * Redistributions in binary form must reproduce the above
//       copyright notice, this list of conditions and the following
//       disclaimer in the documentation and/or other materials provided
//       with the distribution.
//     * Neither the name of Google LLC nor the names of its
//       contributors may be used to endorse or promote products derived
//       from this software without specific prior written permission.
//
// THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
// "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
// LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
// A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
// OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
// SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
// LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
// DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
// THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
// (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
// OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
//
// This file is based on package:web_socket's dart:io connector
// (lib/src/io_web_socket.dart). It adds support for request headers and a
// caller-supplied HttpClient.

import 'dart:io' as io;

import 'package:web_socket/io_web_socket.dart';
import 'package:web_socket/web_socket.dart';

/// Opens a `dart:io` WebSocket, attaching the headers the native client would
/// have added.
///
/// `dart:io` ships its own BoringSSL build, which offers X25519MLKEM768, so the
/// socket gets the same key exchange independently of the platform provider.
/// The subprotocol returned by the peer is validated here because dart:io does
/// not do it (https://github.com/dart-lang/sdk/issues/55106).
///
/// TLS, socket and upgrade failures before the socket is open are left as
/// dart:io exceptions, which implement `IOException`, so the caller can fall
/// back to the native client. A peer-selected subprotocol that was not offered
/// is reported as a [WebSocketException] after closing with a protocol error.
Future<WebSocket> connectIoWebSocket(
  Uri uri, {
  Map<String, String>? headers,
  Iterable<String>? protocols,
  io.HttpClient? customClient,
}) async {
  if (!uri.isScheme('ws') && !uri.isScheme('wss')) {
    throw ArgumentError.value(uri, 'uri', 'only ws: and wss: schemes are supported');
  }
  final protocolList = protocols?.toList();
  final socket = await io.WebSocket.connect(
    uri.toString(),
    headers: headers,
    protocols: protocolList,
    customClient: customClient,
  );
  if (socket.protocol != null && !(protocolList ?? const []).contains(socket.protocol)) {
    // dart:io WebSocket does not correctly validate the returned protocol.
    // See https://github.com/dart-lang/sdk/issues/55106
    await socket.close(1002); // protocol error
    throw WebSocketException('unexpected protocol selected by peer: ${socket.protocol}');
  }
  return IOWebSocket.fromWebSocket(socket);
}
