# Testing and CI Strategy

**Status:** Proposed design. No tests or CI exist yet.

## Demo vault

`demo-vault/` is a complete, installed vault for an **invented persona** ("Robin Vale", a freelance illustrator, with an invented bank, "Demo Bank", and a partner sharing expenses). It is the only data used for development, tests, landing screenshots and guide examples (Decided, [0003](../decisions/0003-upstream-repository-and-demo-vault.md)). It must contain deliberately varied data: several accounts and holders, shared expenses between two people, a reconciliation checkpoint, games linked to transactions, overdue and future loops and reminders. Invalid examples live in separate fixture folders, not in the demo vault, which must pass `lares doctor` clean.

## Performance budgets (Decided)

Design scale: about 50k dataset rows (for example ten years of transactions) and about 5k notes per vault. Budget: `lares doctor --staged` under 2 s at that scale on a recent laptop. LARES-005 measures the demo vault; a generated large fixture checks the budget before M2 closes.

## Test layers (TEST-001)

| Layer | Scope | Tooling |
|---|---|---|
| Unit | Core parsers, schema subset, snapshot, `today` (injected clock), secret rules, path adapters (POSIX and Windows inputs on Linux), CSV mapping engine | `bun test`, `fast-check` for parsers |
| Contract fixtures | `fixtures/invalid/*`: each file produces exactly the expected `DataIssue` codes | `bun test` |
| CLI integration | `doctor`, `today`, `build`, `hook *` against a temporary copy of the demo vault (Git initialized), including commit blocking and push blocking | `bun test` with temp dirs |
| Allow-list conformance | One case table run against both the Rust commands and the `lares serve` API | `cargo test` + `bun test` |
| E2E (M4) | Dashboard critical views on the demo vault | Playwright against web mode, Tauri smoke test on macOS |
| Install (M3) | `/setup` steps scripted end to end into a temp home: install, build, backup to a local Restic repository, test restore | CI script |

Determinism (TEST-003): no wall-clock time (inject `Clock`), no network, no dependence on the host's Git config (tests set `user.name`, `core.hooksPath` and `init.defaultBranch` explicitly).

## CI (Decided scope: Linux-only while private)

GitHub Actions on every push and PR, **Linux only**: `bun install --frozen-lockfile`, Biome check, typecheck, `bun test`, `lares doctor --vault demo-vault`, dependency audit. Least-privilege `permissions: contents: read`, job timeouts, Bun cache (CI-005/006).

**Deferred:** a macOS and Windows matrix, including Tauri builds, switches on when the repository goes public (Actions minutes become free). Until then macOS is verified locally during development, and Windows support is kept cheap through tested adapters.
