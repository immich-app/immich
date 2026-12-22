/// Single place for the fork's timeline style overrides.
///
/// Keeping every layout/badge decision here makes rebasing onto upstream Immich cheap:
/// the rest of the touched files only read these constants.
class TimelineStyleConfig {
  const TimelineStyleConfig._();

  /// Cap on tiles in one justified row on a phone in portrait. Wide screens get one more.
  static const int maxTilesPerRowPortrait = 3;
  static const int maxTilesPerRowWide = 4;
  static const double wideBreakpoint = 600.0;

  /// Row-packing target height, as a multiple of the tile width (tileExtent).
  static const double targetRowHeightFactor = 1.0;

  /// Highest a day's last row may grow before a lone photo is capped,
  /// as a multiple of the timeline width.
  static const double maxTailRowHeightFactor = 1.1;

  /// Floor for a justified row height, as a multiple of the timeline width.
  static const double minRowHeightFactor = 0.22;

  /// Cloud/backup badges: only show the "not uploaded yet" state
  /// (fully local-only assets), never for assets that are already on the server.
  static const bool backupBadgeOnlyWhenPending = true;

  static int maxTilesPerRow(double maxWidth) =>
      maxWidth >= wideBreakpoint ? maxTilesPerRowWide : maxTilesPerRowPortrait;
}
