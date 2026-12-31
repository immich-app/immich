---
sidebar_position: 8
---

# Quality metrics

Immich is a self-hosted photo and video management solution. The goals in the
[repository README](https://github.com/immich-app/immich/blob/main/README.md) and the
[mobile README](https://github.com/immich-app/immich/blob/main/mobile/README.md) imply engineering
goals: correct backup and restore behavior, predictable performance, privacy, maintainable clients,
and documentation that matches the code and the build tasks.

This page defines the measurable quality gate for the checked-out mobile and native slice of the
repository. Every scored dimension is binary at its full-score target: 100 means every underlying
command passed, and 0 means at least one failed. Weights sum to 100. There is no partial credit and no
pass based on assertions about the repository that do not execute a check.

## Scorecard

- **Documentation integrity (15):** no broken local links or path-like references in the scoped
  docs; no marker from the removed-architecture denylist; every documented `mise` task exists.
  Evidence: `mise //mobile:quality:repo`.
- **Architecture boundary (15):** no domain file exceeds its recorded out-of-layer import count; no
  stale allowlist entry; no infrastructure-to-presentation import. Evidence:
  `mise //mobile:quality:repo`.
- **Dart static analysis (15):** `dart analyze --fatal-infos` and DCM with fatal style and warning
  diagnostics both exit 0. Evidence: `mise //mobile:analyze`.
- **Dart formatting (5):** `dart format --set-exit-if-changed` exits 0 for the mobile source scope.
  Evidence: `mise //mobile:format`.
- **Mobile tests (20):** the complete Flutter test suite exits 0. Evidence: `mise //mobile:test`.
- **Localization assets (5):** source and locale JSON parse without duplicate keys; source keys are
  sorted; Chinese coverage does not regress. Evidence: `mise //mobile:quality:repo`.
- **OpenAPI integrity (10):** OpenAPI parses, every local JSON-pointer reference resolves, and
  operation identifiers are unique. Evidence: `mise //mobile:quality:repo`.
- **Native core (10):** Rust formatting, Clippy with denied warnings, and native tests exit 0.
  Evidence: `mise //native:fmt`, `mise //native:lint`, `mise //native:test`.
- **Secret hygiene (5):** no PEM private-key block appears in tracked text files in the mobile,
  native, i18n, OpenAPI, and docs scope. Evidence: `mise //mobile:quality:repo`.

The overall score is the sum of weights for dimensions at 100. All nine dimensions must be at 100 for
a 100/100 result. A failed command makes its dimension 0 until the cause is fixed and the command is
rerun.

## Verification record

Last verified on 2026-12-31 on macOS arm64:

- **Documentation integrity (100):** 5 scoped documents, 0 issues; checker self-tests 30/30 passed.
- **Architecture boundary (100):** 0 new or stale boundary issues; 63 legacy imports in 25 files
  reported.
- **Dart static analysis (100):** `dart analyze --fatal-infos`: no issues; DCM 688 files: no issues.
- **Dart formatting (100):** `dart format --set-exit-if-changed`: 687 files, 0 changed.
- **Mobile tests (100):** Flutter suite exit 0: 1730 passed, 1 skipped.
- **Localization assets (100):** 89 locale files parsed; zh_Hans translated 2416 against
  baseline 2416; 11 missing and 3 extra reported.
- **OpenAPI integrity (100):** 204 paths, 291 operations, 461 schemas, 0 dangling references, 0
  duplicate ids.
- **Native core (100):** `cargo fmt`, Clippy with denied warnings, and 57 native tests passed.
- **Secret hygiene (100):** 1333 text files scanned, 0 private-key findings.
- **Total (100/100):** all nine dimensions passed.

The native tests required Homebrew vips 8.19.0, the test-assets submodule, and
`PKG_CONFIG_PATH` containing Homebrew's pkgconfig directories. The `mise` task wrappers were run
with `MISE_AUTO_INSTALL=0` against the installed host toolchains because an automatic install tried
to download a pinned 2.3 GB Flutter archive at about 80 kB/s.

## What the checks prevent

- Documentation is checked against the filesystem and the TOML task tables, not against expected
  strings. Path-like backticked references are resolved against the document, repository, mobile,
  and native roots; build-output paths (`build/`, `dist/`, `include/`) and package or URI identifiers
  are excluded. A removed directory, broken relative link, renamed task, or a known removed-layout
  marker (legacy module-template identifier, module/shared directory paths, old architecture
  acronym, old mobile asset i18n path) fails. This is a denylist, not semantic proof of the entire
  prose; reviewers still check new claims.
- The architecture budget is recorded as 63 out-of-layer imports in 25 domain files in
  `mobile/scripts/domain_import_allowlist.json`. Exceeding a per-file count fails, and lowering a count
  without updating the allowlist also fails so the baseline cannot silently drift. The checker also
  enforces independent ceilings of 63 imports and 25 debt files, so editing the allowlist cannot raise
  the budget. The 63 imports are displayed as legacy debt; the gate measures regression, not a claim
  that the domain layer is clean.
- The repository checker is tested against deliberately broken fixtures. Its tests assert that a
  missing path, broken relative link, stale marker, missing task (inline or in a code fence), new or
  stale architecture entry (package, relative, conditional, export, or part-of), an allowlist raising
  either debt ceiling, duplicate translation key, empty translation, dangling OpenAPI reference,
  duplicate operation identifier, and sample private key all fail.
- Localization completeness for Chinese is an observation, not hidden as a pass: if `i18n/en.json`
  has keys absent from `i18n/zh_Hans.json`, the checker reports the missing and extra counts; empty or
  whitespace-only values are reported separately and do not count as translated. Locale files are
  maintained through Weblate, so the scored criterion is no regression from the recorded baseline,
  while structural JSON and key-order checks must pass outright.
- Private-key scanning only covers text formats in the listed directories. It does not replace a
  repository-wide secret scanner in CI.

## Reproduce

```bash
mise //mobile:codegen
mise //mobile:quality:repo
mise //mobile:analyze
mise //mobile:format
mise //mobile:test
mise //native:fmt
mise //native:lint
mise //native:test
```

The repository checker is `mobile/scripts/check_quality.py`; its tests are in
`mobile/scripts/test_check_quality.py`. Both run under `mise //mobile:quality:repo`.

## Not scored yet

These product goals need runtime measurement and are intentionally excluded from the static score
rather than given a check that cannot fail:

- Backup and restore success rate, duplicate prevention, and resume behavior on real devices.
- Cold-start time, timeline scroll performance, upload throughput, memory use, and battery cost.
- Accessibility and localization quality as experienced by users.
- Release signing, update delivery, and store compliance.

They require device or end-to-end evidence and should become measured dimensions only after a
reproducible harness and thresholds exist.
