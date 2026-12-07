# Work Queue

Last updated: 2026-12-07. Milestones are in [`../delivery-plan.md`](../delivery-plan.md).

## M2: Ready (in this order)

The safety floor comes before any real vault migrates. LARES-020 and LARES-021 become Ready once LARES-013 lands. LARES-011 and LARES-012 stay Proposed.

### [LARES-010] [P1] [feat] `lares doctor` safety checks

- **Status:** Ready
- **Origin:** design (ADR 0004)
- **Goal:** `lares doctor` refuses an unsafe vault: a Git remote, a cloud-synced location, a wrong Bun version, unset hooks, or modified sources. It warns when full-disk encryption is off or can't be confirmed.
- **Why now:** The ADR 0004 guarantees must hold before any real vault is migrated.
- **Scope:** The Q-013 rule set (`docs/security/platform-checks.md`, to be written), with pure classifiers in core (`core/src/safety/`) and probes at the CLI edge (`git`, `fdesetup`, `findmnt`/`lsblk`, PowerShell). Checks:
  - the vault is a Git work-tree root;
  - no remote and no remote-related config;
  - not inside a synced folder (path and marker signatures, Linux mount types);
  - FDE on, off or unknown;
  - `core.hooksPath` is `.lares/hooks`;
  - the running Bun matches `manifest.yaml`;
  - no committed file under `sources/` (outside `_drop/`) has been modified, deleted or renamed, in history or in the working tree.

  `doctor --only contract|safety` selects a part. Human and JSON output gain a safety section. Exit 1 on safety errors.
- **Non-goals:** backup freshness (LARES-032), `upstream.lock` integrity (LARES-031), installing hooks (LARES-014).
- **Acceptance criteria:**
  - every case in `fixtures/platform/` gives the expected result;
  - a temp Git vault with a remote, or inside a synthetic synced folder, fails;
  - a temp Git vault with hooks set passes with at most FDE warnings;
  - CI runs `doctor --only contract` on the demo vault (it is not its own Git repository).
- **Verification:** `bun run test`; manual `lares doctor` on a temp vault on macOS.
- **Affected areas:** core `safety/`, cli `doctor.ts` and probes, `fixtures/platform/`, `.github/workflows/ci.yml`, docs.
- **Dependencies:** LARES-005; Q-013 (rule set proposed in `platform-checks.md`).
- **Risks:** Platform probes that can't be run in CI (Windows). Mitigated by testing parsers on recorded outputs and warning when unknown.
- **Blocker or question:** None
- **Next action:** Write the Q-013 rule set and fixtures.
- **Owner:** implementation agent
- **Last updated:** 2026-12-07

### [LARES-013] [P1] [feat] `lares hook` commands and the secret scan

- **Status:** Ready
- **Origin:** design (ADR 0009, ADR 0017)
- **Goal:** Agent-agnostic hook logic that adapters call with a normalized JSON event on stdin and that answers with a normalized JSON decision on stdout.
- **Why now:** Adapters (LARES-020/021) and the Git floor (LARES-014) depend on it.
- **Scope:**
  - the Q-017 secret-scan rule set in core (`docs/security/secret-scan.md`, to be written);
  - `lares hook pre-write`: secret scan, refuse `sources/` outside `_drop/`, refuse paths outside the vault;
  - `lares hook pre-bash`: deny push, remote changes, `--no-verify`, hooks-path changes, history rewriting, and removing or overwriting committed sources;
  - `lares hook post-write`: record touched paths in `.lares/state/` (self-ignored) and give contract feedback for them;
  - `lares hook turn-end`: stage only the recorded paths, commit, at most 2 retries, then leave the changes staged and report (ADR 0017);
  - `lares hook session-start`: a context line.
- **Non-goals:** agent adapters, overdue counts (LARES-011), Git hook scripts (LARES-014).
- **Acceptance criteria:**
  - all `fixtures/secrets/` true positives are found and no false positive is;
  - pre-bash table tests pass;
  - turn-end tests in temp Git repos cover: success, failure with continue, give-up after 2 retries, and the user's own unrelated edits not staged.
