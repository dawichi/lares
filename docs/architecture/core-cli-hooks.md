# Core, CLI, Hooks and Agent Adapters

**Status:** Core (parse, validate, snapshot) and `lares doctor` contract and safety checks are **implemented** (M1, LARES-010). Everything else is proposed design. Decided items cite their ADR.

## Core (`.lares/app/core/`)

Pure TypeScript ([0007](../decisions/0007-bun-runtime-and-runtime-agnostic-core.md)): no Bun, Node, `fs`, `path`, DOM or Tauri imports. A lint rule (Biome `noRestrictedImports`) plus a test that imports core in a plain environment enforce this.

Proposed public API:

```ts
// Ports implemented at the edges
interface VaultReader { list(dir: VaultPath): Promise<VaultEntry[]>; readText(p: VaultPath): Promise<string> }
interface Clock { today(): IsoDate }                 // injected: `today` is deterministic
interface Platform { pathStyle: 'posix' | 'win32' }  // path normalization only

// Pure functions
parseNote(path, text): ParsedNote | DataIssue[]
parseRegistry(path, text, schema): RegistryRows
parseCsv(path, text, tableSchema): DatasetRows
loadSchemas(files): SchemaSet
buildSnapshot(files: Map<VaultPath, string>, schemas: SchemaSet): VaultSnapshot
validate(snapshot): DataIssue[]
today(snapshot, clock): TodayReport                  // overdue loops/reminders, upcoming milestones
derive(snapshot): Map<VaultPath, string>             // derived datasets (written by the CLI)
scanSecrets(text, rules): SecretFinding[]            // also used by hooks
```

`VaultPath` is a normalized, vault-relative POSIX path type. Conversion from OS paths happens only in the edge adapters (unit-tested with Windows-style inputs on Linux).

## CLI (`lares`)

`lares` is a shim on the user's `PATH` (installed by `/setup`) that runs `bun <vault>/.lares/app/cli/main.ts` after checking the Bun version against `manifest.yaml`. A missing or wrong Bun **fails loudly** with an install hint and never skips silently.

| Command | Purpose | Notes |
|---|---|---|
| `lares doctor [--vault p] [--json] [--only contract\|safety] [--staged]` | **Implemented:** the contract and the manifest (LARES-005), and vault safety: own Git root, no remote, hooks installed, Bun version, immutable `sources/`, not in a synced folder, FDE (LARES-010, rules in [`../security/platform-checks.md`](../security/platform-checks.md)). Exit 0 clean or warnings only, 1 errors, 2 usage or not a vault. **Planned:** `upstream.lock` integrity (LARES-031), backup freshness per target (LARES-032) | `--staged` (LARES-014) validates the index for pre-commit |
| `lares today [--date d]` | Overdue loops and reminders, upcoming items | Deterministic, with an injectable date |
| `lares build` | Regenerate `derived/` | Never committed ([0011](../decisions/0011-derived-data-regenerated.md)) |
| `lares hook <event>` | Agent-agnostic hook logic (below) | Reads a normalized JSON event on stdin |
| `lares serve` | Opt-in web mode | See [`dashboard.md`](dashboard.md) |
| `lares backup run\|status\|check` | Restic wrapper | See [`../operations/backup.md`](../operations/backup.md) |
| `lares import <module> <mapping> <file>` | Run a deterministic importer | Writes only to module data paths |

## Hook commands ([0009](../decisions/0009-agent-agnostic-hooks-and-git-floor.md))

All logic lives in `lares hook <event>`. Adapters translate an agent's hook payload into a normalized event:

```json
{ "event": "pre-write", "agent": "codex", "paths": ["areas/finance-ledger/data/transactions.csv"], "content": "…added text…", "command": null }
```

| Command | Behavior | Blocking? |
|---|---|---|
| `lares hook pre-write` | Secret scan of the content about to be written (full IBANs/PANs, API tokens, private keys, password-like assignments). Refuse writes into `sources/` other than `_drop/`, and refuse writes outside the vault | Yes (deny with reason) |
| `lares hook pre-bash` | Deny `git push`, `git remote add/set-url`, `--no-verify`, `git config core.hooksPath`, and rewriting history of `sources/` | Yes |
| `lares hook post-write` | Record touched paths for this turn (in `.lares/state/`, git-ignored) and give quick contract feedback on those files | No (feedback only) |
| `lares hook turn-end` | Stage **only the paths recorded by `post-write`** (never `git add -A`; never the user's own edits) and commit with a generated message. The Git pre-commit hook runs. If it fails, return a "continue" decision so the agent fixes the issues, **at most 2 retries**. After that, commit nothing, leave the changes staged, and report the exact issues to the user | Continues the turn on failure, capped ([0017](../decisions/0017-turn-end-auto-commit.md)) |
| `lares hook session-start` | Print a short context line (vault name, overdue count, data-issue count) | No |

### Git hooks: the security floor

Installed under `.lares/hooks/` with `core.hooksPath` pointing there (set by `/setup`; `doctor` verifies it):

- `pre-commit`: `lares doctor --staged` (contract plus safety) and a secret scan of the staged diff. Blocks on errors.
- `pre-push`: always fails ("this vault never has a remote").
- `commit-msg`: none planned.

These hold for **any** agent, including ones without an adapter. They protect against accidents, not against a malicious agent that deliberately bypasses Git (see the threat model).

### Agent capability table

Verified against each agent's official documentation on 2026-12-07. Re-verify at implementation (LARES-020/021).

| Protection | Claude Code | Codex | Any other agent |
|---|---|---|---|
| Secret scan **before** a file write | Native: `PreToolUse` on `Write`/`Edit`/`MultiEdit` (content in `tool_input`) | Native: `PreToolUse` on `apply_patch` (the patch text is in `tool_input.command`; the adapter parses added lines and target paths) | Git floor only (at commit time) |
| Block `git push` / remote changes | Native `PreToolUse` on `Bash` plus the Git floor | Native `PreToolUse` on `Bash` plus the Git floor | Git floor (`pre-push`) and `doctor` (remote check) |
| Contract validation | Git floor (`pre-commit`) plus `post-write` feedback | Git floor plus `post-write` feedback | Git floor |
| Auto-commit at end of turn | Native `Stop` hook (can block to continue) | Native `Stop` hook (`decision: "block"` continues the turn) | **Gap:** the agent must commit as instructed by `AGENTS.md`. `doctor` warns about uncommitted changes older than N minutes |
| Session context | `SessionStart` | `SessionStart` | `AGENTS.md` only |
| Activation | Project `.claude/settings.json` in the vault | Project `.codex/hooks.json`. **Codex requires the user to review and trust project hooks** before they run, and `/setup` must walk the user through it | n/a |
| Windows | Hook commands call the `lares` shim | Uses `command_windows` override where needed | n/a |

Agents without a native adapter remain protected by the Git floor. More adapters can be added later as modules.

## Write → validate → commit (J2)

```
agent edits file ──pre-write──▶ secret scan / path rules ──deny?──▶ agent told why
        │ allowed
        ▼
   file written ──post-write──▶ record path, quick validation feedback
        ▼
   turn ends ──turn-end──▶ git add <recorded paths only> ─▶ pre-commit: doctor --staged + secret scan
                                     │ fail: continue the turn (max 2 retries), then stop: staged, uncommitted, issues reported
                                     │ pass: commit "lares: <summary>"
```
