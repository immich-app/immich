import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;

import 'package:background_downloader/background_downloader.dart' hide Request;
import 'package:crypto/crypto.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:http/http.dart';
import 'package:immich_mobile/constants/constants.dart';
import 'package:immich_mobile/domain/models/store.model.dart';
import 'package:immich_mobile/entities/store.entity.dart';
import 'package:immich_mobile/infrastructure/repositories/network.repository.dart';
import 'package:logging/logging.dart';

final uploadRepositoryProvider = Provider((ref) => UploadRepository());

class UploadRepository {
  static const int _maxRequestSize = 90 * 1024 * 1024;
  static const int _maxNetworkFailures = 6;
  final Logger logger = Logger('UploadRepository');
  void Function(TaskStatusUpdate)? onUploadStatus;
  void Function(TaskProgressUpdate)? onTaskProgress;

  UploadRepository() {
    FileDownloader().registerCallbacks(
      group: kBackupGroup,
      taskStatusCallback: (update) => onUploadStatus?.call(update),
      taskProgressCallback: (update) => onTaskProgress?.call(update),
    );
    FileDownloader().registerCallbacks(
      group: kBackupLivePhotoGroup,
      taskStatusCallback: (update) => onUploadStatus?.call(update),
      taskProgressCallback: (update) => onTaskProgress?.call(update),
    );
    FileDownloader().registerCallbacks(
      group: kManualUploadGroup,
      taskStatusCallback: (update) => onUploadStatus?.call(update),
      taskProgressCallback: (update) => onTaskProgress?.call(update),
    );
  }

  Future<List<bool>> enqueueBackgroundAll(List<UploadTask> tasks) {
    return FileDownloader().enqueueAll(tasks);
  }

  Future<void> deleteDatabaseRecords(String group) {
    return FileDownloader().database.deleteAllRecords(group: group);
  }

  Future<int> reset(String group) {
    return FileDownloader().reset(group: group);
  }

  /// Get a list of tasks that are ENQUEUED or RUNNING
  Future<List<Task>> getActiveTasks(String group) {
    return FileDownloader().allTasks(group: group);
  }

  Future<void> start() {
    return FileDownloader().start();
  }

  Future<UploadResult> uploadFile({
    required File file,
    required String originalFileName,
    required Map<String, String> fields,
    required Completer<void>? cancelToken,
    void Function(int bytes, int totalBytes)? onProgress,
    required String logContext,
    Client? httpClient,
  }) async {
    final String savedEndpoint = Store.get(StoreKey.serverEndpoint);
    final size = await file.length();
    if (size > _maxRequestSize) {
      try {
        return await _uploadResumable(
          file: file,
          endpoint: savedEndpoint,
          originalFileName: originalFileName,
          fields: fields,
          cancelToken: cancelToken,
          onProgress: onProgress,
          logContext: logContext,
          client: httpClient ?? NetworkRepository.client,
        );
      } on _UnsupportedResumableUpload {
        logger.info('Resumable uploads are unavailable; using multipart for $logContext');
      } on RequestAbortedException {
        return UploadResult.cancelled();
      } catch (error, stackTrace) {
        logger.warning('Resumable upload $logContext failed', error, stackTrace);
        return UploadResult(isSuccess: false, isCancelled: false, errorMessage: error.toString(), error: error);
      }
    }

    ProgressMultipartRequest buildRequest() {
      final request = ProgressMultipartRequest(
        'POST',
        Uri.parse('$savedEndpoint/assets'),
        abortTrigger: cancelToken?.future,
        onProgress: onProgress,
      );
      request.fields.addAll(fields);
      request.files.add(MultipartFile("assetData", file.openRead(), file.lengthSync(), filename: originalFileName));
      return request;
    }

    try {
      final client = httpClient ?? NetworkRepository.client;
      StreamedResponse response;
      try {
        response = await client.send(buildRequest());
      } on RequestAbortedException {
        rethrow;
      } on ClientException catch (error) {
        logger.warning("Upload $logContext failed before a response, resending once", error);
        response = await client.send(buildRequest());
      }

      final responseBodyString = await response.stream.bytesToString();

      if (![200, 201].contains(response.statusCode)) {
        String? errorMessage;

        if (response.statusCode == 413) {
          errorMessage = 'Error(413) File is too large to upload';
          return UploadResult.error(statusCode: response.statusCode, errorMessage: errorMessage);
        }

        try {
          final error = jsonDecode(responseBodyString);
          errorMessage = error['message'] ?? error['error'];
        } catch (_) {
          errorMessage = responseBodyString.isNotEmpty
              ? responseBodyString
              : 'Upload failed with status ${response.statusCode}';
        }

        return UploadResult.error(statusCode: response.statusCode, errorMessage: errorMessage);
      }

      try {
        final responseBody = jsonDecode(responseBodyString);
        return UploadResult.success(remoteAssetId: responseBody['id'] as String);
      } catch (e) {
        return UploadResult.error(errorMessage: 'Failed to parse server response');
      }
    } on RequestAbortedException {
      logger.warning("Upload $logContext was cancelled");
      return UploadResult.cancelled();
    } catch (error, stackTrace) {
      logger.warning("Error uploading $logContext", error, stackTrace);
      return UploadResult(isSuccess: false, isCancelled: false, errorMessage: error.toString(), error: error);
    }
  }