- **Verification:** `bun run test`.
- **Affected areas:** core `secrets.ts`, cli `hook/`, `fixtures/secrets/`, docs.
- **Dependencies:** Q-017 (rule set proposed in `secret-scan.md`).
- **Risks:** False positives blocking legitimate writes. Mitigated by checksums, issuer prefixes and the fixtures.
- **Blocker or question:** None
- **Next action:** Write the Q-017 rule set and fixtures.
- **Owner:** implementation agent
- **Last updated:** 2026-12-07

### [LARES-014] [P1] [feat] Git floor: `pre-commit`, `pre-push`, install helper

- **Status:** Ready
- **Origin:** design (ADR 0009)
- **Goal:** Protections that hold for any agent and for the user: a commit with contract errors or secrets is blocked, and a push always fails.
- **Why now:** It is the security floor for agents without an adapter.
- **Scope:**
  - `lares doctor --staged`: contract checks on the index snapshot, plus the safety checks;
  - `lares hook git-pre-commit`: `doctor --staged` plus a secret scan of the lines the staged diff adds;
  - `template/.lares/hooks/pre-commit` and `pre-push` (thin `sh` scripts that fail loudly without Bun);
  - `lares hooks install`, which sets `core.hooksPath` to `.lares/hooks`.
- **Non-goals:** the `lares` shim on `PATH` (LARES-031).
- **Acceptance criteria:** in a temp Git vault,
  - a commit adding an invalid registry row or a fake IBAN is blocked;
  - a valid commit passes;
  - `git push` fails;
  - `doctor --staged` at design scale is under 2 s (benchmark recorded).
- **Verification:** `bun run test`, `bun run bench:doctor`.
- **Affected areas:** cli, `template/.lares/hooks/`, docs.
- **Dependencies:** LARES-013.
- **Risks:** Windows Git runs hook scripts through its bundled `sh`; covered by keeping scripts POSIX `sh`.
- **Blocker or question:** None
- **Next action:** Start after LARES-013.
- **Owner:** implementation agent
- **Last updated:** 2026-12-07

## Later milestones: Proposed

Each item is expanded to the full format when it becomes Ready.

| ID | Pri | Title | Milestone | Depends on / blocked by |
|---|---|---|---|---|
| LARES-011 | P2 | `lares today` with an injected clock | M2 | LARES-005 |
| LARES-012 | P2 | `lares build` → `derived/` | M2 | LARES-005 |
| LARES-020 | P1 | Claude Code adapter; re-verify the capability table (Ready once LARES-013 lands) | M2 | LARES-013, Q-002 |
| LARES-021 | P1 | Codex adapter, including the hook-trust walkthrough; re-verify the capability table (Ready once LARES-013 lands) | M2 | LARES-013, Q-002 |
| LARES-030 | P1 | Module format and the media-log module; `spec/` | M3 | Q-011 |
| LARES-031 | P1 | `template/`, `setup/SETUP.md`, `upstream.lock` writer, `lares` shim install | M3 | LARES-030 |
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
| LARES-080 | P1 | Publish gate: Q-001, Q-010, Q-015; enable the full OS CI matrix; branch protection with required checks (CI-004); `SECURITY.md`; `CONTRIBUTING.md` | Gate | all |

## Deferred

| ID | Title | Reason / trigger |
|---|---|---|
| LARES-090 | macOS and Windows CI matrix, including Tauri builds | Deferred until the repository is public (free Actions minutes). macOS is verified locally until then |
| LARES-091 | Propose a `react-application` profile to engineering-standards | Follow-up of ADR 0006. Do it after M4, when real conventions exist |
| LARES-092 | Propose a Tauri/Rust desktop guidance profile to engineering-standards | No Rust profile exists. Do it after M4 |
| LARES-093 | `career` and `home` modules | v1.x (ADR 0013) |
