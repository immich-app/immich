# Immich Android fork — "justified" timeline

Local-only Android client fork of upstream Immich (`immich-app/immich`).
Branch `timeline-contain-v400` is based on upstream **v4.0.1** (`276e3c4d6`).

Published APKs come from the local `android-build` container on Unraid and are served at
`https://apk.u.kfcomm.ca/immich/` (Obtainium source). Signing keystore: fork keystore
(certificate sha256 `c4d3fac6…cec3886`).

## What the fork changes

Everything is client-side (mobile lib + `i18n/en.json` + one CI workflow file). No server or
web code is touched.

### 4.0.1 → 4.0.7 (justified timeline)

| File | What it does |
| --- | --- |
| `mobile/lib/presentation/widgets/timeline/timeline_style.dart` | all fork constants: row caps (3 portrait / 4 wide), target row-height factor, tail-row cap, min row-height, zoom tiers, fork build stamp |
| `mobile/lib/presentation/widgets/timeline/fixed/segment_builder.dart` | `JustifiedSegmentBuilder` — aspect-ratio row packer |
| `mobile/lib/presentation/widgets/timeline/fixed/segment.model.dart` | justified tile sizing + `BoxFit.contain` for justified rows, `cover` for square grids |
| `mobile/lib/presentation/widgets/timeline/segment.model.dart` | shared segment hooks used by the justified builder |
| `mobile/lib/presentation/widgets/timeline/timeline.state.dart` | switches to `JustifiedSegmentBuilder` when the column count is 2 or less |
| `mobile/lib/presentation/widgets/timeline/timeline.widget.dart` | sticky date pill wiring + scroll tracking |
| `mobile/lib/presentation/widgets/timeline/sticky_date_pill.dart` | floating date/city pill |
| `mobile/lib/presentation/widgets/timeline/timeline_pinch_zoom.dart` | pinch zoom snaps to the `TimelineStyleConfig.zoomTiers` |
| `mobile/lib/presentation/widgets/images/thumbnail_tile.widget.dart` | tile `fit` parameter, badge declutter (backup badge only when pending), stack count chip |
| `mobile/lib/domain/services/timeline.service.dart` | per-timeline `aspectSource` / `dayCitiesSource` / `stackCountSource` sources |
| `mobile/lib/infrastructure/repositories/timeline.repository.dart` | aspect ratios, day cities, stack counts queries per timeline filter |
| `mobile/lib/data/db/main/query/merged_asset.drift` | `mergedAspectRatio`, `mergedDayCities`, `mergedStackCounts` drift queries |
| `mobile/lib/providers/infrastructure/timeline.provider.dart` | `timelineStackCountProvider` |
| `mobile/pubspec.yaml` | fork version bump |
| `.github/workflows/fork-android-apk.yml` | original GitHub Actions APK build (fork build path; the local `android-build` container is the current build path) |

### 4.0.8 (checklist round, 2026-12-23)

- `mobile/lib/domain/models/config/timeline_config.dart`, `settings_key.dart`, `app_config.dart` — new
  settings: `justifiedTilesPerRow` (2 or 3, default 3), `backupBadgesAllStates` (default false)
- `mobile/lib/widgets/settings/asset_list_settings/asset_list_layout_settings.dart`,
  `asset_list_settings.dart` — Settings pickers / switch for the above
- `mobile/lib/widgets/common/app_bar_dialog/app_bar_server_info.dart` — fork build stamp in the app info box
- `i18n/en.json` — three new strings
- `mobile/lib/presentation/widgets/timeline/timeline.state.dart` — reads `justifiedTilesPerRow`
- `mobile/lib/presentation/widgets/timeline/timeline_style.dart` — `zoomTiers = [2, 3, 4, 6]`, fork stamp constant
- `sticky_date_pill.dart` / `timeline.widget.dart` — month-bucket label, one-line pill with ellipsis, skip city when grouped by month
- `thumbnail_tile.widget.dart` — badge cap at 2, burst fallback only while counts load, backup badge setting

## Rebuild

From the Unraid host (inside the `android-build` container):

```bash
bash /apps/immich/build.sh          # build + publish to /www/immich
```

Or one-shot update: `bash /apps/immich/update-build.sh` (fetches upstream tags, rebases the
branch, bumps `mobile/pubspec.yaml`, builds and publishes).

Verify: `python3 scripts/verify_apk.py <apk> --cert-sha256 c4d3fac6b6189af2bb84ee15beddc92ff4ba331b165eada4f54b99607cec3886 --version <ver>`
(script and notes live in the Hermes `android-apk-local-build` skill).