  Future<UploadResult> _uploadResumable({
    required File file,
    required String endpoint,
    required String originalFileName,
    required Map<String, String> fields,
    required Completer<void>? cancelToken,
    required void Function(int, int)? onProgress,
    required String logContext,
    required Client client,
  }) async {
    final size = await file.length();
    final digest = await sha1.bind(file.openRead()).first;
    final options = await client.send(
      FileRangeRequest('OPTIONS', Uri.parse('$endpoint/uploads'), abortTrigger: cancelToken?.future),
    );
    final limit = options.headers['upload-limit'];
    if ([404, 405, 501].contains(options.statusCode) || (options.statusCode == 200 && limit == null)) {
      throw const _UnsupportedResumableUpload();
    }
    if (options.statusCode != 200 || limit == null) {
      return UploadResult.error(
        statusCode: options.statusCode,
        errorMessage: 'Failed to detect resumable upload support',
      );
    }
    final maxAppend = RegExp(r'max-append-size=(\d+)').firstMatch(limit);
    final minAppend = RegExp(r'min-append-size=(\d+)').firstMatch(limit);
    final maxSize = RegExp(r'max-size=(\d+)').firstMatch(limit);
    final serverMaxAppendSize = maxAppend == null ? _maxRequestSize : int.parse(maxAppend.group(1)!);
    final chunkSize = math.min(serverMaxAppendSize, _maxRequestSize);
    final minChunkSize = minAppend == null ? 0 : int.parse(minAppend.group(1)!);
    if (maxSize != null && size > int.parse(maxSize.group(1)!)) {
      return UploadResult.error(statusCode: 413, errorMessage: 'File exceeds the server upload limit');
    }
    if (chunkSize <= 0) {
      return UploadResult.error(errorMessage: 'Server returned invalid upload limits');
    }
    if (minChunkSize > chunkSize) {
      return UploadResult.error(errorMessage: 'Server minimum append size exceeds the safe request limit');
    }
    final metadata = <String, String>{'original-file-name': originalFileName};
    final mobileMetadata = jsonDecode(fields['metadata'] ?? '[]') as List;
    final iCloudId = mobileMetadata.map((item) => item['value']['iCloudId'] as String?).nonNulls.firstOrNull;
    if (iCloudId != null) {
      metadata['i-cloud-id'] = iCloudId;
    }
    for (final entry in fields.entries) {
      if (entry.key == 'duration' || entry.key == 'metadata') {
        continue;
      }
      final key = entry.key.replaceAllMapped(RegExp(r'[A-Z]'), (m) => '-${m[0]!.toLowerCase()}');
      metadata[key] = entry.value;
    }
    final assetData = metadata.entries
        .map((entry) {
          if (entry.key == 'is-favorite') {
            return entry.value == 'true' ? entry.key : '${entry.key}=?0';
          }
          if (entry.key == 'visibility') {
            return '${entry.key}=${entry.value.split('.').last}';
          }
          if (entry.value.codeUnits.any((unit) => unit > 0x7e)) {
            final encoded = utf8.encode(entry.value).map((byte) => '%${byte.toRadixString(16).padLeft(2, '0')}').join();
            return '${entry.key}=%"$encoded"';
          }
          final value = entry.value.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
          return '${entry.key}="$value"';
        })
        .join(', ');
    final location = Uri.parse('$endpoint/uploads');
    final firstEnd = _nextChunkEnd(0, size, chunkSize, minChunkSize);
    void Function(int)? progressFrom(int offset) =>
        onProgress == null ? null : (bytes) => onProgress(offset + bytes, size);
    FileRangeRequest buildStartRequest() =>
        FileRangeRequest(
            'POST',
            location,
            file: file,
            end: firstEnd,
            abortTrigger: cancelToken?.future,
            onProgress: progressFrom(0),
          )
          ..headers.addAll({
            'content-type': 'application/offset+octet-stream',
            'upload-length': '$size',
            'upload-complete': firstEnd == size ? '?1' : '?0',
            'upload-draft-interop-version': '11',
            'x-immich-asset-data': assetData,
            'repr-digest': 'sha=:${base64.encode(digest.bytes)}:',
          });
    StreamedResponse started;
    try {
      started = await client.send(buildStartRequest());
    } on RequestAbortedException {
      rethrow;
    } on ClientException catch (error) {
      logger.warning('Initial upload request $logContext failed; restarting its first chunk', error);
      try {
        started = await client.send(buildStartRequest());
      } on RequestAbortedException {
        rethrow;
      } on ClientException {
        throw const _UnsupportedResumableUpload();
      }
    }
    if (started.statusCode >= 500) {
      throw const _UnsupportedResumableUpload();
    }
    if (started.statusCode == 200) {
      onProgress?.call(size, size);
      return await _parseUploadResponse(started);
    }
    if (started.statusCode != 201) {
      return UploadResult.error(statusCode: started.statusCode, errorMessage: 'Resumable upload could not be started');
    }
    final resource = started.headers['location'];
    if (resource == null) {
      return UploadResult.error(errorMessage: 'Missing upload location');
    }
    var offset = int.tryParse(started.headers['upload-offset'] ?? '') ?? firstEnd;
    var networkRetries = 0;
    var uploadCompleted = false;
    onProgress?.call(offset, size);
    while (offset < size) {
      if (cancelToken?.isCompleted ?? false) {
        return UploadResult.cancelled();
      }
      while (true) {
        final end = _nextChunkEnd(offset, size, chunkSize, minChunkSize);
        final request =
            FileRangeRequest(
                'PATCH',
                location.resolve(resource),
                file: file,
                start: offset,
                end: end,
                abortTrigger: cancelToken?.future,
                onProgress: progressFrom(offset),
              )
              ..headers.addAll({
                'content-type': 'application/partial-upload',
                'upload-offset': '$offset',
                'upload-complete': end == size ? '?1' : '?0',
              });
        try {
          final response = await client.send(request);
          if (response.statusCode == 200) {
            onProgress?.call(size, size);
            return await _parseUploadResponse(response);
          }
          if (response.statusCode == 204) {
            final confirmedOffset = int.parse(response.headers['upload-offset'] ?? '$end');
            if (confirmedOffset <= offset || confirmedOffset > size) {
              return UploadResult.error(
                statusCode: response.statusCode,
                errorMessage: 'Server returned an invalid upload offset',
              );
            }
            offset = confirmedOffset;
            networkRetries = 0;
            break;
          }
          if (response.statusCode == 409) {
            final confirmedOffset = int.parse(response.headers['upload-offset']!);
            if (confirmedOffset < 0 || confirmedOffset > size) {
              return UploadResult.error(
                statusCode: response.statusCode,
                errorMessage: 'Server returned an invalid upload offset',
              );
            }
            if (confirmedOffset == offset) {
              if (++networkRetries >= 3) {
                return UploadResult.error(
                  statusCode: response.statusCode,
                  errorMessage: 'Upload offset did not advance',
                );
              }
            } else {
              networkRetries = 0;
            }
            offset = confirmedOffset;
            break;
          }
          return UploadResult.error(statusCode: response.statusCode, errorMessage: 'Resumable upload failed');
        } on RequestAbortedException {
          return UploadResult.cancelled();
        } on ClientException catch (error) {
          if (++networkRetries >= _maxNetworkFailures) {
            rethrow;
          }
          logger.warning('Chunk upload $logContext failed; checking server offset', error);
          await Future<void>.delayed(Duration(seconds: 2 * networkRetries));
          final StreamedResponse status;
          try {
            status = await client.send(
              FileRangeRequest('HEAD', location.resolve(resource), abortTrigger: cancelToken?.future),
            );
          } on RequestAbortedException {
            return UploadResult.cancelled();
          } on ClientException {
            break;
          }
          if (status.statusCode != 204) {
            return UploadResult.error(statusCode: status.statusCode, errorMessage: 'Failed to get upload offset');
          }
          uploadCompleted = status.headers['upload-complete'] == '?1';
          final confirmedOffset = int.parse(status.headers['upload-offset'] ?? '$offset');
          if (confirmedOffset > offset) {
            networkRetries = 0;
          }
          offset = confirmedOffset;
          break;
        }
      }
      onProgress?.call(offset, size);
    }
    if (uploadCompleted) {
      final duplicate = await client.send(buildStartRequest());
      if (duplicate.statusCode == 200) {
        onProgress?.call(size, size);
        return await _parseUploadResponse(duplicate);
      }
      return UploadResult.error(statusCode: duplicate.statusCode, errorMessage: 'Completed upload response was lost');
    }
    return UploadResult.error(errorMessage: 'Upload ended without a completed response ($logContext)');
  }

