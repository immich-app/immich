import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/models/upload/share_intent_attachment.model.dart';
import 'package:immich_mobile/providers/asset_viewer/share_intent_upload.provider.dart';
import 'package:immich_mobile/routing/router.dart';
import 'package:immich_mobile/services/foreground_upload.service.dart';
import 'package:immich_mobile/services/share_intent_service.dart';
import 'package:mocktail/mocktail.dart';
import 'package:path/path.dart' as p;

class MockAppRouter extends Mock implements AppRouter {}

class MockForegroundUploadService extends Mock implements ForegroundUploadService {}

class MockShareIntentService extends Mock implements ShareIntentService {}

void main() {
  late MockForegroundUploadService uploadService;
  late ShareIntentUploadStateNotifier sut;

  setUpAll(() {
    registerFallbackValue(<File>[]);
  });

  setUp(() {
    uploadService = MockForegroundUploadService();
    sut = ShareIntentUploadStateNotifier(MockAppRouter(), uploadService, MockShareIntentService());
    addTearDown(() {
      if (sut.mounted) {
        sut.dispose();
      }
    });
  });

  ShareIntentAttachment attachment(String path, UploadStatus status, {double progress = 0.0}) => ShareIntentAttachment(
    path: path,
    type: ShareIntentAttachmentType.image,
    status: status,
    uploadProgress: progress,
    fileLength: 128,
  );

  test('retries only the attachments marked as failed', () async {
    final complete = attachment('/photos/complete.jpg', UploadStatus.complete, progress: 1.0);
    final firstFailed = attachment('/photos/first-failed.jpg', UploadStatus.failed, progress: 0.4);
    final secondFailed = attachment('/photos/second-failed.jpg', UploadStatus.failed);
    sut.addAttachments([complete, firstFailed, secondFailed]);

    List<File>? uploadedFiles;
    when(
      () => uploadService.uploadShareIntent(
        any(),
        onProgress: any(named: 'onProgress'),
        onSuccess: any(named: 'onSuccess'),
        onError: any(named: 'onError'),
      ),
    ).thenAnswer((invocation) async {
      uploadedFiles = invocation.positionalArguments.single as List<File>;
      expect(sut.state.map((attachment) => attachment.status), [
        UploadStatus.complete,
        UploadStatus.running,
        UploadStatus.running,
      ]);
      expect(sut.state.skip(1).map((attachment) => attachment.uploadProgress), [0.0, 0.0]);
      final onProgress = invocation.namedArguments[#onProgress] as void Function(String, int, int)?;
      final onSuccess = invocation.namedArguments[#onSuccess] as void Function(String, String)?;
      for (final file in uploadedFiles!) {
        final fileId = p.hash(file.path).toString();
        onProgress?.call(fileId, 50, 100);
        onSuccess?.call(fileId, 'remote-$fileId');
      }
    });

    await sut.retryFailedUploads();

    expect(uploadedFiles?.map((file) => file.path), [firstFailed.path, secondFailed.path]);
    expect(sut.state.map((attachment) => attachment.status), everyElement(UploadStatus.complete));
    expect(sut.state.map((attachment) => attachment.uploadProgress), everyElement(1.0));
  });

  test('keeps a failed attachment failed when its retry fails', () async {
    final failed = attachment('/photos/failed.jpg', UploadStatus.failed, progress: 0.4);
    sut.addAttachments([failed]);

    when(
      () => uploadService.uploadShareIntent(
        any(),
        onProgress: any(named: 'onProgress'),
        onSuccess: any(named: 'onSuccess'),
        onError: any(named: 'onError'),
      ),
    ).thenAnswer((invocation) async {
      final file = (invocation.positionalArguments.single as List<File>).single;
      final onError = invocation.namedArguments[#onError] as void Function(String, String)?;
      onError?.call(p.hash(file.path).toString(), 'boom');
    });

    await sut.retryFailedUploads();

    expect(sut.state.single.status, UploadStatus.failed);
  });

  test('does not upload when there are no failed attachments', () async {
    sut.addAttachments([
      attachment('/photos/complete.jpg', UploadStatus.complete),
      attachment('/photos/enqueued.jpg', UploadStatus.enqueued),
    ]);

    await sut.retryFailedUploads();

    verifyNever(
      () => uploadService.uploadShareIntent(
        any(),
        onProgress: any(named: 'onProgress'),
        onSuccess: any(named: 'onSuccess'),
        onError: any(named: 'onError'),
      ),
    );
  });
}
