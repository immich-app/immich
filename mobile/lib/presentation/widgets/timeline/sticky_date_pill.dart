import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/extensions/datetime_extensions.dart';

/// Floating date (and place) pill that hangs under the timeline top edge while the grid is scrolling.
/// Reads the current day bucket from [bucket], the day's cities from [place] and fades in/out via [visible].
class StickyDatePill extends StatelessWidget {
  final ValueListenable<TimeBucket?> bucket;
  final ValueListenable<String?> place;
  final ValueListenable<bool> visible;
  final double top;
  final GroupAssetsBy groupBy;

  const StickyDatePill({
    super.key,
    required this.bucket,
    required this.place,
    required this.visible,
    required this.top,
    this.groupBy = GroupAssetsBy.day,
  });

  String _label(DateTime date) {
    if (groupBy == GroupAssetsBy.month) {
      final month = DateFormat.yMMMM(resolvedDateTimeLocale()).format(date);
      return toBeginningOfSentenceCase(month) ?? '';
    }
    return toBeginningOfSentenceCase(DateFormat.yMMMEd(resolvedDateTimeLocale()).format(date)) ?? '';
  }

  @override
  Widget build(BuildContext context) {
    return Positioned(
      top: top,
      left: 0,
      right: 0,
      child: IgnorePointer(
        child: Center(
          child: ValueListenableBuilder<bool>(
            valueListenable: visible,
            builder: (context, isVisible, _) {
              return AnimatedOpacity(
                opacity: isVisible ? 1 : 0,
                duration: const Duration(milliseconds: 160),
                curve: Curves.easeOut,
                child: ValueListenableBuilder<TimeBucket?>(
                  valueListenable: bucket,
                  builder: (context, current, _) {
                    if (current == null) {
                      return const SizedBox.shrink();
                    }
                    return ValueListenableBuilder<String?>(
                      valueListenable: place,
                      builder: (context, city, _) {
                        final date = _label(current.date);
                        final label = city == null || city.isEmpty ? date : '$date — $city';
                        return ConstrainedBox(
                          constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width - 32),
                          child: DecoratedBox(
                            decoration: BoxDecoration(
                              color: context.colorScheme.surfaceContainerHighest.withValues(alpha: 0.92),
                              borderRadius: BorderRadius.circular(999),
                              boxShadow: [
                                BoxShadow(
                                  color: Colors.black.withValues(alpha: 0.28),
                                  blurRadius: 10,
                                  offset: const Offset(0, 2),
                                ),
                              ],
                            ),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                              child: Text(
                                label,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: context.textTheme.labelLarge?.copyWith(fontSize: 13, fontWeight: FontWeight.w600),
                              ),
                            ),
                          ),
                        );
                      },
                    );
                  },
                ),
              );
            },
          ),
        ),
      ),
    );
  }
}