  int _nextChunkEnd(int offset, int size, int maxChunkSize, int minChunkSize) {
    final remaining = size - offset;
    if (remaining <= maxChunkSize) {
      return size;
    }
    final chunkSize = remaining - maxChunkSize < minChunkSize ? remaining - minChunkSize : maxChunkSize;
    return offset + chunkSize;
  }

  Future<UploadResult> _parseUploadResponse(StreamedResponse response) async {
    final body = await response.stream.bytesToString();
    try {
      return UploadResult.success(remoteAssetId: (jsonDecode(body) as Map<String, dynamic>)['id'] as String);
    } catch (_) {
      return UploadResult.error(statusCode: response.statusCode, errorMessage: body);
    }
  }
}

class _UnsupportedResumableUpload implements Exception {
  const _UnsupportedResumableUpload();
}

class FileRangeRequest extends BaseRequest with Abortable {
  FileRangeRequest(
    super.method,
    super.url, {
    this.file,
    this.start = 0,
    this.end = 0,
    this.abortTrigger,
    this.onProgress,
  }) {
    contentLength = end - start;
  }

  final File? file;
  final int start;
  final int end;

  @override
  final Future<void>? abortTrigger;

  final void Function(int bytes)? onProgress;

  @override
  ByteStream finalize() {
    super.finalize();
    var bytes = 0;
    return ByteStream(
      file?.openRead(start, end).map((data) {
            bytes += data.length;
            onProgress?.call(bytes);
            return data;
          }) ??
          const Stream.empty(),
    );
  }
}

