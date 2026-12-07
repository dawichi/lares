# Work Queue

Last updated: 2026-12-07. Milestones are in [`../delivery-plan.md`](../delivery-plan.md).

## M2: Ready (in this order)

LARES-010 (doctor safety checks) and LARES-013 (hook commands, secret scan) are done. The safety floor comes before any real vault migrates. LARES-011 and LARES-012 stay Proposed.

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

### [LARES-020] [P1] [feat] Claude Code adapter

- **Status:** Ready (since LARES-013 landed)
- **Origin:** design (ADR 0009)
- **Goal:** Claude Code in a vault runs the `lares hook` commands natively.
- **Why now:** Earlier feedback than the Git floor, and the turn-end auto-commit (ADR 0017).
- **Scope:**
  - `template/.lares/adapters/claude-code/`: a `settings.json` template mapping `PreToolUse` (`Write`/`Edit`/`MultiEdit` → pre-write, `Bash` → pre-bash), `PostToolUse` → post-write, `Stop` → turn-end (`stop_hook_active` → `continued`), and `SessionStart` → session-start;
  - a thin translator that reshapes payloads only, holds no logic, and treats exit 2 as a denial;
  - re-verifying the capability table against the official docs;
  - Q-002 for Claude Code skills discovery.
- **Non-goals:** `/setup` installation (LARES-031).
- **Acceptance criteria:**
  - recorded Claude Code payloads (fixtures) map to the expected normalized events, and decisions map back to the documented outputs;
  - an end-to-end test with a stub agent payload denies a push and a secret.
- **Verification:** `bun run test`; a manual session on a temp vault.
- **Affected areas:** `template/.lares/adapters/claude-code/`, cli, docs.
- **Dependencies:** LARES-013 (done), Q-002.
- **Risks:** Hook payload changes upstream. Mitigated by recorded fixtures and the dated capability table.
- **Blocker or question:** None
- **Next action:** Re-read the official hooks reference and record payload fixtures.
- **Owner:** implementation agent
- **Last updated:** 2026-12-07

### [LARES-021] [P1] [feat] Codex adapter

- **Status:** Ready (since LARES-013 landed)
- **Origin:** design (ADR 0009)
- **Goal:** Codex in a vault runs the `lares hook` commands natively.
- **Why now:** v1 supports two agents (ADR 0009).
- **Scope:**
  - `template/.lares/adapters/codex/`: a `hooks.json` template mapping `PreToolUse` (`apply_patch` → pre-write with added lines per file parsed from the patch, `Bash` → pre-bash), `PostToolUse` → post-write, `Stop` → turn-end, and `SessionStart` → session-start, with `command_windows` where needed;
  - a thin translator;
  - the hook-trust walkthrough text for `/setup`;
  - re-verifying the capability table;
  - Q-002 for Codex skills discovery.
- **Non-goals:** `/setup` installation (LARES-031).
- **Acceptance criteria:**
  - recorded Codex payloads (fixtures, including a multi-file `apply_patch`) map to the expected normalized events, and decisions map back;
  - an end-to-end test denies a push and a secret.
- **Verification:** `bun run test`; a manual session on a temp vault.
- **Affected areas:** `template/.lares/adapters/codex/`, cli, docs.
- **Dependencies:** LARES-013 (done), Q-002.
- **Risks:** Codex hooks are newer and may change; project hooks run only after the user trusts them.
- **Blocker or question:** None
- **Next action:** Re-read the official Codex hooks docs and record payload fixtures.
- **Owner:** implementation agent
- **Last updated:** 2026-12-07

## Later milestones: Proposed

Each item is expanded to the full format when it becomes Ready.

| ID | Pri | Title | Milestone | Depends on / blocked by |
|---|---|---|---|---|
| LARES-011 | P2 | `lares today` with an injected clock | M2 | LARES-005 |
| LARES-012 | P2 | `lares build` → `derived/` | M2 | LARES-005 |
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
