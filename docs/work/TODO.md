# Work Queue

Last updated: 2026-12-07. Milestones are in [`../delivery-plan.md`](../delivery-plan.md).

## First implementation slice (M1): Ready

The first slice is **LARES-001 → LARES-005**, done in order. When finished: `bun install --frozen-lockfile && bun run check && bun run typecheck && bun test && bun run lares doctor --vault demo-vault` passes locally and in Linux CI, and `fixtures/invalid/` produces exactly the expected issue codes.

### [LARES-001] [P1] [chore] Repository scaffold and Linux CI

- **Status:** Active: committed and verified locally. CI has not run yet (no remote). Remove this item once CI has passed once.
- **Origin:** design
- **Goal:** A Bun workspace that later code drops into, with the standards' strictness and CI from the first commit.
- **Why now:** Everything else depends on it.
- **Scope:** root `package.json` (`packageManager` pins Bun), workspaces for `template/.lares/app/core` and `template/.lares/app/cli`, a shared `tsconfig` (strict + TS-009 + TS-010 + `exactOptionalPropertyTypes`), `biome.json` (including the restricted-import rule that keeps core free of Bun, Node and `fs`), `bun test` setup, scripts `check`, `typecheck`, `test`, `lares`. GitHub Actions on Linux: frozen install, check, typecheck, test, doctor on the demo vault (doctor added in LARES-005), `permissions: contents: read`, job timeout. Lifecycle scripts disabled (`trustedDependencies` empty). Update `docs/AGENTS.md` verification commands.
- **Non-goals:** Tauri, React, macOS or Windows CI.
- **Acceptance criteria:**
  - A clean clone runs all scripts successfully with zero tests.
  - Importing `node:fs` or `bun` from core fails `bun run check`.
  - CI runs on push and PR and fails on lockfile mismatch.
- **Verification:** run the scripts locally; push only with maintainer approval, then observe CI.
- **Affected areas:** repo root, `.github/workflows/`, `template/.lares/app/`, `docs/AGENTS.md`
- **Dependencies:** None
- **Risks:** Over-configuring early. Keep it minimal.
- **Blocker or question:** None
- **Next action:** Create `package.json` and the `tsconfig`.
- **Owner:** implementation agent
- **Last updated:** 2026-12-07

### [LARES-002] [P1] [feature] Demo vault v0 and invalid fixtures

- **Status:** Ready
- **Origin:** design
- **Goal:** Realistic fictional data to develop core against.
- **Why now:** Core is built against it (ADR 0003).
- **Scope:** `demo-vault/` with `AGENTS.md`, `about/` (fictional persona Robin Vale), `loops.md`, `reminders.md`, `decisions.md` registries, one area with `status.md` (typed note), a `media-log` games dataset plus its Table Schema, and the core schemas in `.lares/schemas/`. `fixtures/invalid/` with one minimal case per issue code (bad frontmatter, unknown type, missing registry column, extra column allowed, bad enum, bad date, duplicate primary key, broken foreign key, malformed CSV).
- **Non-goals:** finance-ledger data, the dashboard, full module packaging (LARES-030).
- **Acceptance criteria:**
  - No real personal data. All names, institutions and numbers are invented.
  - Every invalid fixture documents its expected issue code.
- **Verification:** review; LARES-005 doctor run.
- **Affected areas:** `demo-vault/`, `fixtures/`
- **Dependencies:** LARES-001; Q-005 (prototype an answer)
- **Risks:** Data too thin to exercise edge cases.
- **Blocker or question:** None
- **Next action:** Write the persona and registries.
- **Owner:** implementation agent
- **Last updated:** 2026-12-07

### [LARES-003] [P1] [feature] Core parsers: frontmatter, registries, CSV

- **Status:** Ready
- **Origin:** design
- **Goal:** Pure functions that turn file text into typed structures with located issues.
- **Scope:** `VaultPath` type and normalization (POSIX and Windows inputs), frontmatter parsing (`yaml`), GFM registry table parsing with header-name matching, an RFC 4180 CSV parser, the `DataIssue` model with stable codes and locations. Property-based tests for CSV and path normalization.
- **Non-goals:** schema validation (LARES-004).
- **Acceptance criteria:** core imports no runtime APIs; parsers never throw on malformed input (they return issues); Windows-path tests pass on Linux.
- **Verification:** `bun test`, `bun run check`
- **Affected areas:** `template/.lares/app/core/`, `docs/architecture/dependencies.md`
- **Dependencies:** LARES-001
- **Risks:** GFM table edge cases. Decide between a dependency and a hand-written parser with tests, and record the choice in the dependency budget.
- **Blocker or question:** None
- **Next action:** Define `DataIssue` and the codes.
- **Owner:** implementation agent
- **Last updated:** 2026-12-07

### [LARES-004] [P1] [feature] Schema validation: JSON Schema (eval-free) and Frictionless subset

