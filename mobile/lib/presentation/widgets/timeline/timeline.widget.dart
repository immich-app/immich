import 'dart:async';
import 'dart:math' as math;

import 'package:auto_route/auto_route.dart';
import 'package:collection/collection.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/events.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/utils/event_stream.dart';
import 'package:immich_mobile/extensions/asyncvalue_extensions.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/presentation/widgets/action_buttons/download_status_floating_button.widget.dart';
import 'package:immich_mobile/presentation/widgets/bottom_sheet/general_bottom_sheet.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/constants.dart';
import 'package:immich_mobile/presentation/widgets/timeline/multi_select_status_button.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/scrubber.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/segment.model.dart';
import 'package:immich_mobile/presentation/widgets/timeline/sliver_segmented_list.dart';
import 'package:immich_mobile/presentation/widgets/timeline/sticky_date_pill.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.state.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline_drag_selection.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline_pinch_zoom.dart';
import 'package:immich_mobile/providers/infrastructure/readonly_mode.provider.dart';
import 'package:immich_mobile/providers/infrastructure/settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:immich_mobile/providers/system_occlusions.provider.dart';
import 'package:immich_mobile/providers/timeline/multiselect.provider.dart';
import 'package:immich_mobile/routing/app_navigation_observer.dart';
import 'package:immich_mobile/utils/debounce.dart';
import 'package:immich_mobile/widgets/common/immich_sliver_app_bar.dart';
import 'package:immich_mobile/widgets/common/selection_sliver_app_bar.dart';

class Timeline extends ConsumerWidget {
  const Timeline({
    super.key,
    this.topSliverWidget,
    this.bottomSliverWidget,
    this.showStorageIndicator = false,
    this.withStack = false,
    this.appBar = const ImmichSliverAppBar(floating: true, pinned: false, snap: false),
    this.bottomSheet = const GeneralBottomSheet(minChildSize: 0.23),
    this.groupBy,
    this.withScrubber = true,
    this.snapToMonth = true,
    this.readOnly = false,
    this.persistentBottomBar = false,
    this.loadingWidget,
  });

  final Widget? topSliverWidget;
  final Widget? bottomSliverWidget;
  final bool showStorageIndicator;
  final Widget? appBar;
  final Widget? bottomSheet;
  final bool withStack;
  final GroupAssetsBy? groupBy;
  final bool withScrubber;
  final bool snapToMonth;
  final bool readOnly;
  final bool persistentBottomBar;
  final Widget? loadingWidget;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final columnCount = ref.watch(appConfigProvider.select((config) => config.timeline.tilesPerRow));
    final timelineService = ref.watch(timelineServiceProvider);
    return LayoutBuilder(
      builder: (_, constraints) {
        return ProviderScope(
          key: ObjectKey(timelineService),
          overrides: [
            // overrideWithValue keeps the scoped args in sync with the latest constraints on rebuilds,
            // a function override would stay locked to the first frame's constraints for the whole session
            timelineArgsProvider.overrideWithValue(
              TimelineArgs(
                maxWidth: constraints.maxWidth,
                maxHeight: constraints.maxHeight,
                columnCount: columnCount,
                showStorageIndicator: showStorageIndicator,
                withStack: withStack,
                groupBy: groupBy,
              ),
            ),
            if (readOnly) readonlyModeProvider.overrideWith(() => _AlwaysReadOnlyNotifier()),
          ],
          child: _SliverTimeline(
            topSliverWidget: topSliverWidget,
            bottomSliverWidget: bottomSliverWidget,
            appBar: appBar,
            bottomSheet: bottomSheet,
            withScrubber: withScrubber,
            persistentBottomBar: persistentBottomBar,
            snapToMonth: snapToMonth,
            maxWidth: constraints.maxWidth,
            loadingWidget: loadingWidget,
            groupBy: groupBy,
          ),
        );
      },
    );
  }
}

class _AlwaysReadOnlyNotifier extends ReadOnlyModeNotifier {
  @override
  bool build() => true;

