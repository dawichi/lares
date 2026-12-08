# Work Queue

Last updated: 2026-12-07. Milestones are in [`../delivery-plan.md`](../delivery-plan.md).

## M3: done

LARES-030 (module format and media-log), LARES-033 (`upstream.lock`, the `lares` shim), LARES-031 (`/setup`) and LARES-032 (backup with Restic) are done.

## M4: in progress

LARES-040 (desktop shell and the Rust read API) and LARES-041 (agenda in core, `spec/ui.md`, core views) are done. LARES-045 (`lares serve` and the shared conformance suite) and LARES-042 (declarative Vega-Lite views) are done. LARES-043 and LARES-044 stay Proposed until the maintainer marks them Ready.

## Later milestones: Proposed

Each item is expanded to the full format when it becomes Ready.

| ID | Pri | Title | Milestone | Depends on / blocked by |
|---|---|---|---|---|
| LARES-043 | P2 | Changes view (git log/show via Rust) | M4 | LARES-040 |
| LARES-044 | P2 | Customization prompts | M4 | LARES-041 |
| LARES-050 | P1 | finance-ledger: mapping engine, demo-bank mapping, reconciliation, shared balances, budget view | M5 | LARES-030, LARES-042 |
| LARES-060 | P1 | `/upgrade`, `/reset-app`, change summary gate, `migrations/`; stop on a new core reserved schema name that the vault already uses, with a migration guide (spec/contract.md) | M6 | LARES-033 |
| LARES-061 | P2 | `/propose` with personal-data stripping | M6 | LARES-060 |
| LARES-070 | P3 | Landing (Astro, Vercel, no tracking) | M7 | LARES-041 |
| LARES-080 | P1 | Publish gate: Q-001, Q-010, Q-015; enable the full OS CI matrix; branch protection with required checks (CI-004); Windows checks (BitLocker and OneDrive rules, the Codex hook wrapper and `lares.cmd` under Windows) and the iCloud Desktop & Documents "on" state; the dashboard build and `--self-test` on Windows and Linux, including Tailwind's oxide binary resolving and building on Windows; the web-mode self-test in real browsers (Chrome, Firefox, Edge, Safari: `bun run selftest:web` uses the platform webview, WKWebView on macOS) (verified only on macOS until LARES-090); backup on each OS by the maintainer (credential store save and lookup, scheduler activation and a scheduled run, failure notification: Keychain/launchd, Secret Service/systemd, Credential Manager/Task Scheduler); `SECURITY.md`; `CONTRIBUTING.md`; a license check: the license of every installed package (`bun.lock`, `desktop/Cargo.lock`) is compatible with MIT distribution, and every piece of adapted third-party code keeps its notice and license text (`THIRD-PARTY-NOTICES.md`, `scripts/third-party-notices.test.ts`; today `harden.js` from SES, Apache-2.0); the README's requirements section lists **supported** (should work, Q-014) and **verified** (tested) OS versions separately, and states that the dashboard is built from source with Rust (ADR 0002, 0005) and that `lares serve` is an opt-in fallback whose risks are explained | Gate | all |

## Deferred

| ID | Title | Reason / trigger |
|---|---|---|
| LARES-090 | macOS and Windows CI matrix, including Tauri builds | Deferred until the repository is public (free Actions minutes). macOS is verified locally until then |
| LARES-091 | Propose a `react-application` profile to engineering-standards | Follow-up of ADR 0006. Do it after M4, when real conventions exist |
| LARES-092 | Propose a Tauri/Rust desktop guidance profile to engineering-standards | No Rust profile exists. Do it after M4 |
| LARES-093 | `career` and `home` modules | v1.x (ADR 0013) |
