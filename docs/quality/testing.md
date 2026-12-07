# Testing and CI Strategy

**Status:** M1 implemented: unit, property, contract-fixture and CLI integration tests run with `bun run test`; Linux CI runs on every push (first run green on 2026-12-07). E2E and install tests are still proposed.

## Demo vault

`demo-vault/` is a complete, installed vault for an **invented persona** ("Robin Vale", a freelance illustrator, with an invented bank, "Demo Bank", and a partner sharing expenses). It is the only data used for development, tests, landing screenshots and guide examples (Decided, [0003](../decisions/0003-upstream-repository-and-demo-vault.md)). It must contain deliberately varied data: several accounts and holders, shared expenses between two people, a reconciliation checkpoint, games linked to transactions, overdue and future loops and reminders. Invalid examples live in separate fixture folders, not in the demo vault, which must pass `lares doctor` clean.

## Performance budgets (Decided)

Design scale: about 50k dataset rows (for example ten years of transactions) and about 5k notes per vault. Budget: `lares doctor --staged` under 2 s at that scale on a recent laptop.

Measured 2026-12-07 on an Apple M4 laptop (Bun 1.4.4, full `doctor`, not just staged files):

| Vault | Files | In-process | Wall clock incl. Bun startup |
|---|---|---|---|
| `demo-vault/` | 21 | 8 ms | about 30 ms |
| Generated design-scale vault (`bun run bench:doctor`: 50k dataset rows, 5k typed notes) | 5,021 | 268 ms | 290–310 ms |

A full check at design scale is about 7× under the budget for the staged-only check. Re-measure with `bun run bench:doctor` after changes to parsing or validation.

## Where tests live

- `template/.lares/app/*/test/`: **self-contained** unit tests. They are copied into every user's vault with the app, so they must not reference `fixtures/`, `demo-vault/` or anything else that only exists upstream.
- `tests/`: **upstream-only** tests: contract fixtures, the demo vault, the issue catalog, and CLI integration (spawning `lares doctor` on composed fixture vaults in temp dirs). Shared helpers are in `tests/helpers.ts`.
- `scripts/*.test.ts`: tests for repository scripts and the Biome architecture rules.

## Test layers (TEST-001)

| Layer | Scope | Tooling |
|---|---|---|
| Unit | Core parsers, schema subset, snapshot, `today` (injected clock), secret rules, path adapters (POSIX and Windows inputs on Linux), CSV mapping engine | `bun test`, `fast-check` for parsers |
| Contract fixtures | `fixtures/invalid/*`: each file produces exactly the expected `DataIssue` codes | `bun test` |
| CLI integration | `doctor` on every composed fixture vault and the demo vault (`tests/cli-doctor.test.ts`); safety checks on temporary Git vaults (`cli/test/safety.test.ts`); `today`, `build`, `hook *` including commit and push blocking (M2) | `bun test` with temp dirs |
| Secret-scan fixtures | True and false positives per rule (`fixtures/secrets/`, rules in [`../security/secret-scan.md`](../security/secret-scan.md)) | `bun test` |
| Hook commands | pre-write, pre-bash policy table, post-write, turn-end in temporary Git vaults (success, blocked with continue, give-up after 2 retries, user edits kept out), session-start (`cli/test/hook.test.ts`, `core/test/bash-policy.test.ts`) | `bun test` |
| Platform fixtures | Recorded probe output for synced folders, FDE and source history (`fixtures/platform/`, rules in [`../security/platform-checks.md`](../security/platform-checks.md)) | `bun test` on Linux for all three OSes |
| Allow-list conformance | One case table run against both the Rust commands and the `lares serve` API | `cargo test` + `bun test` |
| E2E (M4) | Dashboard critical views on the demo vault | Playwright against web mode, Tauri smoke test on macOS |
| Install (M3) | `/setup` steps scripted end to end into a temp home: install, build, backup to a local Restic repository, test restore | CI script |

Determinism (TEST-003): no wall-clock time (inject `Clock`), no network, no dependence on the host's Git config (tests set `user.name`, `core.hooksPath` and `init.defaultBranch` explicitly).

## CI (Decided scope: Linux-only while private)

GitHub Actions on every push and PR, **Linux only**: `bun install --frozen-lockfile`, `bun run check` (Biome, links, demo sync), typecheck, `bun run test`, `bun audit --audit-level=high`, `lares doctor --only contract --vault demo-vault`. Configured in `.github/workflows/ci.yml`. Branch protection (required checks, CI-004) is not available for private repositories on the current plan and is part of the publish gate. Least-privilege `permissions: contents: read`, job timeouts, Bun cache (CI-005/006).

**Deferred:** a macOS and Windows matrix, including Tauri builds, switches on when the repository goes public (Actions minutes become free). Until then macOS is verified locally during development, and Windows support is kept cheap through tested adapters.