  @override
  void setReadonlyMode(bool value) {}

  @override
  void toggleReadonlyMode() {}
}

class _SliverTimeline extends ConsumerStatefulWidget {
  const _SliverTimeline({
    this.topSliverWidget,
    this.bottomSliverWidget,
    this.appBar,
    this.bottomSheet,
    this.withScrubber = true,
    this.persistentBottomBar = false,
    this.snapToMonth = true,
    this.maxWidth,
    this.loadingWidget,
    this.groupBy,
  });

  final Widget? topSliverWidget;
  final Widget? bottomSliverWidget;
  final Widget? appBar;
  final Widget? bottomSheet;
  final bool withScrubber;
  final bool persistentBottomBar;
  final bool snapToMonth;
  final double? maxWidth;
  final Widget? loadingWidget;
  final GroupAssetsBy? groupBy;

  @override
  ConsumerState createState() => _SliverTimelineState();
}

class _SliverTimelineState extends ConsumerState<_SliverTimeline> with WidgetsBindingObserver {
  late final ScrollController _scrollController;
  final _segmentedListKey = GlobalKey();
  StreamSubscription? _eventSubscription;

  int? _restoreAssetIndex;

  final ValueNotifier<TimeBucket?> _stickyBucket = ValueNotifier(null);
  final ValueNotifier<bool> _stickyVisible = ValueNotifier(false);
  final ValueNotifier<String?> _stickyPlace = ValueNotifier(null);
  final Map<String, String?> _stickyPlaceCache = {};
  Timer? _stickyHideTimer;

  final Debouncer _fastScrollDebouncer = Debouncer(interval: const Duration(milliseconds: 100));

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _scrollController = ScrollController(onAttach: _restoreAssetPosition);
    _eventSubscription = EventStream.shared.listen(_onEvent);

