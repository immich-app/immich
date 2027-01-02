import 'dart:async';

import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/models/upload/share_intent_attachment.model.dart';
import 'package:immich_mobile/pages/common/large_leading_tile.dart';
import 'package:immich_mobile/providers/asset_viewer/share_intent_upload.provider.dart';
import 'package:immich_mobile/routing/router.dart';
import 'package:immich_mobile/utils/url_helper.dart';

@RoutePage()
class ShareIntentPage extends ConsumerWidget {
  const ShareIntentPage({super.key, required this.attachments});

  final List<ShareIntentAttachment> attachments;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final currentEndpoint = getServerUrl() ?? '--';
    final candidates = ref.watch(shareIntentUploadProvider);

    final isUploading = candidates.any((candidate) => candidate.status == UploadStatus.running);
    final isUploaded =
        candidates.isNotEmpty &&
        candidates.every(
          (candidate) => candidate.status == UploadStatus.complete || candidate.status == UploadStatus.failed,
        );
    final hasFailedUploads = isUploaded && candidates.any((candidate) => candidate.status == UploadStatus.failed);

    void removeAttachment(ShareIntentAttachment attachment) {
      ref.read(shareIntentUploadProvider.notifier).removeAttachment(attachment);
    }

    void addAttachments(List<ShareIntentAttachment> attachments) {
      ref.read(shareIntentUploadProvider.notifier).addAttachments(attachments);
    }

    Future<void> upload() async {
      final files = candidates.map((candidate) => candidate.file).toList();
      await ref.read(shareIntentUploadProvider.notifier).uploadAll(files);
    }

    Future<void> retryFailedUploads() async {
      await ref.read(shareIntentUploadProvider.notifier).retryFailedUploads();
    }

    bool isSelected(ShareIntentAttachment attachment) {
      return candidates.contains(attachment);
    }

    void toggleSelection(ShareIntentAttachment attachment) {
      if (isSelected(attachment)) {
        removeAttachment(attachment);
      } else {
        addAttachments([attachment]);
      }
    }

    return Scaffold(
      appBar: AppBar(
        title: Column(
          children: [
            Text(context.t.upload_to_immich(count: candidates.length)),
            Text(
              currentEndpoint,
              style: context.textTheme.labelMedium?.copyWith(color: context.colorScheme.onSurface.withAlpha(200)),
            ),
          ],
        ),
        leading: IconButton(
          onPressed: () {
            unawaited(context.navigateTo(const TabShellRoute()));
          },
          icon: const Icon(Icons.arrow_back),
        ),
      ),
      body: ListView.builder(
        itemCount: attachments.length,
        itemBuilder: (context, index) {
          final attachment = attachments[index];
          final target = candidates.firstWhere((element) => element.id == attachment.id, orElse: () => attachment);

          return Padding(
            padding: const EdgeInsets.symmetric(vertical: 4.0, horizontal: 16),
            child: LargeLeadingTile(
              onTap: () => toggleSelection(attachment),
              disabled: isUploading || isUploaded,
              selected: isSelected(attachment),
              leading: Stack(
                children: [
                  ClipRRect(
                    borderRadius: const BorderRadius.all(Radius.circular(16)),
                    child: attachment.isImage
                        ? Image.file(attachment.file, width: 64, height: 64, fit: BoxFit.cover)
                        : const SizedBox(
                            width: 64,
                            height: 64,
                            child: Center(child: Icon(Icons.videocam, color: Colors.white)),
                          ),
                  ),
                  if (attachment.isImage)
                    const Positioned(
                      top: 8,
                      right: 8,
                      child: Icon(
                        Icons.image,
                        color: Colors.white,
                        size: 20,
                        shadows: [Shadow(offset: Offset.zero, blurRadius: 8.0, color: Colors.black45)],
                      ),
                    ),
                ],
              ),
              title: Text(attachment.fileName, style: context.textTheme.titleSmall),
              subtitle: Text(attachment.fileSize, style: context.textTheme.labelLarge),
              trailing: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 16.0),
                child: UploadStatusIcon(
                  selected: isSelected(attachment),
                  status: target.status,
                  progress: target.uploadProgress,
                ),
              ),
            ),
          );
        },
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(16.0),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (hasFailedUploads) ...[
                SizedBox(
                  height: 48,
                  child: ElevatedButton(onPressed: retryFailedUploads, child: Text(context.t.retry_failed_uploads)),
                ),
                const SizedBox(height: 12),
              ],
              SizedBox(
                height: 48,
                child: ElevatedButton(
                  onPressed: (isUploading || isUploaded) ? null : upload,
                  child: (isUploading || isUploaded) ? UploadingText(candidates: candidates) : Text(context.t.upload),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class UploadingText extends StatelessWidget {
  const UploadingText({super.key, required this.candidates});
  final List<ShareIntentAttachment> candidates;

  @override
  Widget build(BuildContext context) {
    final uploadedCount = candidates.where((element) {
      return element.status == UploadStatus.complete;
    }).length;

    return Text(context.t.shared_intent_upload_button_progress_text(current: uploadedCount, total: candidates.length));
  }
}

class UploadStatusIcon extends StatelessWidget {
  const UploadStatusIcon({super.key, required this.status, required this.selected, this.progress = 0});

  final UploadStatus status;
  final double progress;
  final bool selected;

  @override
  Widget build(BuildContext context) {
    if (!selected) {
      return Icon(
        Icons.check_circle_outline_rounded,
        color: context.colorScheme.onSurface.withAlpha(100),
        semanticLabel: context.t.not_selected,
      );
    }

    final statusIcon = switch (status) {
      UploadStatus.enqueued => Icon(
        Icons.check_circle_rounded,
        color: context.primaryColor,
        semanticLabel: context.t.enqueued,
      ),
      UploadStatus.running => Stack(
        alignment: AlignmentDirectional.center,
        children: [
          SizedBox(
            width: 40,
            height: 40,
            child: TweenAnimationBuilder(
              tween: Tween<double>(begin: 0.0, end: progress),
              duration: const Duration(milliseconds: 500),
              builder: (context, value, _) => CircularProgressIndicator(
                backgroundColor: context.colorScheme.surfaceContainerLow,
                strokeWidth: 3,
                value: value,
                semanticsLabel: context.t.uploading,
              ),
            ),
          ),
          Text(
            (progress * 100).toStringAsFixed(0),
            style: context.textTheme.labelSmall?.copyWith(fontWeight: FontWeight.bold),
          ),
        ],
      ),
      UploadStatus.complete => Icon(
        Icons.check_circle_rounded,
        color: Colors.green,
        semanticLabel: context.t.completed,
      ),
      UploadStatus.failed => Icon(Icons.error_rounded, color: Colors.red, semanticLabel: context.t.failed),
    };

    return statusIcon;
  }
}
