import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/models/upload/share_intent_attachment.model.dart';
import 'package:immich_mobile/pages/share_intent/share_intent.page.dart';
import 'package:immich_mobile/providers/asset_viewer/share_intent_upload.provider.dart';
import 'package:immich_mobile/routing/router.dart';
import 'package:immich_mobile/services/foreground_upload.service.dart';
import 'package:immich_mobile/services/share_intent_service.dart';
import 'package:mocktail/mocktail.dart';
import 'package:path/path.dart' as p;

import '../unit/presentation/presentation_context.dart';
import '../widget_tester_extensions.dart';

class MockAppRouter extends Mock implements AppRouter {}

class MockForegroundUploadService extends Mock implements ForegroundUploadService {}

class MockShareIntentService extends Mock implements ShareIntentService {}

void main() {
  late PresentationContext context;
  late MockForegroundUploadService uploadService;
  late ShareIntentUploadStateNotifier notifier;

  setUpAll(() {
    registerFallbackValue(<File>[]);
  });

  setUp(() async {
    context = await PresentationContext.create();
    uploadService = MockForegroundUploadService();
    notifier = ShareIntentUploadStateNotifier(MockAppRouter(), uploadService, MockShareIntentService());
  });

  tearDown(() async {
    if (notifier.mounted) {
      notifier.dispose();
    }
    await context.dispose();
  });

  ShareIntentAttachment attachment(String path, UploadStatus status, {double progress = 0.0}) => ShareIntentAttachment(
    path: path,
    type: ShareIntentAttachmentType.video,
    status: status,
    uploadProgress: progress,
    fileLength: 128,
  );

  Future<void> pumpPage(WidgetTester tester, List<ShareIntentAttachment> attachments) {
    return tester.pumpConsumerWidget(
      ShareIntentPage(attachments: attachments),
      locale: const Locale('en'),
      overrides: [shareIntentUploadProvider.overrideWith((ref) => notifier)],
    );
  }

  testWidgets('shows the retry button for failed uploads and reloads only those files', (tester) async {
    final complete = attachment('/photos/complete.jpg', UploadStatus.complete, progress: 1.0);
    final failed = attachment('/photos/failed.jpg', UploadStatus.failed, progress: 0.4);
    final attachments = [complete, failed];
    notifier.addAttachments(attachments);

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
      final onSuccess = invocation.namedArguments[#onSuccess] as void Function(String, String)?;
      for (final file in uploadedFiles!) {
        onSuccess?.call(p.hash(file.path).toString(), 'remote-$file');
      }
    });

    await pumpPage(tester, attachments);

    expect(find.text(StaticTranslations.instance.retry_failed_uploads), findsOneWidget);
    expect(
      find.text(StaticTranslations.instance.shared_intent_upload_button_progress_text(current: 1, total: 2)),
      findsOneWidget,
    );

    await tester.tap(find.text(StaticTranslations.instance.retry_failed_uploads));
    await tester.pumpAndSettle();

    expect(uploadedFiles?.map((file) => file.path), [failed.path]);
    expect(notifier.state.map((attachment) => attachment.status), everyElement(UploadStatus.complete));
    expect(find.text(StaticTranslations.instance.retry_failed_uploads), findsNothing);
    expect(
      find.text(StaticTranslations.instance.shared_intent_upload_button_progress_text(current: 2, total: 2)),
      findsOneWidget,
    );
  });

  testWidgets('hides the retry button while an upload is still running', (tester) async {
    final attachments = [
      attachment('/photos/failed.jpg', UploadStatus.failed),
      attachment('/photos/running.jpg', UploadStatus.running),
    ];
    notifier.addAttachments(attachments);

    await pumpPage(tester, attachments);

    expect(find.text(StaticTranslations.instance.retry_failed_uploads), findsNothing);
  });

  testWidgets('hides the retry button when every upload completed', (tester) async {
    final attachments = [
      attachment('/photos/first.jpg', UploadStatus.complete, progress: 1.0),
      attachment('/photos/second.jpg', UploadStatus.complete, progress: 1.0),
    ];
    notifier.addAttachments(attachments);

    await pumpPage(tester, attachments);

    expect(find.text(StaticTranslations.instance.retry_failed_uploads), findsNothing);
  });
}
