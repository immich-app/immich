# Immich Mobile

Flutter client for the self-hosted Immich photo and video library. It uses Riverpod for state, Drift
for local SQLite storage, auto_route for navigation, pigeon for platform channels, and the Rust core
in [`../native/`](../native/README.md).

Product goals and behavior belong to the [Immich documentation](https://docs.immich.app/). Engineering
quality targets and the scorecard are documented in
[Quality metrics](../docs/docs/developer/quality.md).

## Setup

See [setup](https://docs.immich.app/developer/setup) for the mobile build environment.

## Architecture

New code follows the target layering:

1. `lib/domain/`: models, business rules, services, and utilities. New domain code must not depend on
   presentation, routing, providers, or repository implementations. See the
   [domain README](lib/domain/README.md).
2. `lib/data/`: Drift database, local stores, and server API clients. Add new data access here.
3. `lib/infrastructure/`: concrete repositories, loaders, and adapters. See the
   [infrastructure README](lib/infrastructure/README.md).
4. `lib/presentation/`: pages and widgets. Riverpod providers in `lib/providers/` wire the layers.

`lib/data/`, `lib/domain/`, `lib/infrastructure/`, and `lib/presentation/` are the target structure.
Directories such as `lib/pages/`, `lib/widgets/`, `lib/models/`, `lib/services/`, `lib/repositories/`,
`lib/entities/`, `lib/constants/`, `lib/extensions/`, and `lib/utils/` contain legacy code that is
migrated incrementally. Place platform-channel interfaces and generated bindings in `lib/platform/`,
route configuration in `lib/routing/`, and generated code in `lib/generated/`; never edit generated
files by hand.

Migration is not complete: 63 existing imports in 25 domain files cross the target boundary. They are
recorded in `mobile/scripts/domain_import_allowlist.json`; the count must not grow, and stale entries
must be removed. The limit is a debt ratchet, not a claim that the layer is clean.

## Code generation

Run `mise //mobile:codegen` after pulling or switching branches. Generated Dart, pigeon bindings,
translations, and router code are git-ignored or marked generated; never edit them manually.

## Checks

Run from the repository root:

```bash
mise //mobile:format
mise //mobile:analyze
mise //mobile:test
mise //mobile:quality:repo
```

`mise //mobile:analyze` runs `dart analyze --fatal-infos` and DCM with fatal style and warning
diagnostics. `mise //mobile:quality:repo` checks documentation integrity, architecture boundaries,
localization assets, OpenAPI structural integrity, and private-key hygiene, and runs the checker's
own tests.

[DCM](https://dcm.dev/) requires a license. Do not use an active free-tier license. A clone of a fork
must add the upstream repository as a remote for DCM license resolution:

```bash
git remote add immich git@github.com:immich-app/immich.git
```
