# Work Queue

Last updated: 2026-12-07. Milestones are in [`../delivery-plan.md`](../delivery-plan.md).

## M3: Ready (in this order)

LARES-030, then LARES-033, then LARES-031. LARES-032 becomes Ready once LARES-031 lands. After LARES-030, ADR 0015 goes to the maintainer for review (Q-011) before LARES-033 starts.

### [LARES-030] [P1] [feat] Module format and the media-log module

- **Status:** Ready
- **Origin:** design (ADR 0013, ADR 0015 proposed)
- **Goal:** A real module package that core can install and check, proving the format before finance-ledger.
- **Why now:** Every later M3 item copies, hashes or installs module files.
- **Scope:**
  - `modules/media-log/` in the upstream catalog: `module.yaml` (name, version, `lares` range, description, `provides`, `depends`), `AGENTS.md`, `schemas/` (datasets, types), `scaffold/`, `README.md`;
  - a pure install planner in core (module package → vault file plan, namespaced schemas, scaffold without overwriting user files);
  - `doctor` checks that `manifest.yaml` modules and `.lares/modules/<name>/module.yaml` agree, and that a module's datasets and types are namespaced by its name;
  - the demo vault switched to an installed media-log;
  - `spec/modules.md`.
- **Non-goals:** fetching from upstream, `upstream.lock` (LARES-033), skills, views, UI and importers (later milestones), finance-ledger (M5).
- **Acceptance criteria:**
  - installing media-log into an empty template vault gives exactly the demo vault's module files;
  - the demo vault is doctor-clean;
  - fixtures cover a manifest/module mismatch and a non-namespaced module dataset.
- **Verification:** `bun run test`, `lares doctor --only contract --vault demo-vault`.
- **Affected areas:** `modules/`, core, cli, `demo-vault/`, `fixtures/`, `spec/`, docs.
- **Dependencies:** Q-011 (ADR 0015 review comes **after** this item, on the built example).
- **Risks:** Locking in a format too early. Mitigated by the review gate.
- **Blocker or question:** None
- **Next action:** Write `modules/media-log/module.yaml` from the demo vault's current media-log files.
- **Owner:** implementation agent
- **Last updated:** 2026-12-07

### [LARES-033] [P1] [feat] `upstream.lock` and the `lares` shim

- **Status:** Ready (starts after the ADR 0015 review)
- **Origin:** design (ADR 0010), split out of LARES-031
- **Goal:** Know exactly which framework files differ from upstream, and run `lares` from `PATH` with a Bun version check.
- **Why now:** It closes the gap where shell edits to `.lares/app/` go unnoticed, and hooks can call `lares` instead of `bun …/main.ts`.
- **Scope:**
  - a core lock model: LF-normalized SHA-256 per framework file; parse, write and compare;
  - the lock writer, reachable only from `/setup`, `/upgrade` and `/reset-app` code paths;
  - `doctor` integrity: framework files modified, missing or added relative to the lock (a warning for locally modified files listed in `CUSTOM.md`, an error otherwise);
  - the `lares` shim (POSIX `sh` and a Windows `.cmd`), checking Bun against `manifest.yaml` and failing loudly;
  - hooks and adapter configs switched to `lares`.
- **Non-goals:** fetching tags (LARES-031), 3-way merge (LARES-060).
- **Acceptance criteria:**
  - a CRLF checkout hashes like an LF one;
  - an edit to `.lares/app/` made through the shell is reported by `doctor`;
  - the shim fails with an install hint when Bun is missing or the wrong version.
- **Verification:** `bun run test`.
- **Affected areas:** core, cli, `template/.lares/`, adapters, docs.
- **Dependencies:** LARES-030.
- **Risks:** Lock churn from line endings. Mitigated by normalization and fixtures.
- **Blocker or question:** None
- **Next action:** Start after the maintainer's ADR 0015 review.
- **Owner:** implementation agent
- **Last updated:** 2026-12-07

### [LARES-031] [P1] [feat] Template assembly and `/setup`

- **Status:** Ready (after LARES-033)
- **Origin:** design (journey J1)
- **Goal:** An agent following `setup/SETUP.md` turns a tagged release into a working vault.
- **Why now:** It is the M3 exit criterion.
- **Scope:**
  - assembling `template/` plus chosen modules into a vault;
  - `setup/SETUP.md` (interview, plan, checks);
  - `git init` without a remote, the vault `.gitignore` (`derived/`, `.lares/state/`, `node_modules/`);
  - `lares hooks install`;
  - agent adapter install (`.claude/settings.json`, `.codex/hooks.json` with the hook-trust walkthrough);
  - skill links (Q-002);
  - `upstream.lock` and `manifest.yaml` writing;
  - the shim install;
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
| LARES-080 | P1 | Publish gate: Q-001, Q-010, Q-015; enable the full OS CI matrix; branch protection with required checks (CI-004); Windows checks (BitLocker and OneDrive rules, the Codex hook wrapper under Windows) and the iCloud Desktop & Documents "on" state; `SECURITY.md`; `CONTRIBUTING.md` | Gate | all |

## Deferred

| ID | Title | Reason / trigger |
|---|---|---|
| LARES-090 | macOS and Windows CI matrix, including Tauri builds | Deferred until the repository is public (free Actions minutes). macOS is verified locally until then |
| LARES-091 | Propose a `react-application` profile to engineering-standards | Follow-up of ADR 0006. Do it after M4, when real conventions exist |
| LARES-092 | Propose a Tauri/Rust desktop guidance profile to engineering-standards | No Rust profile exists. Do it after M4 |
| LARES-093 | `career` and `home` modules | v1.x (ADR 0013) |
