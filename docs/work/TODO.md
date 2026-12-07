# Work Queue

Last updated: 2026-12-07. Milestones are in [`../delivery-plan.md`](../delivery-plan.md).

## M2: Ready

LARES-010 (doctor safety checks), LARES-013 (hook commands, secret scan), LARES-014 (Git floor), LARES-020 (Claude Code adapter) and LARES-021 (Codex adapter) are done. No M2 item is Ready: LARES-011 and LARES-012 stay Proposed.

## Later milestones: Proposed

Each item is expanded to the full format when it becomes Ready.

| ID | Pri | Title | Milestone | Depends on / blocked by |
|---|---|---|---|---|
| LARES-011 | P2 | `lares today` with an injected clock | M2 | LARES-005 |
| LARES-012 | P2 | `lares build` → `derived/` | M2 | LARES-005 |
| LARES-030 | P1 | Module format and the media-log module; `spec/` | M3 | Q-011 |
| LARES-031 | P1 | `template/`, `setup/SETUP.md`, `upstream.lock` writer, `lares` shim install, agent adapter install (`.claude/settings.json`, `.codex/hooks.json` with the trust walkthrough) and skill links (Q-002) | M3 | LARES-030 |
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
| LARES-080 | P1 | Publish gate: Q-001, Q-010, Q-015; enable the full OS CI matrix; branch protection with required checks (CI-004); Windows checks (BitLocker and OneDrive rules, the Codex hook wrapper under Windows) and the iCloud Desktop & Documents "on" state; `SECURITY.md`; `CONTRIBUTING.md` | Gate | all |

## Deferred

| ID | Title | Reason / trigger |
|---|---|---|
| LARES-090 | macOS and Windows CI matrix, including Tauri builds | Deferred until the repository is public (free Actions minutes). macOS is verified locally until then |
| LARES-091 | Propose a `react-application` profile to engineering-standards | Follow-up of ADR 0006. Do it after M4, when real conventions exist |
| LARES-092 | Propose a Tauri/Rust desktop guidance profile to engineering-standards | No Rust profile exists. Do it after M4 |
| LARES-093 | `career` and `home` modules | v1.x (ADR 0013) |
