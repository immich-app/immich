# Domain Layer

The domain layer holds business models, rules, services, and utilities for the mobile app. It is the
target home for logic that is independent of UI and concrete storage or network implementations.

## Structure

- `models/`: business data classes grouped by feature (`models/album/`, `models/asset/`,
  `models/config/`).
- `services/`: business operations and orchestration.
- `utils/`: domain-specific helpers that do not depend on presentation or infrastructure in new code.

## Dependency rule

New domain code must not import package paths rooted at `lib/presentation/`, `lib/pages/`,
`lib/widgets/`, `lib/routing/`, `lib/infrastructure/`, `lib/providers/`, or `lib/repositories/`.
Presentation and infrastructure dependencies are supplied through Riverpod providers wired outside
the domain.

The migration is incomplete. Existing cross-boundary imports are counted per file in
`mobile/scripts/domain_import_allowlist.json`; adding imports beyond a recorded count fails the quality
gate, and reducing a count requires updating the allowlist in the same change. The recorded baseline is
63 imports across 25 files and is reported as debt, not as clean architecture.

```dart
final user = await ref.watch(userServiceProvider).getUser(userId);
```

Callers obtain domain services through providers; new domain code receives dependencies through
constructor parameters or provider wiring rather than constructing repositories directly. See
[Quality metrics](../../../docs/docs/developer/quality.md) for the enforced checks.
