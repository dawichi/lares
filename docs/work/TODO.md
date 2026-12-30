# Work Queue

Last updated: 2026-12-30. Milestones are in [`../delivery-plan.md`](../delivery-plan.md).

## Current state

### v0.7.0 work plan

Review each change separately against v0.6.1. Check off work only with regression evidence.

[Migration guide](../../migrations/v0.7.0.md): optional `dashboard.ui` ([ADR 0026](../decisions/0026-optional-dashboard.md)), clearer dashboard warnings and one date rule, steadier backup checks and a read-only uninstall preview. Upgrading from v0.6.1 needs terminal confirmation. Both stock modules accept Lares 0.7.x. macOS is supported; Linux and Windows remain experimental.

- [ ] **Reliability.** Distinguish a committed upgrade followed by a dashboard copy failure from an interrupted commit. Report unreadable datasets within the search scope even on zero hits. Keep malformed data out of calculations. Test both outcomes with fixtures.
- [ ] **Trust and consistency.** Review protection of originals (LARES-118) and sensitive update approval. Distinguish a local commit, a successful backup and a verified restore. Check agenda, views and CLI against the same invalid rows and timezone boundaries. Isolate unreadable folders and rendering failures with visible diagnostics.
- [ ] **CI.** Separate macOS queue cancellations from test failures. Identify the first failing Windows steps and restore regression signal without dropping coverage. Recheck launcher behavior, PATH separators, line endings and GUI startup diagnostics. Reconcile stale test documentation against the workflow.
- [ ] **Standalone Brain.** Exercise setup, recording, retrieval, validation, backup, restore, upgrade and rollback without UI dependencies, frontend builds or Rust. Keep one data format. Test adding and removing a UI without changing owner data, customizations or history, including upgrades from v0.6.1.
- [ ] **Distribution and onboarding.** Explain desktop, browser and agents-only choices before tool installation. Keep explicit owner approval bound to the reviewed plan. Let owners verify windows themselves. Evaluate optional binaries against ADR 0002 before changing distribution. Test shortcuts and scope changes. Design a removal preview that distinguishes app removal, framework detachment and disposable demo cleanup. Preserve unknown files and shared tools.
- [ ] **Release evidence.** With fictional data, test fresh-session recall with citations, interrupted and concurrent work, restore and the full local release checklist. Record platform gaps separately from passes. Keep live platform checks (LARES-080–082) explicit.

- **Follow-up to LARES-118.** Check writes through hard links and symlinks in `sources/_drop/` and review other common copy and extraction tools. Test that the working copy stays intact before Git checks the commit. Keep ordinary copies into intake working.
- **v0.6.1** — [Filing a new document into sources](../../migrations/v0.6.1.md) (LARES-118, issue #2; approved by the maintainer on 2026-12-28 for the command and the hook changes). `lares file` moves one document from `sources/_drop/` to a new path under `sources/<area>/` and registers it for the turn's commit; `mv` and `git mv` into protected sources are refused, and the refusals name `lares file`. Designed in [core-cli-hooks](../architecture/core-cli-hooks.md#filing-a-document-into-sources-v061) and [ADR 0025](../decisions/0025-filing-into-protected-sources.md) (Accepted). The dashboard moves keyboard focus to the destination heading after a search result and names same-named tables in an area's Data tab by their paths. Upgrading from v0.6.0 requires terminal confirmation (the v0.6.0 planner does not flag `file.ts` and `change-plan.ts` individually) and a dashboard rebuild. No contract format, schema, dependency or lockfile change. Verified on macOS with fictional data: the full local suite, the built desktop and web dashboard walkthroughs, the setup and restore rehearsal and the upgrade rehearsals from v0.6.0 and v0.5.4. Not verified: the M14 filing evaluation with live agents (a manual gap), Windows, and Linux desktops. The CI results for the release commit are linked from the GitHub release.

- **v0.6.0** — [Budgets, stats and layout, and steadier sessions](../../migrations/v0.6.0.md) (LARES-112–114, 116 and 117). The Budget page states what its limits don't count; transactions can count for another month (`period`) and categories can be grouped under budgets with sub-limits and a limit history; stat tiles gain `per-month`, `tone` and a headline tile; area pages gain `lares-columns` and `lares-card`; charts, registry views, multilingual tab addresses, Markdown lists and refresh behaviour are corrected. Sessions and backups are steadier: changes left by a stopped session are reported and never committed by Lares, drafts are protected, stale locks are named, backup schedules and passwords are per brain and repository, and interrupted checks remove their decrypted test restore. Unreadable files are reported individually (`file.unreadable`) and optional dataset columns may be absent. Upgrading from v0.5.4 requires terminal confirmation and a dashboard rebuild; `field-offset` moves from 0.3.6 to 0.3.8 in `desktop/Cargo.lock` (the maintainer approved that crate-age exception only). Verified on macOS with fictional data: the full local suite, the built desktop and web dashboard walkthroughs (including compact comparisons on laptop screens), the setup and restore rehearsal and the upgrade rehearsal from v0.5.4. Linux and Windows remain experimental; Windows is not required in CI (LARES-081). The CI results for the release commit are linked from the GitHub release.

- **v0.5.4** — [Automatic commits and multiline lists](../../migrations/v0.5.4.md) (LARES-099, approved by the maintainer on 2026-12-22 together with the other turn-end changes). Slow commit checks get a longer time budget than short Git queries, inside the agents' 120 s hook limit. A commit that times out or is killed is no longer reported as a rejection: Lares keeps a recovery record, recognises a commit Git did save (single parent, tree and subject all match) and finishes it, and the next turn-end retries what is still pending. The real index is brought up to the new commit path by path, only where nobody changed that entry meanwhile, and a different version the user staged stays staged and is named in the message (LARES-099); the historical wording of ADR 0017's accepted limitation is corrected here, not in the ADR. Lares still never removes `commit.lock`, a session lock or `index.lock`; the stale-lock messages say so and tell the owner to check Git first. Wrapped lines of a Markdown list item, numbered item or quote stay together in the dashboard (no nested lists). Upgrading from v0.5.3 requires terminal confirmation and a dashboard rebuild; the v0.5.3 planner does not flag `hook-recovery.ts` and `vault-lock.ts` individually (LARES-111). No record format, dependency or manifest key change. Verified on macOS only; Windows remains experimental and the Windows-specific cleanup paths are covered by simulation, not by a Windows run (LARES-081). Interrupted-commit and concurrent-staging behaviour was reviewed independently before release.

- **v0.5.3** — [Desktop zoom, Markdown and area history](../../migrations/v0.5.3.md). The desktop app zooms the whole window from 50% to 200% (Command or Ctrl with +, − or 0, or Settings), saved per brain outside the brain through the existing settings file and checked in Rust and TypeScript with shared cases; web mode leaves zoom to the browser. Markdown gains strike-through, links inside emphasis and bold, and block quotes. A Markdown registry's text cells and record sheets read inline Markdown, with relative links resolved from the registry file; CSV values, sorting and filtering keep their original data. Charts keep their layout at every zoom. A status note stays the current state, dated changes go in an optional `history.md`, and `lares doctor` reports a log-like note with the nonblocking `status.accumulated-history` warning, with a small ranking nudge in `lares context`; no note is rewritten for the owner ([area history](../operations/status-history.md)). The desktop build moves `serde_json` to 1.0.157, which removes the three expired advisory ignores and the `pin-project-lite` age exception. Upgrading from v0.5.2 requires terminal confirmation and a rebuild of the dashboard. No content migration, record format or manifest key change. Linux and Windows zoom remain unverified.

- **v0.5.2** — [Linked local documents and readable pages](../../migrations/v0.5.2.md) (LARES-110, [ADR 0024](../decisions/0024-open-linked-local-documents.md)). A desktop Markdown link to an existing PDF, PNG, JPEG or WebP file becomes a chip with the file's real name; only an explicit click calls the new `open_local_document` command, which Rust checks before starting the default application with no shell. Web mode keeps plain text. Relative links in composed area pages resolve from the page file. Wide Markdown tables and code scroll locally while prose stays at 72ch. Chart tooltips keep short labels and values together and show live series swatches. Fixes duplicated view headings in the page outline and icon and title wrapping on area and group pages in WebKit. Upgrading from v0.5.1 requires terminal confirmation (core entry point, the desktop crate and shell, and the app's command list). No dependency, record format or manifest key change. Linux and Windows launchers remain experimental and were not verified.

