# PR draft — not pushed

**Branch:** `fix/ios-hash-request-timeout` (from `origin/main` @ 2998cfc4a)
**Commit:** 6b9ead692 — `fix(mobile): bound iOS hash asset data request with a timeout`
**Suggested title:** `fix(mobile): time out stalled asset data requests during backup hashing`

---

## Problem

iOS backup can get permanently stuck on "Preparing files for backup" with a
fixed number of assets remaining and no error. Reproduced in the wild: a
device with ~208 unbacked-up assets showed a frozen "Preparing" counter for
multiple days while the server side was verifiably healthy (sessions active,
sync completing, upload endpoints working).

## Root cause

`NativeSyncApiImpl.hashAsset` (mobile/ios/Runner/Sync/MessagesImpl.swift)
hashes each local asset by streaming it through
`PHAssetResourceManager.requestData(for:options:dataReceivedHandler:completionHandler:)`
and awaiting a `withCheckedContinuation`. With `isNetworkAccessAllowed = true`
(iCloud-optimized originals), the Photos framework fetches the original before
the bytes flow.

`requestData` has **no timeout**. When the completion handler never fires —
typically a stalled iCloud download (flaky network, paused iCloud sync, a
large original that stops mid-transfer) — the continuation is never resumed,
the per-asset task never finishes, the task group in `hashAssets` never
completes, and the whole backup preparation phase hangs indefinitely. The
batch is the only cancellation path, so the app never surfaces an error and
never retries.

## Fix

Race each asset's data request against a wall-clock deadline inside a task
group:

- Deadline is size-aware: `PHAssetResource.valueLength` ÷ an assumed minimum
  sustained rate of 512 KiB/s, 2× margin, +60 s base; 10-minute fallback when
  the size is unknown. Healthy transfers (seconds to minutes) finish long
  before the deadline; a stalled one is cut off.
- When the deadline wins, the request task is cancelled; its
  cancellation handler calls `cancelDataRequest`, which makes Photos complete
  the request so the group is never left waiting on a dead child task.
- The asset then fails with a retryable error
  ("Timed out fetching asset data; will retry on the next backup"), logged by
  `HashService` per asset. The checksum stays unset, so the next hash run
  retries it.
- `nil` results (user cancellation via `.userCancelled`) are untouched, so
  existing cancel semantics — one cancelled asset cancels the batch — are
  preserved.

iOS 15 deployment target respected (`withTaskGroup`, `Task.sleep(nanoseconds:)`).

## Verification

- `swiftc -parse` clean (full type-check/Xcode build left to CI + simulator
  run).
- Manual test plan:
  1. Device with iCloud-optimized originals; start backup; verify normal
     hashing still completes (regression check, timeouts are generous).
  2. Force a stall (e.g. airplane mode after the fetch starts, or a weak
     link with a large 4K video) — the asset should time out with a logged
     error and the backup should resume the remaining assets instead of
     hanging.
  3. Verify a timed-out asset is re-attempted on the next backup run.

## Notes / scope

- iOS only. The Android path (`MessagesImplBase.hashAsset`) reads through the
  MediaStore content resolver and does not use an unbounded `requestData`; it
  was not changed.
- This does not change the (separate) behavior where un-hashed assets are
  silently skipped by the background upload queue; the timeout at least makes
  the stall visible and self-healing instead of permanent.