    ref.listenManual(multiSelectProvider.select((s) => s.isEnabled), _onMultiSelectionToggled);
  }

  @override
  void didUpdateWidget(covariant _SliverTimeline oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.maxWidth != oldWidget.maxWidth) {
      // The updated args already regenerate the segments, only remember the scroll position to restore it afterwards
      final segments = ref.read(timelineSegmentProvider).valueOrNull;
      if (segments != null && _scrollController.hasClients) {
        _restoreAssetIndex = _getCurrentAssetIndex(segments);
      }
    }
  }

  // Capture iOS status bar tap
  @override
  void handleStatusBarTap() {
    // Routes may be pushed non-opaquely on top of the timeline (such as the asset viewer), or the timeline
    // may be in a background tab. In either case, `handleStatusBarTap()` still fires
    // Make sure the timeline is the primary route before scrolling to the top
    final routeData = context.findAncestorWidgetOfExactType<RouteDataScope>()?.routeData;
    // The tap is generated async, so it can arrive after a route pop has started (due to a back button or similar)
    // Check if route is alive and not exiting before taking action
    final observers = Navigator.maybeOf(context)?.widget.observers ?? const <NavigatorObserver>[];
    final isRouteTransitioning = observers.whereType<TransitioningRouteObserver>().any(
      (observer) => observer.hasTransitioningRoute,
    );

    if (ModalRoute.of(context)?.isCurrent == true && routeData?.isActive == true && !isRouteTransitioning) {
      _scrollToTop();
    }
  }

  void _onEvent(Event event) {
    switch (event) {
      case ScrollToTopEvent():
        _scrollToTop();
      case final ScrollToDateEvent scrollToDateEvent:
        _scrollToDate(scrollToDateEvent.date);
      case ViewerClosedEvent(:final asset):
        final routeData = context.findAncestorWidgetOfExactType<RouteDataScope>()?.routeData;
        final index = ref.read(timelineServiceProvider).getIndex(asset.heroTag);
        if (routeData != null && routeData.router.root.topRoute == routeData && index != null) {
          _scrollToAssetIfOffScreen(index);
        }
      case TimelineReloadEvent():
        setState(() {});
      default:
        break;
    }
  }

  void _restoreAssetPosition(_) {
    if (_restoreAssetIndex == null) {
      return;
    }

    final asyncSegments = ref.read(timelineSegmentProvider);
    asyncSegments.whenData((segments) {
      final targetOffset = _getAssetRowPosition(segments, _restoreAssetIndex!)?.top;
      if (targetOffset != null) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) {
            _scrollController.jumpTo(targetOffset.clamp(0.0, _scrollController.position.maxScrollExtent));
          }
        });
      }
    });
    _restoreAssetIndex = null;
  }

  ({double top, double bottom})? _getAssetRowPosition(List<Segment> segments, int assetIndex) {
    final targetSegment = segments.firstWhereOrNull(
      (segment) => assetIndex < segment.firstAssetIndex + segment.bucket.assetCount,
    );
    if (targetSegment == null) {
      return null;
    }

    final assetIndexInSegment = assetIndex - targetSegment.firstAssetIndex;
    final rowIndexInSegment = targetSegment.rowIndexForAssetIndex(assetIndexInSegment);
    final targetRowIndex = targetSegment.firstIndex + 1 + rowIndexInSegment;
    return (
      top: targetSegment.indexToLayoutOffset(targetRowIndex),
      bottom: targetSegment.indexToLayoutOffset(targetRowIndex + 1) - targetSegment.spacing,
    );
  }

  void _scrollToAssetIfOffScreen(int index) {
    final row = _getAssetRowPosition(ref.read(timelineSegmentProvider).valueOrNull ?? const [], index);
    if (row == null) {
      return;
    }

    final list = _segmentedListKey.currentContext?.findRenderObject() as RenderSliver?;
    if (list == null) {
      return;
    }

    final position = _scrollController.position;
    final topInset = math.max(list.constraints.overlap, context.padding.top);
    final bottomInset = context.padding.bottom;
    final top = list.constraints.precedingScrollExtent + row.top;
    final visibleTop = position.pixels + topInset;
    final bottom = list.constraints.precedingScrollExtent + row.bottom;
    final visibleBottom = position.pixels + position.viewportDimension - bottomInset;
    if (top >= visibleTop && bottom <= visibleBottom) {
      return;
    }

    final target = top < visibleTop ? top - topInset : bottom - position.viewportDimension + bottomInset;
    _scrollController.jumpTo(target.clamp(0.0, position.maxScrollExtent));
  }

  void _scrollSegmentToTop(Segment segment) {
    if (segment.firstIndex == 0) {
      _scrollController.jumpTo(0);
      return;
    }

    final list = _segmentedListKey.currentContext?.findRenderObject() as RenderSliver?;
    if (list == null) {
      return;
    }

    final header = Rect.fromLTWH(0, segment.startOffset, 0, 0);
    final headerBelowPinnedBars = RenderAbstractViewport.of(list).getOffsetToReveal(list, 0, rect: header).offset;
    final headerTop = list.constraints.precedingScrollExtent + segment.startOffset;
    final headerBelowTopBars = headerTop - math.max(list.constraints.overlap, context.padding.top);
    final headerBelowStatusBar = headerTop - context.padding.top;
    final scrollsUp = headerBelowTopBars < _scrollController.position.pixels;
    final target = math.min(headerBelowPinnedBars, scrollsUp ? headerBelowTopBars : headerBelowStatusBar);
    _scrollController.jumpTo(target.clamp(0.0, _scrollController.position.maxScrollExtent));
  }

  void _onMultiSelectionToggled(_, bool isEnabled) {
    EventStream.shared.emit(MultiSelectToggleEvent(isEnabled));
  }

  int? _getCurrentAssetIndex(List<Segment> segments) {
    final currentOffset = _scrollController.offset.clamp(0.0, _scrollController.position.maxScrollExtent);
    final segment = segments.findByOffset(currentOffset) ?? segments.lastOrNull;
    int? targetAssetIndex;
    if (segment != null) {
      final rowIndex = segment.getMinChildIndexForScrollOffset(currentOffset);
      if (rowIndex > segment.firstIndex) {
        final rowIndexInSegment = rowIndex - (segment.firstIndex + 1);
        final assetIndexInSegment = segment.assetIndexForRow(rowIndexInSegment);
        targetAssetIndex = segment.firstAssetIndex + assetIndexInSegment;
      } else {
        targetAssetIndex = segment.firstAssetIndex;
      }
    }
    return targetAssetIndex;
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _fastScrollDebouncer.dispose();
    _stickyHideTimer?.cancel();
    _stickyBucket.dispose();
    _stickyVisible.dispose();
    _stickyPlace.dispose();
    _scrollController.dispose();
    unawaited(_eventSubscription?.cancel());
    super.dispose();
  }

  /// Track whether the timeline is moving fast enough to defer per-row asset loading
  bool _onScrollVelocityNotification(ScrollNotification notification) {
    // Only consider the primary timeline ScrollView (no nested views) and update events
    if (notification.depth != 0 || notification is! ScrollUpdateNotification) {
      return false;
    }

    // Use Flutter's built in fast velocity tracking
    if (_scrollController.position.recommendDeferredLoading(context)) {
      ref.read(timelineStateProvider.notifier).setRecommendDeferredLoading(true);

      // We cannot rely on scroll end events, as the timeline scrubber jumps from position
      // to position, resulting in large spikes in velocity followed by low velocity
      _fastScrollDebouncer.run(() => ref.read(timelineStateProvider.notifier).setRecommendDeferredLoading(false));
    }
    return false;
  }

  /// Keeps the sticky date pill in sync with the day bucket under the top edge while scrolling.
  void _onStickyDateScroll(ScrollNotification notification, List<Segment> segments) {
    if (notification.depth != 0 || notification is! ScrollUpdateNotification) {
      return;
    }
    final offset = _scrollController.offset.clamp(0.0, _scrollController.position.maxScrollExtent);
    final bucket = segments.findByOffset(offset)?.bucket;
    if (bucket is! TimeBucket) {
      return;
    }
    if (_stickyBucket.value != bucket) {
      _stickyBucket.value = bucket;
      unawaited(_loadStickyPlace(bucket));
    }
    _stickyVisible.value = true;
    _stickyHideTimer?.cancel();
    _stickyHideTimer = Timer(const Duration(milliseconds: 900), () {
      if (mounted) {
        _stickyVisible.value = false;
      }
    });
  }

  /// Loads the top city names of [bucket]'s day for the sticky pill (cached per day).
  Future<void> _loadStickyPlace(TimeBucket bucket) async {
    final groupBy = widget.groupBy ?? ref.read(appConfigProvider.select((c) => c.timeline.groupAssetsBy));
    if (groupBy != GroupAssetsBy.day && groupBy != GroupAssetsBy.auto) {
      // Month buckets cover many days, a single day's city list would mislead.
      _stickyPlace.value = null;
      return;
    }
    final key = '${bucket.date.year}-${bucket.date.month}-${bucket.date.day}';
    if (_stickyPlaceCache.containsKey(key)) {
      _stickyPlace.value = _stickyPlaceCache[key];
      return;
    }
    _stickyPlace.value = null;
    final cities = await ref.read(timelineServiceProvider).loadDayCities(bucket.date);
    if (!mounted) {
      return;
    }
    final place = cities.isEmpty ? null : cities.take(2).join(' & ');
    if (_stickyPlaceCache.length > 256) {
      _stickyPlaceCache.clear();
    }
    _stickyPlaceCache[key] = place;
    if (_stickyBucket.value == bucket) {
      _stickyPlace.value = place;
    }
  }

  void _scrollToTop() {
    if (!_scrollController.hasClients) {
      return;
    }

    _scrollController.animateTo(0, duration: const Duration(milliseconds: 250), curve: Curves.easeInOut);
  }

  void _scrollToDate(DateTime date) {
    final asyncSegments = ref.read(timelineSegmentProvider);
    asyncSegments.whenData((segments) {
      // Find the segment that contains assets from the target date
      final targetSegment = segments.firstWhereOrNull((segment) {
        if (segment.bucket is TimeBucket) {
          final segmentDate = (segment.bucket as TimeBucket).date;
          // Check if the segment date matches the target date (year, month, day)
          return segmentDate.year == date.year && segmentDate.month == date.month && segmentDate.day == date.day;
        }
        return false;
      });

      // If exact date not found, try to find the closest month
      final fallbackSegment =
          targetSegment ??
          segments.firstWhereOrNull((segment) {
            if (segment.bucket is TimeBucket) {
              final segmentDate = (segment.bucket as TimeBucket).date;
              return segmentDate.year == date.year && segmentDate.month == date.month;
            }
            return false;
          });

      if (fallbackSegment != null) {
        // Scroll to the segment with a small offset to show the header
        final targetOffset = fallbackSegment.startOffset - 50;
        _scrollController.animateTo(
          targetOffset.clamp(0.0, _scrollController.position.maxScrollExtent),
          duration: const Duration(milliseconds: 500),
          curve: Curves.easeInOut,
        );
      }
    });
  }

  @override
  Widget build(BuildContext _) {
    final asyncSegments = ref.watch(timelineSegmentProvider);
    final maxHeight = ref.watch(timelineArgsProvider.select((args) => args.maxHeight));
    final isSelectionMode = ref.watch(multiSelectProvider.select((s) => s.forceEnable));
    final isMultiSelectEnabled = ref.watch(multiSelectProvider.select((s) => s.isEnabled));
    final systemOcclusions = ref.watch(systemOcclusionsProvider);
    final isMultiSelectStatusVisible = !isSelectionMode && isMultiSelectEnabled;
    final isBottomWidgetVisible =
        widget.bottomSheet != null && (isMultiSelectStatusVisible || widget.persistentBottomBar);
    final smoothScrubbing = ref.watch(appConfigProvider.select((config) => config.timeline.smoothScrubbing));
    final snapToMonth = widget.snapToMonth && !smoothScrubbing;

    return PopScope(
      canPop: !isMultiSelectEnabled,
      onPopInvokedWithResult: (_, _) {
        if (isMultiSelectEnabled) {
          ref.read(multiSelectProvider.notifier).reset();
        }
      },
      child: BackButtonListener(
        onBackButtonPressed: () async {
          if (!isMultiSelectEnabled) {
            return false;
          }
          ref.read(multiSelectProvider.notifier).reset();
          return true;
        },
        child: PrimaryScrollController(
          controller: _scrollController,
          child: Scaffold(
            // This removes the built in Scaffold `handleStatusBarTap` implementation, preventing duplicate
            // events when we provide our own
            primary: false,
            resizeToAvoidBottomInset: false,
            floatingActionButton: const DownloadStatusFloatingButton(),
            body: asyncSegments.widgetWhen(
              onLoading: widget.loadingWidget != null ? () => widget.loadingWidget! : null,
              onData: (segments) {
                final childCount = (segments.lastOrNull?.lastIndex ?? -1) + 1;
                final systemUiOverScrubber = _systemUiOverScrubber(context, systemOcclusions, maxHeight);
                final topPadding = math.max(
                  context.padding.top + (widget.appBar == null ? 0 : kToolbarHeight) + 10,
                  systemUiOverScrubber.top,
                );

                const bottomSheetOpenModifier = 120.0;
                final contentBottomPadding =
                    context.padding.bottom + (isMultiSelectEnabled ? bottomSheetOpenModifier : 0);
                final scrubberBottomPadding =
                    math.max(contentBottomPadding, systemUiOverScrubber.bottom) + kScrubberThumbHeight;

                return TimelinePinchZoom(
                  onColumnCountWillChange: () {
                    final targetAssetIndex = _getCurrentAssetIndex(segments);
                    setState(() {
                      _restoreAssetIndex = targetAssetIndex;
                    });
                  },
                  child: TimelineDragSelection(
                    builder: (physics) {
                      final grid = CustomScrollView(
                        primary: true,
                        physics: physics,
                        scrollCacheExtent: .pixels(maxHeight * 2),
                        slivers: [
                          if (isSelectionMode)
                            const SelectionSliverAppBar()
                          else if (widget.appBar != null)
                            widget.appBar!,
                          if (widget.topSliverWidget != null) widget.topSliverWidget!,
                          SliverSegmentedList(
                            key: _segmentedListKey,
                            segments: segments,
                            delegate: SliverChildBuilderDelegate(
                              (ctx, index) {
                                if (index >= childCount) {
                                  return null;
                                }
                                final segment = segments.findByIndex(index);
                                return segment?.builder(ctx, index) ?? const SizedBox.shrink();
                              },
                              childCount: childCount,
                              addAutomaticKeepAlives: false,
                              // We add repaint boundary around tiles, so skip the auto boundaries
                              addRepaintBoundaries: false,
                            ),
                          ),
                          if (widget.bottomSliverWidget != null) widget.bottomSliverWidget!,
                          SliverPadding(padding: EdgeInsets.only(bottom: contentBottomPadding)),
                        ],
                      );

                      final Widget timeline;
                      if (widget.withScrubber) {
                        timeline = Scrubber(
                          snapToMonth: snapToMonth,
                          layoutSegments: segments,
                          timelineHeight: maxHeight,
                          topPadding: topPadding,
                          bottomPadding: scrubberBottomPadding,
                          scrollSegmentToTop: _scrollSegmentToTop,
                          hasAppBar: widget.appBar != null,
                          child: grid,
                        );
                      } else {
                        timeline = grid;
                      }

                      return Stack(
                        clipBehavior: Clip.none,
                        children: [
                          NotificationListener<ScrollNotification>(
                            onNotification: (notification) {
                              final stop = _onScrollVelocityNotification(notification);
                              _onStickyDateScroll(notification, segments);
                              return stop;
                            },
                            child: timeline,
                          ),
                          StickyDatePill(
                            bucket: _stickyBucket,
                            place: _stickyPlace,
                            visible: _stickyVisible,
                            top: topPadding + 4,
                            groupBy:
                                widget.groupBy ??
                                ref.watch(appConfigProvider.select((c) => c.timeline.groupAssetsBy)),
                          ),
                          if (isBottomWidgetVisible)
                            Positioned(
                              top: MediaQuery.paddingOf(context).top,
                              left: 25,
                              child: const SizedBox(
                                height: kToolbarHeight,
                                child: Center(child: MultiSelectStatusButton()),
                              ),
                            ),
                          if (isBottomWidgetVisible) widget.bottomSheet!,
                        ],
                      );
                    },
                  ),
                );
              },
            ),
          ),
        ),
      ),
    );
  }

  /// An offset of system UI separate from safe area
  ///
  /// iPhone Duo puts the status bar and cameras outside of Flutter 3.47.9 safe area
  ({double top, double bottom}) _systemUiOverScrubber(
    BuildContext context,
    List<Rect> systemOcclusions,
    double timelineHeight,
  ) {
    final screen = MediaQuery.sizeOf(context);
    final isScrubberOnLeft = Directionality.of(context) == TextDirection.rtl;

    // Connected to the side
    final onScrubberEdge = systemOcclusions.where(
      (occlusion) => isScrubberOnLeft ? occlusion.left <= 0 : occlusion.right >= screen.width,
    );

    return (
      top: onScrubberEdge
          .where((occlusion) => occlusion.top <= 0)
          .fold(0.0, (inset, occlusion) => math.max(inset, occlusion.bottom)),

      bottom: onScrubberEdge
          .where((occlusion) => occlusion.bottom >= screen.height)
          .fold(0.0, (inset, occlusion) => math.max(inset, timelineHeight - occlusion.top)),
    );
  }
}
