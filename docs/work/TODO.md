# Work Queue

Last updated: 2026-12-07. Milestones are in [`../delivery-plan.md`](../delivery-plan.md).

## M3: done

LARES-030 (module format and media-log), LARES-033 (`upstream.lock`, the `lares` shim), LARES-031 (`/setup`) and LARES-032 (backup with Restic) are done.

## M4: in progress

LARES-040 (desktop shell and the Rust read API) is done. The other M4 items stay Proposed until the maintainer marks them Ready.

### [LARES-041] [P1] [feat] Agenda in core, UI design reference and core views

- **Status:** Active
- **Origin:** design (`architecture/dashboard.md`), Q-018
- **Goal:** One agenda over every dated thing in the vault, shared by `lares today` and the dashboard. A written UI design reference, and the dashboard's core views.
- **Why now:** Every later view (LARES-042 to 044) follows the design reference. The agenda is the dashboard's main page.
- **Scope:**
  - **Agenda core (part 1):**
    - the `lares:agenda` annotation on dataset fields and JSON Schema properties, validated by doctor (unknown `lares:*` keywords are errors);
    - vault-owned un-prefixed datasets, core's reserved names and `schema.reserved-name`;
    - the core `events` dataset (`events.csv`) and annotations on `loops` and `reminders`;
    - one pure `agenda()` query with weekly, monthly and yearly recurrence;
    - `lares today` rebuilt as its today slice, with the same output;
    - demo-vault events.
  - **UI (part 2):**
    - `spec/ui.md` (STYLE-007): layout, type, colour tokens with dark mode, states and accessibility;
    - core views: Agenda (list, and a kanban for status-bearing items), Area pages from `status.md`, a registry and dataset explorer, and Data issues. Changes is LARES-043.
- **Non-goals:** month grid (post-v1), RRULE, time zones, editing from the dashboard, the Changes view, declarative views (LARES-042).
- **Acceptance criteria:**
  - doctor reports bad annotations and unknown `lares:*` keywords with fixtures;
  - the agenda expands recurrence correctly, including month ends and 29 February;
  - `lares today` gives the same results as before on the demo vault;
  - the dashboard shows the agenda and the other core views on the demo vault, with loading, empty, success and failure states, verified by `--self-test` checks and a local run on macOS.
- **Verification:** `bun run test`, fixtures, `cargo test`, `lares-dashboard --self-test`.
- **Affected areas:** core, cli, `template/` (schemas, `events.csv`), demo vault, `desktop/ui`, `spec/`, docs.
- **Dependencies:** LARES-040 (done), Q-018 (resolved).
- **Risks:** Agenda performance on large datasets, covered by the Q-008 benchmark. The status `open` list is an addition to the approved annotation shape and needs the maintainer's confirmation.
- **Blocker or question:** None.
- **Next action:** Part 1, the agenda core.
- **Owner:** implementation agent
- **Last updated:** 2026-12-07

## Later milestones: Proposed

Each item is expanded to the full format when it becomes Ready.

| ID | Pri | Title | Milestone | Depends on / blocked by |
|---|---|---|---|---|
| LARES-042 | P2 | Declarative Vega-Lite views (CSP-safe interpreter) | M4 | LARES-041 |
| LARES-043 | P2 | Changes view (git log/show via Rust) | M4 | LARES-040 |
| LARES-044 | P2 | Customization prompts | M4 | LARES-041 |
| LARES-045 | P1 | `lares serve` web mode plus the shared allow-list conformance suite | M4 | LARES-040 |
| LARES-050 | P1 | finance-ledger: mapping engine, demo-bank mapping, reconciliation, shared balances, budget view | M5 | LARES-030, LARES-042 |
| LARES-060 | P1 | `/upgrade`, `/reset-app`, change summary gate, `migrations/`; stop on a new core reserved schema name that the vault already uses, with a migration guide (spec/contract.md) | M6 | LARES-033 |
| LARES-061 | P2 | `/propose` with personal-data stripping | M6 | LARES-060 |
| LARES-070 | P3 | Landing (Astro, Vercel, no tracking) | M7 | LARES-041 |
| LARES-080 | P1 | Publish gate: Q-001, Q-010, Q-015; enable the full OS CI matrix; branch protection with required checks (CI-004); Windows checks (BitLocker and OneDrive rules, the Codex hook wrapper and `lares.cmd` under Windows) and the iCloud Desktop & Documents "on" state; the dashboard build and `--self-test` on Windows and Linux (verified only on macOS until LARES-090); backup on each OS by the maintainer (credential store save and lookup, scheduler activation and a scheduled run, failure notification: Keychain/launchd, Secret Service/systemd, Credential Manager/Task Scheduler); `SECURITY.md`; `CONTRIBUTING.md`; the README's requirements section lists **supported** (should work, Q-014) and **verified** (tested) OS versions separately, and states that the dashboard is built from source with Rust (ADR 0002, 0005) and that `lares serve` is an opt-in fallback whose risks are explained | Gate | all |

## Deferred

| ID | Title | Reason / trigger |
|---|---|---|
| LARES-090 | macOS and Windows CI matrix, including Tauri builds | Deferred until the repository is public (free Actions minutes). macOS is verified locally until then |
| LARES-091 | Propose a `react-application` profile to engineering-standards | Follow-up of ADR 0006. Do it after M4, when real conventions exist |
| LARES-092 | Propose a Tauri/Rust desktop guidance profile to engineering-standards | No Rust profile exists. Do it after M4 |
| LARES-093 | `career` and `home` modules | v1.x (ADR 0013) |