- **v0.5.1** — [Group pages and chart thumbnails](../../migrations/v0.5.1.md). Every group of `dashboard.sidebar.workspace` with a place that exists gets its own page at `#/groups/<slug>`, derived from its label with no new field; it lists only its members as the Areas cards and destination cards, opens from the group's name in the sidebar, is found by search and can be a start page or `dashboard.home`. Also fixes the v0.5.0 regression where a small chart preview whose conditional channels or filters depend on a hover or selection parameter could fail to draw. Upgrading from v0.5.0 requires terminal confirmation because the core entry point (the version) and the desktop settings validator change. No migration of content, and no dependency, permission, record format or manifest key change.

- **v0.5.0** — [Your workspace, search and area pages](../../migrations/v0.5.0.md): workspace areas, a customizable sidebar and Markdown area tabs. Upgrading from v0.4.7 requires terminal confirmation because the core entry point changes. The stock `finance-ledger` and `media-log` module ranges are widened to `<0.6.0-0`.

- **v0.4.7** — [Chart tooltips, navigation and area order](../../migrations/v0.4.7.md). Area views open directly and support contextual Back. Views follow the configured area, tab and view order. Area icons and accents are optional. Upgrading from v0.4.6 requires terminal confirmation because the core entry point changes.

- **v0.4.6** — [Chart text and size, reviewed local interface edits](../../migrations/v0.4.6.md) (LARES-108). Agents can draft, review and apply local presentation edits. Upgrade plans flag overlapping changes. Upgrading from v0.4.5 is security-sensitive (`ui.ts`, `main.ts`) and needs `--terminal`.

- **v0.4.5** — [Grouped charts, open Agenda, reviewed history maintenance and approval guidance](../../migrations/v0.4.5.md) (LARES-103–106). Sensitive approvals remain manual.

- **v0.4.0** — [Owner personalization](../../migrations/v0.4.0.md). Field-test the quick interview and cross-agent suggestions with the [fictional scenarios](../quality/memory-evaluations.md).

- **v0.3.1** — [Table row selection and pointer regression checks](../../migrations/v0.3.1.md).

- **v0.3.0** — [Workspace boundaries, richer notes and adoption](../../migrations/v0.3.0.md). Field verification remains part of LARES-102. Test fresh-session recall across agent providers, simultaneous topics and a reviewed export on fictional examples before expansion.

- **v0.2.2-beta** — [Native macOS dashboard installation](../../migrations/v0.2.2-beta.md), relaunch and refresh. Windows Start Menu and Linux desktop entries remain follow-ups.

- **v0.2.1-beta** — Agent-assisted setup for local and offsite backup choices. See the [migration guide](../../migrations/v0.2.1-beta.md).

- **In progress, LARES-102** — [Durable memory integration and field tests](memory.md). Local integration checks pass. Live agent handoffs, concurrent writes and Windows testing remain open.

Updated 2026-12-08 for the hand-over to the next agent. Setup and verification: [`../development.md`](../development.md); standing rules: [`../AGENTS.md`](../AGENTS.md) ("Agent safety rules").