class ProgressMultipartRequest extends MultipartRequest with Abortable {
  ProgressMultipartRequest(super.method, super.url, {this.abortTrigger, this.onProgress});

  @override
  final Future<void>? abortTrigger;

  final void Function(int bytes, int totalBytes)? onProgress;

  @override
  ByteStream finalize() {
    final byteStream = super.finalize();
    if (onProgress == null) {
      return byteStream;
    }

    final total = contentLength;
    var bytes = 0;
    final stream = byteStream.transform(
      StreamTransformer.fromHandlers(
        handleData: (List<int> data, EventSink<List<int>> sink) {
          bytes += data.length;
          onProgress!(bytes, total);
          sink.add(data);
        },
      ),
    );
    return ByteStream(stream);
  }
}

class UploadResult {
  final bool isSuccess;
  final bool isCancelled;
  final String? remoteAssetId;
  final String? errorMessage;
  final int? statusCode;
  final Object? error;

  const UploadResult({
    required this.isSuccess,
    required this.isCancelled,
    this.remoteAssetId,
    this.errorMessage,
    this.statusCode,
    this.error,
  });

  factory UploadResult.success({required String remoteAssetId}) {
    return UploadResult(isSuccess: true, isCancelled: false, remoteAssetId: remoteAssetId);
  }

  factory UploadResult.error({String? errorMessage, int? statusCode}) {
    return UploadResult(isSuccess: false, isCancelled: false, errorMessage: errorMessage, statusCode: statusCode);
  }

  factory UploadResult.cancelled() {
    return const UploadResult(isSuccess: false, isCancelled: true);
  }
}