- **Status:** Ready
- **Origin:** design
- **Goal:** Validate typed notes, registry rows and datasets against in-vault schemas.
- **Scope:** choose the eval-free validator (Q-012, ADR 0016) and record it; implement the Frictionless subset (Q-004), including composite primary keys and cross-dataset foreign keys; exact decimal handling; write `spec/contract.md` with the supported subset.
- **Non-goals:** module namespacing (LARES-030).
- **Acceptance criteria:** each fixture yields the expected issue code; no `eval`/`new Function` in the bundle (test scans the code); the subset is documented.
- **Verification:** `bun test`
- **Affected areas:** core, `spec/contract.md`, `docs/architecture/dependencies.md`, ADR 0016 (propose acceptance)
- **Dependencies:** LARES-003
- **Risks:** Validator spec coverage gaps.
- **Blocker or question:** Q-012 is resolved inside this item and needs maintainer approval of the chosen library.
- **Next action:** Compare the candidate validators.
- **Owner:** implementation agent
- **Last updated:** 2026-12-07

### [LARES-005] [P1] [feature] Snapshot and `lares doctor` (contract checks)

- **Status:** Ready
- **Origin:** design
- **Goal:** The first usable command: validate a whole vault.
- **Scope:** `buildSnapshot`, `validate`; CLI with a Bun `VaultReader`, the `lares` script, `doctor [--vault] [--json]` exit codes (0 clean, 1 errors), human output grouped by file; CI step on the demo vault.
- **Non-goals:** safety checks (LARES-010), `--staged` (LARES-014), the global shim install (M3).
- **Acceptance criteria:** the demo vault is clean; each invalid fixture vault fails with the expected codes; runtime measured on the demo vault and recorded against the performance budget in `docs/quality/testing.md`.
- **Verification:** `bun run lares doctor --vault demo-vault`, `bun test`, CI
- **Affected areas:** core, cli, CI
- **Dependencies:** LARES-002, LARES-004
- **Risks:** None notable
- **Blocker or question:** None
- **Next action:** Implement the snapshot.
- **Owner:** implementation agent
- **Last updated:** 2026-12-07

## Later milestones: Proposed

Each item is expanded to the full format when it becomes Ready.

| ID | Pri | Title | Milestone | Depends on / blocked by |
|---|---|---|---|---|
| LARES-010 | P1 | `doctor` safety checks: no remote, synced-folder detection, FDE detection, hooks path, Bun version, immutable `sources/` (platform adapters with tests) | M2 | LARES-005, Q-013 |
| LARES-011 | P2 | `lares today` with an injected clock | M2 | LARES-005 |
| LARES-012 | P2 | `lares build` → `derived/` | M2 | LARES-005 |
| LARES-013 | P1 | `lares hook` commands: pre-write, pre-bash, post-write, turn-end, session-start; the secret-scan rule set | M2 | Q-017 |
| LARES-014 | P1 | Git floor: `pre-commit` (`doctor --staged` plus scan), `pre-push` block, install helper | M2 | LARES-013 |
| LARES-020 | P1 | Claude Code adapter; re-verify the capability table | M2 | LARES-013, Q-002 |
| LARES-021 | P1 | Codex adapter, including the hook-trust walkthrough; re-verify the capability table | M2 | LARES-013, Q-002 |
| LARES-030 | P1 | Module format and the media-log module; `spec/` | M3 | Q-011 |
| LARES-031 | P1 | `template/`, `setup/SETUP.md`, `upstream.lock` writer, `lares` shim install | M3 | LARES-030 |
| LARES-032 | P1 | Backup: Restic wrapper, schedulers (3 OS), status file, notifications, test restore | M3 | LARES-031 |
| LARES-040 | P1 | Tauri app skeleton: Rust allow-list commands, CSP, capability config test | M4 | Q-014 |
| LARES-041 | P1 | UI design reference (`spec/ui.md`, STYLE-007) and core views | M4 | LARES-040 |
| LARES-042 | P2 | Declarative Vega-Lite views (CSP-safe interpreter) | M4 | LARES-041 |
| LARES-043 | P2 | Changes view (git log/show via Rust) | M4 | LARES-040 |
| LARES-044 | P2 | Customization prompts | M4 | LARES-041 |
| LARES-045 | P1 | `lares serve` web mode plus the shared allow-list conformance suite | M4 | LARES-040 |
| LARES-050 | P1 | finance-ledger: mapping engine, demo-bank mapping, reconciliation, shared balances, budget view | M5 | LARES-030, LARES-042 |
| LARES-060 | P1 | `/upgrade`, `/reset-app`, change summary gate, `migrations/` | M6 | LARES-031 |
| LARES-061 | P2 | `/propose` with personal-data stripping | M6 | LARES-060 |
| LARES-070 | P3 | Landing (Astro, Vercel, no tracking) | M7 | LARES-041 |
| LARES-080 | P1 | Publish gate: Q-001, Q-010, Q-015; enable the full OS CI matrix; `SECURITY.md`; `CONTRIBUTING.md` | Gate | all |

## Deferred

| ID | Title | Reason / trigger |
|---|---|---|
| LARES-090 | macOS and Windows CI matrix, including Tauri builds | Deferred until the repository is public (free Actions minutes). macOS is verified locally until then |
| LARES-091 | Propose a `react-application` profile to engineering-standards | Follow-up of ADR 0006. Do it after M4, when real conventions exist |
| LARES-092 | Propose a Tauri/Rust desktop guidance profile to engineering-standards | No Rust profile exists. Do it after M4 |
| LARES-093 | `career` and `home` modules | v1.x (ADR 0013) |