- **Done:** M1 (contract core), M2 (hooks, adapters, Git floor), M3 (modules, `upstream.lock` and the shim, `/setup`, backup with Restic), M4 (the dashboard: desktop app, web mode, agenda, core views, declarative views, Changes, customization prompts) and M5 (finance-ledger: imports, reconciliation, shared balances, the budget page). The demo vault is doctor-clean; the full suite, the e2e test and both self-tests pass; CI is green on `main`.
- **Done in M6:** LARES-060 (signed setup, `/upgrade`, `/reset-app`, the change summary gate and migration guides) and LARES-061 (local proposal export with privacy checks).
- **Done after the rehearsal review:** LARES-062, the dashboard UX overhaul (shadcn/ui on Radix under the strict CSP, a fixed sidebar with Areas and Views submenus, page actions in dialogs, the Agenda time board and month calendar, a chart-first Budget, Raw data paging, in-app links between vault pages, and Settings saved outside the vault). Screenshots for a review: `LARES_CHROME=<chrome> bun scripts/dashboard-screenshots.ts <folder>`.
- **Done, third review round:** LARES-064, area tabs and table, stat and board views (ADR 0019), chart defaults and the agents' view guide (the `lares-views` skill), status colours, clickable calendar pills. Release notes waiting for the next version: [`migrations/unreleased.md`](../../migrations/unreleased.md).
- **Done, LARES-065:** personal, freelance and work vaults ([ADR 0020](../decisions/0020-work-and-freelance-vaults-backup-choice-and-links.md), superseding ADR 0003's scope line); `/setup` asks what the vault is for and adapts; backups are a choice (offsite, local, or a typed-confirmed none); link chips and in-app note links in the dashboard with a std-only https opener; the `lares-trackers` skill; Views as one sidebar link.
- **Done, second review round:** LARES-063, the warm "paper" visual identity with bundled IBM Plex fonts, a global chart theme, the agenda item sheet, the closed allow-list and content-type check for the settings write, and a realistic Wellbeing limit.
- **LARES-070:** [Static Astro page](../../landing/README.md) built locally. Deployment and DNS are pending. The [rehearsal vault and gaps report](../product/rehearsal-gaps.md) are ready for a default UX review before migrating real data.
- **Done, LARES-066 (publish-gate preparation, 2026-12-11):** Q-010 and Q-015 resolved ([SECURITY.md](../../SECURITY.md), [CONTRIBUTING.md](../../CONTRIBUTING.md), a PR template: no pull requests before v1); the public README with demo screenshots and the quickstart; the license check (`scripts/check-licenses.ts`); the macOS and Linux CI jobs that start when the repository is public, and a non-required Windows job; the [stranger rehearsal checklist](../operations/stranger-rehearsal.md); the maintainer-only steps in [`delivery-plan.md`](../delivery-plan.md#maintainer-only-steps-in-order). **Windows is experimental in v0.1** (maintainer, 2026-12-11): its checks are LARES-081, outside the gate.
- **Done, LARES-068 (plainer user-facing docs, 2026-12-13):** maintainer decision: user-facing text reads like a small open-source project, not a company. `SECURITY.md`, `CONTRIBUTING.md` and the PR template are a few lines each (the DCO steps return to `CONTRIBUTING.md` when pull requests open at v1); the README drops the trust section, the threat-model wording and the employer reminder; `/setup` step 4 and `/upgrade` ask for a brief look-over of Lares's own code that mentions network, credentials, scheduled jobs and writes outside the vault, instead of a full read plus dependency checks (CI already runs licenses, release age and audits). This narrows ADR 0021's review part; the pinning part is unchanged. Process notes ("approved by the maintainer") left `spec/`.
- **Done, LARES-067 (drop release signing for the beta, 2026-12-11):** [ADR 0021](../decisions/0021-unsigned-releases-tag-pinning-and-agent-review.md) supersedes ADR 0018's signing part. No signature checks, `--signers` or allowed-signers file: `lares setup --commit <sha>` pins the reviewed commit, upgrades move only to a named newer annotated tag and print the diff to review, and `setup/SETUP.md` step 4 has the agent review Lares's own code before installing it. `lares dashboard --self-test` works on a fresh vault. The Linux checks that need a person moved out of the gate to LARES-082; the commit-authorship question is resolved (accepted as public).
- **Done, LARES-069 (fixes from the independent Codex review, 2026-12-13):** one lock per vault for `lares import --write`; the `lares` launcher on `PATH` finds the vault from the current folder (or `--vault`) and refuses outside one; backup status is bound to the repository and its Restic ID; `lares backup init <target>` reconnects, with one tested recovery procedure ([backup.md](../operations/backup.md#recovery-j7)); plus the "should fix" and smaller items. Details in the LARES-069 entry below. Deferred from that review: LARES-096 to LARES-098.
- **Done, LARES-072 (Codex's recheck of LARES-069, 2026-12-13):** the import lock is never taken over; a blocked turn-end commit unstages what it staged; `migrations/v0.1.0-beta.md` is on `main` and the e2e installs that tag with it; plus four smaller fixes. Details in the LARES-072 entry below.
- **Done, LARES-073 (Codex's recheck of LARES-072, 2026-12-13):** turn-end asks Git whether each file has staged changes and never resets the index; the e2e clones its throwaway release with `--no-tags`, so it runs before and after `v0.1.0-beta` is published. Details in the LARES-073 entry below.
- **Done, LARES-074 (the automatic-commit policy, 2026-12-13):** any staged change is the user's; turn-end commits from a temporary index and never stages in the real one; a path is committed only while it is exactly what the agent left. Details in the LARES-074 entry below.
- **Post-beta follow-ups from Codex's approval of LARES-074 (2026-12-14):** LARES-099 (real-index update and ADR 0017's wording) is done in v0.5.4 (see Current state); LARES-100 (import trailers per dataset) and LARES-101 (fingerprints) stay in the Proposed table.
- **Publish gate:** what is left and who owns it is in [`delivery-plan.md`](../delivery-plan.md#publish-gate-status).
- **M6 decisions:** [ADR 0018](../decisions/0018-release-authenticity-and-review.md) records Q-001, Q-019 and the approved confirmation guard.
- **2026-12-22 dependency review.** Updated `serde_json` to 1.0.157 and removed ignores for RUSTSEC-2026-0649, -0650 and -0659. Removed the expired release-age exception for `pin-project-lite` 0.2.19.
- **Known leftovers and limits:**
  - Git-ignored build output in the working tree is expected: `node_modules/`, `template/.lares/app/desktop/ui/dist/`, `src-tauri/gen/` and `src-tauri/permissions/autogenerated/`. Leave it; never clean it in bulk (rule 2).
  - Nothing is left in the temp folder from the last sessions.
  - `.git/full-suite.sh` now needs `LARES_DEV_DIR` (your scratch folder); its exact content is in [`../development.md`](../development.md).
  - Verified only on macOS (WKWebView). Real browsers, the macOS backup credential store and scheduler, and pressing "Copy prompt" by hand are LARES-080 checks; Linux person-only checks are LARES-082; Windows is LARES-081.
  - The Changes view shows a `Lares-Import:` trailer in the commit message, not as a badge in the list.
  - v1.x items recorded under Deferred: LARES-094 (finance-ledger business extras) and LARES-095 (share-weighted holder view).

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
  - every path any generated prompt names passes the real pre-write hook, on the demo vault and on a vault with no views (`tests/customize-demo.test.ts`, `cli/test/customize.test.ts`);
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

## M6: done

- **LARES-060:** signed setup and upgrades, app reset, digest review with terminal confirmation for security-relevant changes, and [migration guides](../../migrations/README.md).
- **LARES-061:** local proposal patches and issue drafts with secret and personal-data checks.

### [LARES-062] [P1] [feat] Dashboard UX overhaul from the rehearsal review

- **Status:** Done (2026-12-08)
- **Origin:** the maintainer's review of the rehearsal vault (LARES-071), with pre-approved decisions: shadcn/ui on Radix as the component base, a month calendar in the Agenda (reversing "month grid after v1", Q-018 amended), and a Settings page saved by the app outside the vault, with prompts to save preferences in the vault.
- **Done:**
  - **Layout:** a fixed sidebar with its own scroll; Vault (Agenda, Areas with every area, Views with every view, Budget) above Data (Raw data, Data issues with a count, Changes), then Settings; collapsible to icons. Page actions always in the header, opening prompt dialogs. Back arrows on detail pages; a breadcrumb on linked notes.
  - **Agenda:** rows on a fixed grid with source references in a row menu ("Copy reference") or shown by a setting; a board of time columns (Overdue, Today, This week, Later) with the source type on each card; a month calendar.
  - **Views** as a grid of cards with live thumbnails, listing every view and where it appears. **Areas** as cards; area pages present the summary and hide paths; Markdown links between vault pages open inside the app. **Budget** chart first: tiles, bars against limits, sparklines, exceptional spending and details on demand. **Raw data** with paging, sorting (newest first) and value filters.
  - **Settings:** theme (system, light, dark; WCAG AA tokens checked by a test), density, date format, week start, Agenda view and range, source references. Saved to the app's own settings file (`settings_read`/`settings_write`, `PUT /api/settings`, shared Rust/TS rules); `dashboard.preferences` in the manifest is read as the vault's defaults.
  - **CSP:** no change to the CSP. `react-remove-scroll` is aliased to a CSSOM stand-in; Sonner and Radix Select are not used (they inject styles). The self-tests fail on any CSP violation or injected `<style>`.
  - **Demo data:** the Eating out limit is 300.00 (spending averages about 290), and the weekly board-game night belongs to the hobby area.
- **Verification:** `bun run test`, `cargo test`, `bun run selftest:desktop` (61/61) and `bun run selftest:web` (58/58), `bun run e2e:setup`; screenshots of every page in light and dark mode reviewed.
- **Follow-ups:** none required. Possible: a date-range filter in Raw data; Windows and Linux runs of the new self-test checks are part of LARES-080.
- **Owner:** implementation agent
- **Last updated:** 2026-12-08

### [LARES-063] [P1] [feat] Dashboard visual identity, chart theme and agenda item sheet

- **Status:** Done (2026-12-08)
- **Origin:** the maintainer's second review round of LARES-062.
- **Done:**
  - **Visual identity:** the maintainer's warm "paper" tokens through the shadcn variables (light and dark), 12 px cards with warm shadows, sunken segmented tracks with a raised active item, mono chips and subtitles, uppercase table headers, a 3 px accent focus ring. IBM Plex Sans and Mono bundled locally (OFL-1.1 notice and test). A categorical and a sequential chart palette from the accent. WCAG AA checked for every text token and 3:1 for every chart colour; `subtle` and `dot` are decorative only, checked by a test.
  - **Chart theme** for every view and thumbnail: fonts, palette, tidy gridlines, whole-number count ticks, horizontal labels when they fit, bars at most 48 px, a colour per category. "Games by status" fixed; thumbnails are recognizable mini charts.
  - **Agenda item sheet** from the list, board and calendar: the record, dates, recurrence, status, area, reference, a note's text and the file's recent Git history; prompt actions "Mark as done", "Postpone", "Tell me more" and "Copy reference".
  - **Settings write:** a closed allow-list of keys and values shared by Rust and TS; `PUT /api/settings` also requires `Content-Type: application/json`; a test for each rejection; the threat model names web mode's one write.
  - **Demo data:** the Wellbeing limit is 85.00 (spending averages about 79; 4 of 12 months over).
- **Verification:** `bun run test`, `cargo test`, `bun run selftest:desktop` and `bun run selftest:web`, `bun run e2e:setup`; screenshots of every page and the sheet in light and dark mode reviewed.
- **Owner:** implementation agent
- **Last updated:** 2026-12-08

### [LARES-064] [P1] [feat] Area tabs, table/stat/board views, chart defaults, status colours

- **Status:** Done (2026-12-08)
- **Origin:** the maintainer's third review round: Lares must express a heavy personal dashboard's sections (Graphs · Insights · Reviews · Backlog · Table; Overview · Budget · Transactions · Accounts; Pipeline · Timeline · Companies · Contacts) declaratively. Format changes pre-approved: [ADR 0019](../decisions/0019-declarative-view-kinds-and-area-tabs.md).
- **Done:**
  - **Area tabs:** in-page tabs from what the area has (Overview, one per view tab, Data), declarable in `status.md` (`tabs:`), part of the route.
  - **View kinds:** `table` (columns, formats, filter, sort, group, limit; rows open a record sheet), `stat` (tiles with count/sum/average/min/max/latest, periods anchored on today or the latest period, compared with the previous one) and `board` (cards by a field's values). Closed schemas, computed in core, checked by doctor (`view.unknown-field`).
  - **Demo:** car Overview (tiles) · Costs (two charts) · Table (cost log) · Data; career Pipeline (board) · Timeline (grouped table) · Companies (chart); a hobby game backlog table; media-log tiles.
  - **Charts:** categorical colour by default unless a palette token is set, no echoing category-axis titles, value-sorted bars, currency and thousands formats, time-unit labels, tick counts by width. Every demo view reviewed. The agents' guide is the `lares-views` skill and part of every view prompt.
  - **Status colours** across the list, board, calendar, item sheet and views, AA in both themes; calendar pills open the item sheet.
- **Verification:** `bun run test`, `cargo test`, both self-tests, `bun run e2e:setup`; screenshots reviewed.
- **Owner:** implementation agent
- **Last updated:** 2026-12-08

### [LARES-065] [P1] [feat] Work and freelance vaults, the backup choice, and links

- **Status:** Done (2026-12-10)
- **Origin:** maintainer request (2026-12-10). Decisions: [ADR 0020](../decisions/0020-work-and-freelance-vaults-backup-choice-and-links.md).
- **Done:**
  - **Scope:** personal, freelance, work and mixed vaults, one owner each; the demo vault stays personal.
  - **Setup:** the first question is the use; then names, language, timezone, agents and the backup choice. `--use`, `--language` and `--backup` are recorded in `manifest.yaml`; the router's text and suggested areas follow the use (`core/src/vault-use.ts`); modules are opt-in.
  - **Backups:** `backup.mode` offsite, local or none; `lares backup none` and `setup --backup none` need the phrase typed in the owner's terminal; doctor's `backup.none` warning replaces the errors; `lares backup init` switches back.
  - **Links:** in-app navigation to vault pages (also from the item sheet); https chips with bundled icons and short labels (Jira and Linear keys, `owner/repo#n`, domains; YouTube, Notion and Figma icons); chips in table, board and record views; the desktop opener `open_external_link` (std-only, https only, no shell) and an `on_navigation` guard; shared Rust/TS cases; CSP tests; a security review in `architecture/dashboard.md`.
  - **Trackers:** the `lares-trackers` skill; a fictional Inkweather tickets dataset and board in the demo vault.
  - **Sidebar:** Views is one link.
- **Verification:** `bun run test`, `cargo test`, both self-tests (link, opener and no-request checks), `bun run e2e:setup` (use, language and backup choice; `none` refused without the typed phrase).
- **Follow-ups:** the Linux `xdg-open` run of the opener is a LARES-080 check; Windows `rundll32` is LARES-081.
- **Owner:** implementation agent
- **Last updated:** 2026-12-10

### [LARES-066] [P1] [chore] Publish-gate preparation

- **Status:** Done (2026-12-11)
- **Superseded in part:** the signing steps below (the allowed-signers file, fingerprints, `verify-tag`, the signed throwaway tag) were removed by LARES-067 ([ADR 0021](../decisions/0021-unsigned-releases-tag-pinning-and-agent-review.md)).
- **Origin:** maintainer request (2026-12-11): everything an agent can do before the repository is made public. Maintainer decisions: Q-010, Q-015 ([questions](../questions.md)), and Windows experimental in v0.1.
- **Done:**
  - **Policies:** [`SECURITY.md`](../../SECURITY.md) (GitHub private vulnerability reporting only, acknowledgement within 7 days, best effort, no bounty; dependency advisories; latest release only); [`CONTRIBUTING.md`](../../CONTRIBUTING.md) (issues and discussions welcome, no pull requests before v1, DCO sign-off from then on); `.github/pull_request_template.md`; `.github/ISSUE_TEMPLATE/config.yml` (a security link). SEC-009 and DEP-006 compliant.
  - **README** for a stranger: what Lares is, who it is for (personal, freelance, work and mixed vaults, one owner each), four demo-vault screenshots (`docs/images/`), the quickstart starting with "point your agent at this repository's URL and run `/setup`", requirements, privacy, release signing. The root `AGENTS.md` and `CLAUDE.md` now send a setup agent to `setup/SETUP.md` and a development agent to `docs/AGENTS.md`.
  - **`setup/SETUP.md`:** the platform sentence; the start from the URL; where the allowed-signers file comes from (`release/allowed-signers`) and how to check it (README fingerprints and the owner's GitHub signing keys), stopping when no fingerprints are published; Rust as an optional check; the dashboard as the last step (`lares dashboard --build`, or `lares serve --build`); an empty code block removed.
  - **Fresh-clone check:** steps 4 and 5 of the guide, run verbatim against a local bare copy with a throwaway signed tag and a temporary HOME: clone, signer fingerprint check, `verify-tag`, inventory, frozen install, the setup with the terminal digest confirmation, `lares doctor` (0 errors) and `lares dashboard --build --self-test` from the new vault. The same copy served by `git daemon` clones correctly (the rehearsal's pass A).
  - **License check:** `scripts/check-licenses.ts` in `bun run check`, with the record `scripts/data/licenses.json` (251 npm packages, 432 crates) and `tests/licenses.test.ts`; all compatible ([dependencies](../architecture/dependencies.md#licenses)). `THIRD-PARTY-NOTICES.md` is complete: no other adapted code was found (the link-chip glyphs are drawn in Lares).
  - **CI** (`.github/workflows/ci.yml`): `validate-macos` and a `desktop` matrix (macOS and Linux: the UI and Tauri builds, `selftest:desktop` and `selftest:web`, Linux under `xvfb`) run only when the repository is public or on a manual run; a `windows` job (tests, the UI and Tauri builds, `--self-test`) runs on every push with `continue-on-error`.
  - **Demo vault:** doctor-clean; privacy scan clean; reviewed for real names and companies (all invented; real services appear only as link targets with invented paths).
  - **Docs:** the [stranger rehearsal](../operations/stranger-rehearsal.md); the gate status and the maintainer-only steps in [`delivery-plan.md`](../delivery-plan.md); release notes in [`migrations/unreleased.md`](../../migrations/unreleased.md).
- **First Windows CI run (2026-12-11, run 48672167751):** tests 425 passed and 71 failed (499 of 844 ran: some test files stopped early); the UI bundle built; the Tauri build failed because `src-tauri/icons/icon.ico` is missing (tauri-build needs it for the Windows resource file); `--self-test` couldn't start because `scripts/selftest-vault.ts` turned a file URL into a path with `.pathname` (`D:\D:`). Fixed here, as trivial: that pattern in ten upstream scripts and tests (`fileURLToPath` instead). The next run (48673849309) ran all 844 tests: 811 passed, 30 failed. The rest is LARES-081: the icon (the self-test can't start without a build), and the 30 tests: the POSIX `hook.sh` wrapper and Codex adapter cases (apply_patch fixtures, fail-closed wrapper), the `lares` shim, `pre-bash`, `hooks install`, backup paths and schedules, the settings folder, `lares dashboard --build`, the CRLF integrity check, sources immutability, a wrong Bun version, vault file listing, and the evolution and proposal tests that drive Git.
- **Verification:** the full local suite, `bun run e2e:setup`, both self-tests, CI on `main`.
- **Owner:** implementation agent
- **Last updated:** 2026-12-11

### [LARES-067] [P1] [chore] Drop release signing for the beta

- **Status:** Done (2026-12-11)
- **Origin:** maintainer decision (2026-12-11), recorded as [ADR 0021](../decisions/0021-unsigned-releases-tag-pinning-and-agent-review.md), superseding the signing part of ADR 0018.
- **Done:**
  - **Code:** signature verification, `signerFingerprints`, `--signers`, `release/allowed-signers` and `.lares/upstream-signers` handling removed (CLI, `pre-write` hook, change-plan areas, lock exclusions). `ReleaseCache.checkTag` requires an annotated tag naming the release at the fetched commit; `lares setup --commit <sha>` is required and refuses a tag moved after the review; upgrade plans name the installed and target commits and print the `git diff` to review.
  - **Tests:** `tests/release.test.ts` (lightweight tags, aliases, tree tags, a moved tag, non-HTTPS upstreams), `tests/upgrade.test.ts` (the review lines, a lightweight target), `tests/setup.test.ts` (`--commit` required; the pre-install review names only existing paths and covers every file under the CLI, hooks, wrappers and adapters; the guide flags network, credentials, scheduler and outside-the-vault effects and is honest about dependencies), and the e2e (setup refuses another commit; the lock records the reviewed commit; upgrade refuses a lightweight tag and shows the review lines).
  - **Guides:** `setup/SETUP.md` step 4 "Fetch and review the release"; the `upgrade` skill reviews the changed Lares files.
  - **Docs:** README ("How you can trust an install"), `SECURITY.md`, the threat model (GitHub account compromise as the main residual risk), distribution, testing, the delivery plan (maintainer steps renumbered: 2FA check first, the annotated tag with exact commands), the stranger rehearsal (Pass A with an annotated throwaway tag over `git daemon`; watching the pre-install review), `project-standards.yml`, `migrations/unreleased.md`.
  - **Dashboard:** `lares dashboard --self-test` timed out on a fresh vault (120 s): the walkthrough asserts the demo vault's content. On any other vault it now runs the checks every vault passes, bounded (`ui/src/self-test-scope.ts`, `ui/test/self-test-scope.test.ts`); `selftest:desktop` also runs a fresh-vault pass.
  - **Linux:** the person-only checks moved from LARES-080 to LARES-082.
- **Verification:** the full local suite, `bun run e2e:setup`, both self-tests (desktop: demo and fresh vault), a Pass A dry run over `git daemon` on loopback with the annotated tag in a scratch folder.
- **Owner:** implementation agent
- **Last updated:** 2026-12-11

### [LARES-069] [P1] [fix] Fixes from the independent Codex review, before v0.1.0-beta

- **Status:** Done (2026-12-13)
- **Origin:** an independent review by Codex (2026-12-13). Each item was reproduced first, fixed at the root, and has a regression test that fails before the fix.
- **Done:**
  - **B1, concurrent imports:** `lares import --write` holds `.lares/state/import.lock` (`cli/src/vault-lock.ts`: an exclusive create, a dead or stale holder is taken over, a 60 s wait; LARES-072 removed the takeover) and reads the dataset only after the lock is held. Test: six imports started at once keep all six statements' rows (`tests/cli-import.test.ts`).
  - **B2, two vaults:** the `lares` launcher on `PATH` finds the vault from the current folder and its parents, or `--vault`, and refuses outside a vault (exit 2). A vault's own shim refuses to run on another vault's folder. Hooks and the scheduled backup keep the absolute per-vault shim. Tests: `tests/setup.test.ts`, `cli/test/main.test.ts`, and two vaults in the e2e.
  - **B3, repository-bound status:** `backup-status.json` records each target's repository and Restic repository ID; a changed or new repository starts unverified (`core/src/backup.ts` `bindTargetStatus`, `targetStatus`).
  - **B4, recovery:** `lares backup init <target>` reconnects a listed target and never creates a repository then. The recovery procedure in `docs/operations/backup.md` runs end to end in the e2e (new HOME, a disposable Restic repository, the fake credential store). `/setup --restore` (never implemented) is gone.
  - **S1:** setup's `bun install` uses the install timeout, the first commit its own; a timeout, a missing program and a non-zero exit read differently (`failureReason`); `setup/SETUP.md` "If setup stops".
  - **S2:** upgrade and reset build the desktop candidate only when the vault has a built dashboard, or with `--desktop`.
  - **S4:** repository addresses with an inline password, token or rclone secret are refused, with where to configure backend auth instead.
  - **S5, S6:** the turn-end commit skips files the user staged themselves and says why; `check-ignore` runs without literal pathspecs; a failing Git read stops the commit instead of reading as "nothing".
  - **S7:** the self-test waits for the intended route and its own element, and for focus inside a dialog before Escape; no fixed sleeps. This was the red CI run on `main`.
  - **S8:** `lares dashboard --build` and the upgrade build share `--target-dir .lares/app/desktop/target`.
  - **S9, S10, S11:** module ranges `>=0.0.0 <0.2.0-0` and a compatibility check before setup writes anything; `manifest.yaml` written with the YAML library and validated against its schema first; SemVer prerelease precedence per identifier.
  - **N1–N4:** a one-screen setup summary (`--list-files` for the full inventory) that the user confirms in their own terminal, and `SETUP.md` resolves the release before the plan and checks `PATH` before the first backup command; the `lares-doctor` skill matches the pre-write hook; stale docs updated; the e2e check names the lightweight-tag rejection, and the SETUP.md test checks commands instead of phrases.
- **Verification:** the full local suite, `bun run e2e:setup`, both self-tests, and Codex's reproductions re-run against the fix.
- **Owner:** implementation agent
- **Last updated:** 2026-12-13

### [LARES-072] [P1] [fix] Codex's recheck of LARES-069, before v0.1.0-beta

- **Status:** Done (2026-12-13)
- **Origin:** Codex rechecked `main` at 8d9a2ad and confirmed most of LARES-069. These items held the tag. Each has a regression test that fails before the fix; Codex's probes are the tests where practical.
- **Done:**
  - **Import lock:** two waiters could both take over a dead holder's lock, and a live lock older than 10 minutes was taken over. Now `cli/src/vault-lock.ts` never removes another process's lock. A live holder is waited for (60 s), and a lock whose holder is gone stops the command at once with what to check (`git status`, `lares doctor`, no other lares command running) before deleting it. Tests: six waiters on a dead lock, in one process and as six `lares import` processes; a live lock a day old.
  - **Turn-end retries:** ownership was remembered by path, so a file the user restaged after a blocked commit was committed with their lines. LARES-072 unstaged on failure; LARES-073 replaced that (see below). A failing `git diff --cached` after `git add` keeps the turn pending and reports the failure.
  - **Release guide:** `migrations/v0.1.0-beta.md` comes from `unreleased.md` (reset to its header). The e2e tags `v0.1.0-beta` in a throwaway clone and installs it with the repository's own guide.
  - **Smaller:** `lares backup init` checks inline credentials before the repository mismatch and doesn't repeat the given address; the sidebar self-test check waits for the final width (CI run 49161040922); a release fetch that fails names the tag and both possible causes; the threat model's status and a line on unfamiliar vaults.
- **Verification:** the full local suite, `bun run e2e:setup`, both self-tests, and Codex's failing probes re-run against the fix.
- **Owner:** implementation agent
- **Last updated:** 2026-12-13

### [LARES-073] [P1] [fix] Codex's recheck of LARES-072: the index hand-back

- **Status:** Done (2026-12-13)
- **Origin:** Codex rechecked `main` at 5160d61. Everything from LARES-072 held except the Git index hand-back.
- **Done:**
  - **Unicode paths:** ownership compared file names in JS, so on macOS a name reported in NFD missed the NFC name Git listed; the user's staged change was unstaged, committed as the agent's, or lost. Now Git answers per path (`git diff --cached --quiet`: 0 clean, 1 staged, anything else a failure).
  - **No reset:** the hand-back `git reset` could undo staging the user did meanwhile, and ran after a failed `git add`. It is gone: the index is never reset. After a successful `git add`, turn-end records each path's index entry (`git ls-files -s`) in `turn.json`; a staged path is the agent's only while Git still reports that entry, so a blocked commit can still be retried, and anything else staged is the user's and is held with the note. A failed `git add` records nothing.
  - **e2e:** the throwaway releases are cloned with `--no-tags`, so the run works in a checkout that already has the real `v0.1.0-beta` tag.
- **Tests:** Codex's unicode.sh and stagedonly.sh (macOS: the agent reports the NFD name; blocked, allowed and staged-only), overlap.sh and handback.ts (the user stages during a blocked commit or a failed `git add`); the e2e run in a scratch clone with a local annotated `v0.1.0-beta`.
- **Owner:** implementation agent
- **Last updated:** 2026-12-13

### [LARES-074] [P1] [fix] The automatic-commit policy, instead of more ownership bookkeeping

- **Status:** Done (2026-12-13)
- **Origin:** Codex rechecked `main` at d1b85f9. Three rounds of tracking what turn-end had staged kept producing edge cases: an owner's edit committed as the agent's on a retry, an owner's staging recorded as the agent's in a race, blocked deletions left staged and forgotten, a failed read reported as the user's staging.
- **Done (ADR 0017 amended):**
  - Any staged change is the user's: held, with a note.
  - turn-end builds the commit in a temporary index (`GIT_INDEX_FILE`: HEAD plus the recorded paths) and never stages in the real index; a blocked commit leaves it exactly as it was. Chosen over `git commit --only`, which refuses new untracked files unless they are first added to the real index. After a successful commit, the real index is brought to the new commit for those paths.
  - `post-write` and `lares import` record a fingerprint of what the agent left (SHA-256 of the bytes, of a symlink's target, or "deleted"). A path that no longer matches is dropped and left for the user, with a note; the agent's own fix is a new write and is retried.
  - Deletions stay recorded until committed; Git resolves every path (no `Set` of names).
  - A failed Git read keeps the path recorded and says turn-end couldn't tell.
  - Removed: the `staged` index-entry map in `turn.json`.
  - Historical limitation of ADR 0017: concurrent staging could lose the index reference to content that was never committed. An unreachable blob is not guaranteed to stay in Git history. See LARES-099.
- **Tests:** from Codex's retries.sh (restage, unstaged edit, deletion), more.ts (read failure, held then edited, deletion under NFD on macOS) and overlap073.sh (the real index is unchanged after a blocked commit; no temporary index is left); the real Git floor test checks the temporary index with `doctor --staged`.
- **Owner:** implementation agent
- **Last updated:** 2026-12-13

### [LARES-112] [P1] [fix] Budget: show what no limit counts; optional dataset columns

- **Status:** Done (2026-12-23), not released
- **Origin:** field use of the budget page with many detailed categories
- **Done:**
  - Spending in a category without a limit, or in a currency other than its limit's, was not shown anywhere. It is now stated under the list.
  - A month's transactions included other currencies, shown in the category's currency. They now match the figure.
  - Money received without a category was shown as negative spending. It is now stated as received.
  - **Contract (approved by the maintainer, 2026-12-23):** a missing optional column is the warning `dataset.missing-column`, not a `dataset.header-mismatch`. Without it, any optional field added to a module empties the dataset of every existing vault until its CSV is edited. A warning and not silence, because losing a column such as `transfer` changes the figures.
  - `lares import` refuses a target file without a column the import fills. Without `import_key`, a second import would repeat every row.
- **Tests:** `tests/finance-ledger.test.ts`, `tests/contract-fixtures.test.ts` with three fixtures, `tests/cli-import.test.ts`, the dashboard self-test.
- **Next action:** None. Both self-tests passed on 2026-12-23, with LARES-113 included.
- **Owner:** implementation agent
- **Last updated:** 2026-12-23

### [LARES-113] [P1] [feat] finance-ledger: an accounting period on transactions

- **Status:** Done (2026-12-23), not released
- **Goal:** a transaction can count for a month other than its bank date's. A rent payment charged on the 2nd for the month before otherwise shows one month double and the next one empty.
- **Done:** `transactions.period`, an optional `yearmonth` and the file's last column, so an existing file gains it by appending to each line. Rules in [`spec/finance-ledger.md`](../../spec/finance-ledger.md) ("Accounting period").
  - Averages start at the first bank month, not at the first month a row counts for: a late charge for the month before the ledger starts would otherwise lower every average.
  - The page no longer opens on a future month when the last complete one has no data.
  - The demo vault has one late energy bill (August 2026, charged on 2 September).
- **Not in scope:** a budget month that starts on another day (for example payday). It is a setting for the whole ledger; `period` would override it row by row, so the two can coexist.
- **Tests:** `tests/finance-ledger.test.ts`, `tests/cli-import.test.ts`, `desktop/ui/test/budget-month.test.ts`, the dashboard self-test.
- **Next action:** None. Both self-tests passed on 2026-12-23.
- **Owner:** implementation agent
- **Last updated:** 2026-12-23

### [LARES-114] [P1] [feat] finance-ledger: budgets that group categories, with sub-limits and limit history

- **Status:** Done (2026-12-23), not released. Design approved by the maintainer on 2026-12-23
- **Goal:** detailed categories for analysis and a few limits for control, without choosing between them.
- **Done:** `budgets`, `budget-limits` and `categories.budget`; the rules are in [`spec/finance-ledger.md`](../../spec/finance-ledger.md) ("Budgets").
  - **Contract:** `lares:optional` on a dataset descriptor lets its file be absent. Never the default: a deleted `transactions.csv` stays an error. The ledger's own two files are named in core instead, because v0.5.4 can't plan an upgrade to a module descriptor with a new key (found by LARES-117).
  - Spending in `excluded` budgets is named on the page, apart from spending outside any limit, so no money is hidden.
  - A parent that has a parent is reported and not followed, so a loop can't hide spending.
  - The demo vault has Leisure (with a sub-budget and a category sub-limit) and Housing (`fixed`); most categories keep their own limit.
- **Rejected:** limits on a category-name prefix. They depend on a naming style, can overlap, break on a rename, and a foreign key can't check them. Also rejected: a plain `group` text on the category, which has no name, currency or history and turns a typo into a new group.
- **Tests:** `tests/finance-ledger.test.ts`, `tests/contract-fixtures.test.ts`, `tests/budget-page.test.ts`, the dashboard self-test.
- **Next action:** None. Both self-tests passed on 2026-12-23. Views that follow the budget are LARES-115.
- **Owner:** implementation agent
- **Last updated:** 2026-12-23

### [LARES-116] [P1] [fix] `lares import` accepts `--session`

- **Status:** Done (2026-12-23), not released
- **Origin:** found during LARES-112
- **Done:** the help and the "several agent sessions are active" refusal ask for `--session <id>`, but the command line rejected it as an unknown option, so only `LARES_SESSION` worked. It is now read as in `lares record`.
- **Tests:** `tests/cli-import.test.ts` runs the real command. The earlier test called the function directly and missed it.
- **Next action:** None.
- **Owner:** implementation agent
- **Last updated:** 2026-12-23

### [LARES-117] [P1] [test] Upgrade a published release's vault to the working tree

- **Status:** Done (2026-12-23), not released
- **Goal:** know before a release that it doesn't break the vaults people have. `e2e:setup` upgrades between two copies of the same code, so it can't tell.
- **Done:** `bun run e2e:upgrade` and a step in the Linux CI job; what it checks is in [`docs/quality/testing.md`](../quality/testing.md).
  - Its first run found that no vault with finance-ledger could have upgraded: v0.5.4 refused the new `lares:optional` key. Fixed in LARES-114's code before any release.
  - Passed from v0.3.0, v0.4.0, v0.4.7, v0.5.0 and v0.5.4 on 2026-12-23.
- **Next action:** None.
- **Owner:** implementation agent
- **Last updated:** 2026-12-23

### [LARES-118] [P1] [fix] File a new document into protected sources

- **Status:** Done in v0.6.1 (2026-12-28). The maintainer approved the command and the hook changes.
- **Origin:** issue #2: the owner moved a receipt into `sources/` by hand because the agent could neither copy it there nor record it afterwards.
- **Goal:** the agent files a document that waits in `sources/_drop/` in one turn, without being able to replace or change an existing original.
- **Design:** [core-cli-hooks](../architecture/core-cli-hooks.md#filing-a-document-into-sources-v061), [ADR 0025](../decisions/0025-filing-into-protected-sources.md), [threat model](../security/threat-model.md#filing-into-protected-sources-v061), [migration guide](../../migrations/v0.6.1.md).
- **Done:** `lares file` (`cli/src/file.ts`), the `mv` and `git mv` destination checks (`core/src/bash-policy.ts`, `cli/src/hook.ts`), the change planner flagging the filing command (`cli/src/change-plan.ts`), the shipped instructions, the contract and architecture text, the migration guide and the M14 scenario in [memory evaluations](../quality/memory-evaluations.md).
- **Not done / out of scope:** Windows verification; automatic link rewriting; correcting a filed document by an agent; a batch or folder form.
- **Next action:** run the M14 evaluation with live agents on isolated fictional copies and record the outcome here.
- **Owner:** implementation agents; maintainer for release
- **Last updated:** 2026-12-28

## Later milestones: Proposed

Each item is expanded to the full format when it becomes Ready.

| ID | Pri | Title | Milestone | Depends on / blocked by |
|---|---|---|---|---|
| LARES-115 | P2 | Views over a dataset can use the month a transaction counts for and its budget, so charts agree with the Budget page. A view reads one dataset, so this needs fields computed by core. Design the general mechanism, not a ledger special case | Follow-up to LARES-114 | LARES-113, LARES-114 |
| LARES-111 | P1 | Flag changes to `hook-recovery.ts` and `vault-lock.ts` individually in the upgrade planner. Test helper-only plans. The v0.5.4 plan already requires terminal review through the accompanying hook changes. | Follow-up to LARES-099 | Maintainer approval for upgrade review rules |
| LARES-109 | P2 | Check planned module `lares` ranges before upgrade writes. Today `lares upgrade plan` can succeed when the release does not widen an installed stock module's range to include the target version, and Doctor reports `framework.module-incompatible` only after apply (`tests/upgrade.test.ts`, "the release forgets to widen it"). Proposed: report the incompatibility in the plan, before anything is written. No upgrade logic change is approved; the release flow is a safe-change boundary | v0.5.0 follow-up | Maintainer approval (release and upgrade flow) |
| LARES-119 | P3 | Remaining gaps after web mode's incomplete-listing header (implemented for 0.7.0, maintainer-approved, unreleased): a symlink that may not be resolved is left out with no warning, and the warning names folders only, so a denied dataset or registry looks absent in its own views | Dashboard error reporting follow-up | Maintainer decision (path checks, or the read API's format) |
| LARES-107 | P3 | Evaluate release signing separately, including signer verification, rotation and recovery. | Independent of v0.4.5 | Maintainer decision |
| LARES-070 | P3 | Deploy the verified static landing page to Vercel | M7 | LARES-041 |
| LARES-071 | P2 | Review the [rehearsal gaps](../product/rehearsal-gaps.md) and decide which UX changes to pursue (the dashboard part is done in LARES-062) | Rehearsal follow-up | Maintainer review |
| LARES-080 | P1 | Publish gate ([status and maintainer-only steps](../delivery-plan.md#publish-gate-status)). Left, all maintainer-only: two-factor authentication on the GitHub account; the iCloud Desktop & Documents "on" state; the stranger `/setup` rehearsal, passes A and B, with Claude Code and Codex ([checklist](../operations/stranger-rehearsal.md)), including the agent's pre-install review; switching to public, after which the macOS and Linux CI jobs start (LARES-090) and must pass; branch protection with required checks (CI-004); private vulnerability reporting; the annotated `v0.1.0-beta` tag. macOS checks by the maintainer, folded into the rehearsal: backup (Keychain, `launchd` activation and a scheduled run, failure notification), "Copy prompt" and "Copy reference" pressed by hand, a link chip opening the browser (`open`). The web-mode self-test in real browsers (Chrome, Firefox, Safari). Done in LARES-066: Q-010, Q-015, the README, the license check, the demo-vault checks, the CI jobs. Done in LARES-067: signing dropped (ADR 0021), commit authorship accepted as public, the Linux person-only checks moved to LARES-082 | Gate | all |
| LARES-081 | P2 | Windows verification by a tester (Windows is experimental in v0.1 and doesn't block publishing; maintainer, 2026-12-11). A person on Windows 10 22H2 or 11 checks: the BitLocker and OneDrive doctor rules; the Codex hook wrapper and `.lares/bin/lares.cmd`; the dashboard build and `--self-test` in a real session, including the Changes view's Git reads (the `NUL` device for `GIT_CONFIG_GLOBAL`, `SystemRoot`, Git 2.32 or later) and Tailwind's oxide binary; backup with Credential Manager and Task Scheduler (save and lookup, activation, a scheduled run, failure notification); "Copy prompt" and "Copy reference" in WebView2 and Edge; a link chip opening the browser (`rundll32`); `/setup` end to end. CI's non-required `windows` job covers the tests, the builds and `--self-test` on every push. The last results recorded here are from 2026-12-11, after LARES-066's path fix: no `src-tauri/icons/icon.ico`, so the Tauri build and `--self-test` failed, and 30 of 844 tests failed (listed in LARES-066). The icon has been in the repository since v0.2.0-beta; read a current run for the build, self-test and test results, and fix them before asking a tester | After the publish gate | Implementation agent, then a Windows tester |
| LARES-082 | P2 | Linux verification by a person (Linux is experimental in v0.1 and doesn't block publishing, like Windows in LARES-081; maintainer, 2026-12-11). On Ubuntu 22.04+, Debian 12+ or Fedora 40+, a person checks: LUKS and the synced-folder doctor rules; backup with Secret Service and `systemd` (save and lookup, timer activation, a scheduled run, the failure notification); the dashboard build and `--self-test` in a real desktop session (WebKitGTK), on the demo copy and on a fresh vault; "Copy prompt" and "Copy reference"; a link chip opening the browser (`xdg-open`); `/setup` end to end. The public CI's Linux desktop job (under `xvfb`) covers the builds and both self-tests on every push | After the publish gate | A Linux tester, then the implementation agent |
| LARES-100 | P2 | Import trailers per dataset: tie each recorded import to its destination dataset path, and add the `Lares-Import` trailer only when that path is in the commit. Today an import recorded for the turn can label an unrelated note commit | Post-beta (Codex's approval of LARES-074, 2026-12-14) | None |
| LARES-101 | P3 | Turn-end fingerprints: include the executable bit for regular files, and tell "unreadable" apart from "deleted" when `lstat` fails | Post-beta (Codex's approval of LARES-074, 2026-12-14) | None |

## Deferred

| ID | Title | Reason / trigger |
|---|---|---|
| LARES-090 | macOS and Linux CI matrix, including the Tauri builds and both self-tests | Prepared in LARES-066: the `validate-macos` and `desktop` jobs in `ci.yml` start by themselves when the repository is public (free Actions minutes), or on a manual run. Running since the repository went public (2026-12-13; [delivery plan](../delivery-plan.md)). Windows is a separate, non-required job (LARES-081) |
| LARES-091 | Propose a `react-application` profile to engineering-standards | Follow-up of ADR 0006. Do it after M4, when real conventions exist |
| LARES-092 | Propose a Tauri/Rust desktop guidance profile to engineering-standards | No Rust profile exists. Do it after M4 |
| LARES-093 | `career` and `home` modules | v1.x (ADR 0013) |
| LARES-094 | finance-ledger business extras: clients, invoices with VAT lines, invoice due dates on the agenda | v1.x (maintainer, 2026-12-08). Country tax rules stay in user vaults |
| LARES-095 | finance-ledger: a share-weighted holder view in the budget page (a joint account counted at the holder's share instead of its full amount) | v1.x (maintainer, 2026-12-08). v1 shows full amounts and says so |
| LARES-096 | Backup: compare the offsite policy with the coverage actually verified (S3 of the Codex review) | Deferred by the maintainer from LARES-069: doctor and `backup status` should say when the chosen policy (offsite) is not what the verified targets actually cover |
| LARES-097 | Split the dashboard self-test into smaller, independent walkthroughs | Deferred from LARES-069. One long walkthrough fails as a whole; smaller ones would say which page broke |
| LARES-098 | Browser mode (`lares serve`) as the default first path, the desktop build optional | Deferred from LARES-069. Would spare first-time users the Rust toolchain |
