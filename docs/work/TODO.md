# Work Queue

Last updated: 2026-12-07. Milestones are in [`../delivery-plan.md`](../delivery-plan.md).

## M3: Ready (in this order)

LARES-030 (module format and media-log), LARES-033 (`upstream.lock`, the `lares` shim) and LARES-031 (`/setup`) are done, and ADR 0015 is accepted. LARES-032 (backup) is Ready. LARES-032 becomes Ready once LARES-031 lands.

### [LARES-032] [P1] [feat] Backup with Restic

- **Status:** Ready (since LARES-031 landed)
- **Origin:** design (ADR 0004, `operations/backup.md`)
- **Goal:** Encrypted backups to the user's targets, on a schedule, verified by a test restore, with freshness checked by `doctor`.
- **Why now:** The M3 exit criterion includes a backup and a test restore; no real data goes in before backups work.
- **Scope:**
  - `lares backup run|status|check`, a thin Restic wrapper;
  - the password via the OS credential store (`RESTIC_PASSWORD_COMMAND`, Q-006);
  - targets by name in `manifest.yaml`;
  - the excludes: `derived/`, `node_modules/` and `.lares/state/`;
  - a status file;
  - schedulers on three OSes (launchd, systemd user timer, Task Scheduler);
  - a failure notification;
  - backup freshness in `doctor`;
  - a test restore into a temporary directory;
  - `/setup` integration.
- **CI:** Restic from a pinned official GitHub release binary, with its SHA-256 verified in the workflow (no apt; 14-day age rule).
- **Non-goals:** cloud-provider-specific credentials beyond what Restic supports natively.
- **Acceptance criteria:**
  - an end-to-end backup to a local repository in a temporary directory, followed by a test restore that matches the vault byte for byte;
  - `doctor` reports a stale or missing backup;
  - the scheduler definitions are generated and tested as text on Linux.
- **Verification:** `bun run test`, the e2e script.
- **Affected areas:** cli, `template/`, `setup/SETUP.md`, CI, docs.
- **Dependencies:** LARES-031 (done).
- **Risks:** The credential store differs per OS; Windows is not verifiable before the publish gate.
- **Blocker or question:** Anything touching a real credential store, scheduler or home directory stops for the maintainer first.
- **Next action:** Pin the Restic release (14 days old or more) and its checksum.
- **Owner:** implementation agent
- **Last updated:** 2026-12-07

## Later milestones: Proposed

Each item is expanded to the full format when it becomes Ready.

| ID | Pri | Title | Milestone | Depends on / blocked by |
|---|---|---|---|---|
| LARES-041 | P1 | UI design reference (`spec/ui.md`, STYLE-007) and core views | M4 | LARES-040 |
| LARES-042 | P2 | Declarative Vega-Lite views (CSP-safe interpreter) | M4 | LARES-041 |
| LARES-043 | P2 | Changes view (git log/show via Rust) | M4 | LARES-040 |
| LARES-044 | P2 | Customization prompts | M4 | LARES-041 |
| LARES-045 | P1 | `lares serve` web mode plus the shared allow-list conformance suite | M4 | LARES-040 |
| LARES-050 | P1 | finance-ledger: mapping engine, demo-bank mapping, reconciliation, shared balances, budget view | M5 | LARES-030, LARES-042 |
| LARES-060 | P1 | `/upgrade`, `/reset-app`, change summary gate, `migrations/` | M6 | LARES-061 | P2 | `/propose` with personal-data stripping | M6 | LARES-060 |
| LARES-070 | P3 | Landing (Astro, Vercel, no tracking) | M7 | LARES-041 |
| LARES-080 | P1 | Publish gate: Q-001, Q-010, Q-015; enable the full OS CI matrix; branch protection with required checks (CI-004); Windows checks (BitLocker and OneDrive rules, the Codex hook wrapper and `lares.cmd` under Windows) and the iCloud Desktop & Documents "on" state; `SECURITY.md`; `CONTRIBUTING.md` | Gate | all |

## Deferred

| ID | Title | Reason / trigger |
|---|---|---|
| LARES-090 | macOS and Windows CI matrix, including Tauri builds | Deferred until the repository is public (free Actions minutes). macOS is verified locally until then |
| LARES-091 | Propose a `react-application` profile to engineering-standards | Follow-up of ADR 0006. Do it after M4, when real conventions exist |
| LARES-092 | Propose a Tauri/Rust desktop guidance profile to engineering-standards | No Rust profile exists. Do it after M4 |
| LARES-093 | `career` and `home` modules | v1.x (ADR 0013) |
