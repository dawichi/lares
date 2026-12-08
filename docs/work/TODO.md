# Work Queue

Last updated: 2026-12-08. Milestones are in [`../delivery-plan.md`](../delivery-plan.md).

## M3: done

LARES-030 (module format and media-log), LARES-033 (`upstream.lock`, the `lares` shim), LARES-031 (`/setup`) and LARES-032 (backup with Restic) are done.

## M4: done

LARES-040 (desktop shell and the Rust read API) and LARES-041 (agenda in core, `spec/ui.md`, core views) are done. LARES-045 (`lares serve` and the shared conformance suite) and LARES-042 (declarative Vega-Lite views) are done. LARES-043 (Changes view) and LARES-044 (customization prompts) are done: M4's items are complete.

### [LARES-043] [P2] [feat] Changes view: the vault's Git history, read through Rust

- **Status:** Done (2026-12-08)
- **Origin:** design (`architecture/dashboard.md`), ADR 0001 (Git is the review surface), ADR 0017 (one commit per agent turn), SEC-004, API-005
- **Goal:** The dashboard shows what changed in the vault and who changed it (an agent turn or the user), with each file's diff, without exposing anything the allow-list hides.
- **Why now:** Marked Ready by the maintainer (2026-12-08). Agents commit every turn (ADR 0017); the user needs one place to review those commits.
- **Scope:**
  - **Rust (`desktop/vault-access`, std only):** three fixed-argument Git reads, never through a shell:
    - `git_log(skip, limit)`: paginated commits of `HEAD` (oid, parents, author, date, subject, agent trailer);
    - `git_commit(oid)`: one commit's message and changed files (status, added and deleted lines); files the allow-list hides are only counted;
    - `git_diff(oid, path)`: the patch of one allowed, changed file, capped in size.
  - **Git hardening:**
    - `GIT_DIR` is the vault's own `.git` folder, so a parent repository is never read;
    - the environment is cleared, with no system or global Git config;
    - `--no-ext-diff`, `--no-textconv` and `--no-show-signature`, so no repository config or attribute can run a program; literal pathspecs and no replace objects;
    - commit ids must be full hex ids of commits in `HEAD`'s history;
    - a timeout and an output cap on every call.
  - **Web mode:** the same three calls in `lares serve` (TS port), with the shared conformance suite extended to Git (a scripted repository with fixed dates, run by Rust, TS and HTTP).
  - **UI:** a Changes page (commits by day, agent or user, paginated) and a commit page (message, files, lazy per-file diffs), following `spec/ui.md`.
  - **ADR 0017 gap:** turn-end commits gain the agent-name trailer the ADR describes (`Lares-Agent: <agent>`), shown in the view.
- **Non-goals:** reverting or any other write; diffs against the working tree; blame; search; branches other than `HEAD`; rename detection (a rename shows as a delete and an add, each filtered on its own).
- **Acceptance criteria:**
  - a path the allow-list hides never appears in a file list or a diff (name or content), including through renames, merges and root commits. Commit messages are shown as written;
  - repository config that would run a program (`diff.external`, a `textconv` driver, `log.showSignature`, `core.fsmonitor`) runs nothing, proven by tests;
  - a vault folder inside another repository shows no history;
  - Rust, TS and HTTP pass the same Git conformance cases;
  - the Changes view works on a Git copy of the demo vault, with loading, empty, ready and failed states, in `--self-test` and `selftest:web`.
- **Verification:** `cargo test`, `bun run test`, `lares-dashboard --self-test`, `bun run selftest:web`.
- **Affected areas:** `desktop/vault-access`, `desktop/src-tauri`, `desktop/ui`, `cli/src/serve`, `cli/src/hook.ts`, `fixtures/conformance`, `spec/ui.md`, docs.
- **Dependencies:** LARES-040, LARES-045 (done).
- **Risks:** Git versions differ by platform: the calls need Git 2.32 or later (`GIT_CONFIG_GLOBAL`). Git on Windows is a LARES-080 check.
- **Blocker or question:** None.
- **Next action:** None. Done: Rust, TS and HTTP pass the 35 shared Git cases, and the hostile config runs nothing; desktop self-test 38/38, web 35/35, on a Git copy of the demo vault.
- **Owner:** implementation agent
- **Last updated:** 2026-12-08

