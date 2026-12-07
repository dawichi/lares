# Work Queue

Last updated: 2026-12-07. Milestones are in [`../delivery-plan.md`](../delivery-plan.md).

## M3: Ready (in this order)

LARES-030 (module format and media-log) and LARES-033 (`upstream.lock`, the `lares` shim) are done, and ADR 0015 is accepted. LARES-031 is next. LARES-032 becomes Ready once LARES-031 lands.

### [LARES-031] [P1] [feat] Template assembly and `/setup`

- **Status:** Ready
- **Origin:** design (journey J1)
- **Goal:** An agent following `setup/SETUP.md` turns a tagged release into a working vault.
- **Why now:** It is the M3 exit criterion.
- **Scope:**
  - assembling `template/` plus chosen modules into a vault, filling the install date into scaffold dates;
  - `setup/SETUP.md` (interview, plan, checks);
  - `git init` without a remote, the vault `.gitignore` (`derived/`, `.lares/state/`, `node_modules/`);
  - `lares hooks install`;
  - agent adapter install (`.claude/settings.json`, `.codex/hooks.json` with the hook-trust walkthrough);
  - skill links (Q-002);
  - `upstream.lock` and `manifest.yaml` writing;
  - a forwarder to `.lares/bin/lares` on the user's `PATH`;
  - the first commit.
- **Non-goals:** backup (LARES-032), the desktop app build (M4).
- **Acceptance criteria:** an end-to-end script sets up a vault into a temporary home directory from a local tag, and the result is doctor-clean with hooks and adapters installed.
  - The tag is created only inside a throwaway clone of this repository.
  - The clone is deleted at the end.
  - Nothing reaches this repository or `origin`.
- **Verification:** `bun run test` (end-to-end script).
- **Affected areas:** `setup/`, `template/`, cli, docs.
- **Dependencies:** LARES-030, LARES-033.
- **Risks:** An agent-driven guide is hard to test fully. The scripted part is tested; the interview is reviewed by reading.
- **Blocker or question:** None
- **Next action:** Start after LARES-033.
- **Owner:** implementation agent
- **Last updated:** 2026-12-07

## Later milestones: Proposed

Each item is expanded to the full format when it becomes Ready.

| ID | Pri | Title | Milestone | Depends on / blocked by |
|---|---|---|---|---|
| LARES-032 | P1 | Backup: Restic wrapper, schedulers (3 OS), status file, notifications, test restore | M3 | LARES-040 | P1 | Tauri app skeleton: Rust allow-list commands, CSP, capability config test | M4 | Q-014 |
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
