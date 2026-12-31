# Infrastructure Layer

Infrastructure contains concrete adapters around external systems and storage. It implements the
interfaces that the rest of the app consumes through providers.

## Structure

- `repositories/`: platform-backed repositories.
- `loaders/`: loading adapters used by repositories and services.
- `utils/`: helpers specific to concrete infrastructure implementations.

New data access belongs under `lib/data/` (Drift database, local stores, and server API clients).
Repositories in this directory are migrated to `lib/data/` incrementally; the two locations coexist
during migration.

## Dependency rule

New infrastructure code must not depend on presentation code under `lib/presentation/`, `lib/pages/`,
`lib/widgets/`, or `lib/routing/`. Presentation code reaches infrastructure through Riverpod
providers.

Domain services must not gain new imports of concrete infrastructure types. Existing imports are
tracked by `mobile/scripts/domain_import_allowlist.json` and enforced by `mise //mobile:quality:repo`.
See [Quality metrics](../../../docs/docs/developer/quality.md) for the scorecard and migration rules.