### [LARES-044] [P2] [feat] Customization prompts

- **Status:** Done (2026-12-08)
- **Origin:** design (`architecture/dashboard.md`, J5), maintainer decision 2026-12-08
- **Goal:** Dashboard buttons give the user a copy-paste prompt for their own agent, pre-filled with the vault's real sources, so they can add or change views and agenda sources without knowing the formats.
- **Why now:** Marked Ready by the maintainer (2026-12-08). The last M4 item.
- **Decision (maintainer, 2026-12-08):** the design asked agents to edit dashboard code under `.lares/app/` and declare it in `CUSTOM.md`, which `lares hook pre-write` denies. Prompts ask only for view files and schema changes. A request they can't meet is answered plainly, never worked around. Code customization by agents is Q-019 (M6). Humans may still edit the code by hand.
- **Scope:**
  - core `customize.ts`: four prompts (new view on a page or an area, customize a view, add a date source), each with the user's request, the vault's datasets and registries with their fields, the format and an example;
  - UI: a panel showing the full prompt, with a "Copy prompt" button and a select-for-manual-copy fallback;
  - docs: J5 in `dashboard.md`, `spec/ui.md`, `vision.md`, Q-019.
- **Non-goals:** writing anything from the dashboard; sending prompts anywhere; code customization.
- **Acceptance criteria:**
  - every path any generated prompt names passes the real pre-write hook, on the demo vault and on a vault with no views (`cli/test/customize.test.ts`);
  - no prompt mentions `.lares/app` or `CUSTOM.md`; every prompt has the stop instruction;
  - the panel opens with the prompt in both modes (`--self-test`, `selftest:web`).
- **Verification:** `bun run test`, `bun run selftest:desktop`, `bun run selftest:web`.
- **Affected areas:** core, `desktop/ui`, `spec/ui.md`, docs.
- **Dependencies:** LARES-041, LARES-042 (done).
- **Risks:** Clipboard access differs by webview; the fallback selects the text. Pressing "Copy prompt" by hand is a LARES-080 check.
- **Blocker or question:** None (Q-019 is for M6).
- **Next action:** None.
- **Owner:** implementation agent
- **Last updated:** 2026-12-08

## M5: done

### [LARES-050] [P1] [feat] finance-ledger: one household ledger with imports, reconciliation, shared balances and a budget view

- **Status:** Done (2026-12-08)
- **Origin:** ADR 0013, `architecture/vault-and-contract.md`, `product/module-ideas.md`; maintainer decisions 2026-12-08
- **Goal:** The second v1 module, proving cross-dataset references, deterministic imports, reconciliation, shared balances and a module page. Normative spec: [`spec/finance-ledger.md`](../../spec/finance-ledger.md).
- **Why now:** Marked Ready by the maintainer (2026-12-08); M4 is done.
- **Decisions (maintainer, 2026-12-08):**
  - **Importers:** declarative mappings only, run by a core engine. Two documented import paths, mappings and the user's agent, both ending in schema validation and doctor. Every import shows a dry-run preview; a row that fails to parse is an error, never skipped; re-importing doesn't duplicate (dedupe key, tested).
  - **`lares import` writes,** with the exact pre-write functions (tested), only engine rows, only to a dataset marked as an import target, only from `sources/`; atomic (tested for interruption); a `Lares-Import:` trailer with the mapping and the source's SHA-256, shown in Changes.
  - **The budget view is built into the app** (ADR 0015 amendment, a v1 exception revisited with Q-019): same read API and allow-list, nothing vault-specific, no route without the module. Requirements: per category, last month vs limit plus 3-month, 6-month and all-time averages; exceptional expenses flagged with "this month without it"; a month opens its transactions.
  - **Scope:** the core ledger, with transfers between own accounts excluded from totals, an optional one-way links column validated by doctor, shared balances carried month to month and never reset, and refunds netted against their category. Business extras are LARES-094 (v1.x).
