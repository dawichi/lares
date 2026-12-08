# Delivery Plan

**Status:** Proposed sequencing. Milestones are built and tested in this repository against `demo-vault/` only.

| Milestone | What | Done when |
|---|---|---|
| **M1: Contract core** (done) | Repo scaffold, demo vault v0, core parsers, schema validation, snapshot, `lares doctor` (contract part) | `lares doctor --only contract --vault demo-vault` is clean, the invalid fixtures produce the expected issues, CI is green |
| **M2: CLI and hooks** (done) | `doctor` safety checks (remote, synced folder, FDE, hooks), `today`, `build`, `lares hook *`, Git floor, Claude Code and Codex adapters | A bad commit is blocked, `git push` is blocked, the capability table is verified |
| **M3: Template, modules, setup, backup** (done) | `spec/`, `template/`, module format and media-log, `setup/SETUP.md`, `upstream.lock`, Restic and schedulers, test restore | A fresh temp home is set up from a local tag with `/setup`, including a backup and a test restore |
| **M4: Dashboard** (done: desktop shell, read API, agenda, core views, web mode, declarative views, the Changes view and customization prompts) | Tauri + React app, Rust allow-list, core views, declarative Vega-Lite views, Changes, Data issues, customization prompts, web mode | The dashboard runs on macOS against the demo vault; allow-list conformance and e2e tests pass |
| **M5: finance-ledger** (done) | Mapping engine, demo-bank mapping, reconciliation, shared balances, cross-dataset foreign keys, budget module view | The demo ledger reconciles; the budget view renders |
| **M6: Evolution** (done) | `/upgrade`, `/reset-app`, `/propose`, `migrations/`, the change summary gate | Upgrading the demo vault across two local tags with a local customization works; conflicts stop |
| **M7: Landing** | Astro landing on Vercel with demo-vault screenshots | Deployed, no third-party requests |
| **Publish gate** | Signing fingerprints published, Q-010 and Q-015 resolved; full CI matrix enabled; branch protection with required CI checks on `main` (CI-004); the Windows platform rules, the Codex hook wrapper and `.lares/bin/lares.cmd` verified on Windows, and iCloud Desktop & Documents verified in its "on" state; a stranger can complete `/setup`; demo vault doctor-clean; dashboard on macOS; ideally a beta migration validated | Maintainer approves making the repository public |
