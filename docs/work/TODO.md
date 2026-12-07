# Work Queue

Last updated: 2026-12-07. Milestones are in [`../delivery-plan.md`](../delivery-plan.md).

## M3: done

LARES-030 (module format and media-log), LARES-033 (`upstream.lock`, the `lares` shim), LARES-031 (`/setup`) and LARES-032 (backup with Restic) are done.

## M4: Ready

### [LARES-040] [P1] [feat] Desktop shell and the Rust read API

- **Status:** Active
- **Origin:** design (ADR 0005, `architecture/dashboard.md`)
- **Goal:** A Tauri v2 desktop app that builds from source in the vault. All vault reads go through Rust commands that enforce read-only access and the folder allow-list. The UI builds the snapshot with core.
- **Why now:** Every M4 view (LARES-041 to 045) reads the vault through this layer. The web mode's conformance suite (LARES-045) is defined against it.
- **Scope:**
  - **Rust read API:** `template/.lares/app/desktop/src-tauri/` with the commands `vault_list` and `vault_read_text` only (the Git commands are LARES-043). Path rules:
    - the vault root comes from the launch configuration;
    - every path is canonicalized and must stay inside the root and inside an allowed prefix;
    - escaping symlinks, `.git/` and `node_modules/` are rejected;
    - files are capped at 20 MB.
  - **Allow-list:** `manifest.yaml` `dashboard.allow`, with a schema (`sources/` excluded by default, opt-in per subfolder).
  - **The checks live in a plain Rust module with no Tauri dependency**, so they can be unit-tested without a webview.
  - **Locked down:** no Tauri plugins; the CSP from `dashboard.md`; no network.
  - **Minimal UI:** React and Vite. A `VaultReader` port over Tauri IPC (`withGlobalTauri`, so no `@tauri-apps/api` package), with core building the snapshot. One page shows the vault name and the data-issue count, proving the pipe. Views are LARES-041.
  - **Toolchain:**
    - `rust-toolchain.toml` and `rust-version` pinned;
    - `Cargo.lock` committed;
    - direct crates pinned exactly;
    - a script checks that every crate in `Cargo.lock` was published at least 14 days ago (the Bun rule's equivalent).
  - **Packaging:** the desktop app is copied by `/setup` and locked like the rest of `.lares/app/`; building it is a later `/setup` step.
- **Dependencies (planned in `architecture/dependencies.md`):**
  - Rust: `tauri` v2, `serde`, `serde_json`;
  - JavaScript: `react`, `react-dom`, `vite`, `@vitejs/plugin-react`, `@tauri-apps/cli`.
- **Non-goals:** views (LARES-041), the Git commands (LARES-043), `lares serve` (LARES-045), signed binaries, a Windows or Linux build check before LARES-090.
- **Acceptance criteria:**
  - path-rule unit tests in Rust cover `..`, absolute paths, escaping symlinks, `.git/`, `node_modules/`, `sources/` (off by default, opt-in per subfolder) and the size limit;
  - the desktop app builds and opens the demo vault on macOS (verified locally);
  - a CSP test shows that `eval` is blocked in the webview;
  - the lockfile age check passes.
- **Verification:** `cargo test` for the path rules, `bun run test`, and a local macOS build.
- **Affected areas:** `template/.lares/app/desktop/`, the manifest schema, CI, docs.
- **Dependencies:** M3 done; Q-014 (resolved).
- **Risks:**
  - Tauri's transitive crate tree is large (supply chain): the lockfile age check, `cargo audit`, and no plugins.
  - Webview differences per OS.
- **Blocker or question:** None. Answered 2026-12-07: Q-014 resolved; Rust 1.99.1 pinned in both `rust-toolchain.toml` and `rust-version`; the path rules in a crate without Tauri, tested in CI with no apt, and the full build verified locally on macOS; local cargo runs use a scratch `CARGO_HOME`, never `~/.cargo`.
- **Next action:** The path-rule crate and its tests.
- **Owner:** implementation agent
- **Last updated:** 2026-12-07

## Later milestones: Proposed

Each item is expanded to the full format when it becomes Ready.

| ID | Pri | Title | Milestone | Depends on / blocked by |
|---|---|---|---|---|
| LARES-041 | P1 | UI design reference (`spec/ui.md`, STYLE-007) and core views | M4 | LARES-040; Q-018 (agenda) |
| LARES-042 | P2 | Declarative Vega-Lite views (CSP-safe interpreter) | M4 | LARES-041 |
| LARES-043 | P2 | Changes view (git log/show via Rust) | M4 | LARES-040 |
| LARES-044 | P2 | Customization prompts | M4 | LARES-041 |
| LARES-045 | P1 | `lares serve` web mode plus the shared allow-list conformance suite | M4 | LARES-040 |
| LARES-050 | P1 | finance-ledger: mapping engine, demo-bank mapping, reconciliation, shared balances, budget view | M5 | LARES-030, LARES-042 |
| LARES-060 | P1 | `/upgrade`, `/reset-app`, change summary gate, `migrations/` | M6 | LARES-061 | P2 | `/propose` with personal-data stripping | M6 | LARES-060 |
| LARES-070 | P3 | Landing (Astro, Vercel, no tracking) | M7 | LARES-041 |
| LARES-080 | P1 | Publish gate: Q-001, Q-010, Q-015; enable the full OS CI matrix; branch protection with required checks (CI-004); Windows checks (BitLocker and OneDrive rules, the Codex hook wrapper and `lares.cmd` under Windows) and the iCloud Desktop & Documents "on" state; backup on each OS by the maintainer (credential store save and lookup, scheduler activation and a scheduled run, failure notification: Keychain/launchd, Secret Service/systemd, Credential Manager/Task Scheduler); `SECURITY.md`; `CONTRIBUTING.md`; the README's requirements section lists **supported** (should work, Q-014) and **verified** (tested) OS versions separately, and states that the dashboard is built from source with Rust (ADR 0002, 0005) and that `lares serve` is an opt-in fallback whose risks are explained | Gate | all |

## Deferred

| ID | Title | Reason / trigger |
|---|---|---|
| LARES-090 | macOS and Windows CI matrix, including Tauri builds | Deferred until the repository is public (free Actions minutes). macOS is verified locally until then |
| LARES-091 | Propose a `react-application` profile to engineering-standards | Follow-up of ADR 0006. Do it after M4, when real conventions exist |
| LARES-092 | Propose a Tauri/Rust desktop guidance profile to engineering-standards | No Rust profile exists. Do it after M4 |
| LARES-093 | `career` and `home` modules | v1.x (ADR 0013) |