- **Plan:** (1) module package, schemas, demo data and the `lares:links` and `lares:import` contract keywords; (2) the mapping engine and `lares import`; (3) ledger checks and derivations (transfers, reconciliation, shared balances); (4) the budget view.
- **Acceptance criteria:**
  - the demo ledger (Robin Vale, fictional, with a demo-bank statement) reconciles and is doctor-clean;
  - importing the demo statement twice adds its rows once; a bad row stops the import with its line;
  - the budget view renders on the demo vault in both modes (`--self-test`, `selftest:web`);
  - each condition above has a test.
- **Verification:** `bun run test`, `bun run e2e:setup`, `cargo test`, both self-tests.
- **Affected areas:** `modules/finance-ledger/`, core, cli, `desktop/ui`, `spec/`, demo vault, docs.
- **Dependencies:** LARES-030, LARES-042 (done).
- **Risks:** Bank CSV variety beyond the mapping options: the agent path covers it.
- **Blocker or question:** None.
- **Next action:** None. Done in four parts: the package and contract keywords, the mapping engine and `lares import`, the ledger checks and derivations, the budget page.
- **Owner:** implementation agent
- **Last updated:** 2026-12-08

## Later milestones: Proposed

Each item is expanded to the full format when it becomes Ready.

| ID | Pri | Title | Milestone | Depends on / blocked by |
|---|---|---|---|---|
| LARES-060 | P1 | `/upgrade`, `/reset-app`, change summary gate, `migrations/`; stop on a new core reserved schema name that the vault already uses, with a migration guide (spec/contract.md); decide Q-019 (code customization by agents) | M6 | LARES-033 |
| LARES-061 | P2 | `/propose` with personal-data stripping | M6 | LARES-060 |
| LARES-070 | P3 | Landing (Astro, Vercel, no tracking) | M7 | LARES-041 |
| LARES-080 | P1 | Publish gate: Q-001, Q-010, Q-015; enable the full OS CI matrix; branch protection with required checks (CI-004); Windows checks (BitLocker and OneDrive rules, the Codex hook wrapper and `lares.cmd` under Windows) and the iCloud Desktop & Documents "on" state; the dashboard build and `--self-test` on Windows and Linux (including the Changes view's Git reads: the `NUL` device for `GIT_CONFIG_GLOBAL`, `SystemRoot`, Git 2.32 or later), including Tailwind's oxide binary resolving and building on Windows; the web-mode self-test in real browsers (Chrome, Firefox, Edge, Safari: `bun run selftest:web` uses the platform webview, WKWebView on macOS) (verified only on macOS until LARES-090); backup on each OS by the maintainer (credential store save and lookup, scheduler activation and a scheduled run, failure notification: Keychain/launchd, Secret Service/systemd, Credential Manager/Task Scheduler); `SECURITY.md`; `CONTRIBUTING.md`; a license check: the license of every installed package (`bun.lock`, `desktop/Cargo.lock`) is compatible with MIT distribution, and every piece of adapted third-party code keeps its notice and license text (`THIRD-PARTY-NOTICES.md`, `scripts/third-party-notices.test.ts`; today `harden.js` from SES, Apache-2.0); the README's requirements section lists **supported** (should work, Q-014) and **verified** (tested) OS versions separately, and states that the dashboard is built from source with Rust (ADR 0002, 0005) and that `lares serve` is an opt-in fallback whose risks are explained; the customization panel's "Copy prompt" pressed by hand in each webview and browser (the self-tests can't press it without a user gesture) | Gate | all |

## Deferred

| ID | Title | Reason / trigger |
|---|---|---|
| LARES-090 | macOS and Windows CI matrix, including Tauri builds | Deferred until the repository is public (free Actions minutes). macOS is verified locally until then |
| LARES-091 | Propose a `react-application` profile to engineering-standards | Follow-up of ADR 0006. Do it after M4, when real conventions exist |
| LARES-092 | Propose a Tauri/Rust desktop guidance profile to engineering-standards | No Rust profile exists. Do it after M4 |
| LARES-093 | `career` and `home` modules | v1.x (ADR 0013) |
| LARES-094 | finance-ledger business extras: clients, invoices with VAT lines, invoice due dates on the agenda | v1.x (maintainer, 2026-12-08). Country tax rules stay in user vaults |
