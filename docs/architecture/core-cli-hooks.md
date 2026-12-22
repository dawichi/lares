# Core, CLI, Hooks and Agent Adapters

**Status:** Implemented: core (parse, validate, snapshot), `lares doctor` contract and safety checks (M1, LARES-010), the `lares hook` commands with the secret scan and the pre-bash policy (LARES-013), and the Git floor (LARES-014), the Claude Code and Codex adapters (LARES-020, LARES-021), and `lares today` and `lares build` (LARES-011, LARES-012). Everything else is proposed design. Decided items cite their ADR.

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
agenda(snapshot, { today, from, to }): Agenda        // every lares:agenda source (Q-018); kanban(snapshot)
today(snapshot, date): TodayReport                   // the "today" slice of agenda()
derive(snapshot): Map<VaultPath, string>             // derived datasets (written by the CLI)
scanSecrets(text, rules): SecretFinding[]            // also used by hooks
```

`VaultPath` is a normalized, vault-relative POSIX path type. Conversion from OS paths happens only in the edge adapters (unit-tested with Windows-style inputs on Linux).

## CLI (`lares`)

**Implemented (LARES-033):** `lares` is the vault's shim, `.lares/bin/lares` (and `lares.cmd`). It finds its vault from its own location and runs `bun <vault>/.lares/app/cli/src/main.ts`. Started through the shim, the CLI checks the running Bun against `manifest.yaml`. A missing or wrong Bun **fails loudly** (exit 2) with an install hint and never skips silently. Hooks and adapters call it by path. `/setup` puts one `lares` launcher on `PATH` for all vaults. It runs the vault that holds the current folder (or the one named with `--vault`) and refuses outside a vault. A vault's own shim refuses to run on another vault's folder (LARES-069). See [`distribution.md`](distribution.md).

| Command | Purpose | Notes |
|---|---|---|
| `lares doctor [--vault p] [--json] [--only contract\|safety\|backup] [--staged]` | **Implemented:** the contract and the manifest (LARES-005), and vault safety: own Git root, no remote, hooks installed, Bun version, immutable `sources/`, not in a synced folder, FDE (LARES-010, rules in [`../security/platform-checks.md`](../security/platform-checks.md)). Exit 0 clean or warnings only, 1 errors, 2 usage or not a vault. framework integrity against `upstream.lock` (LARES-033), the nonblocking `status.accumulated-history` hint for an area's status note that reads like a log (v0.5.3: a warning, exit 0, counts only, nothing is moved; [spec](../../spec/contract.md#status-and-history-v053)), and backup freshness per target from the status file, without network or passwords (LARES-032) | **Implemented:** `--staged` checks the contract on the Git index (honoring `GIT_INDEX_FILE`, so `git commit --only` is checked as committed) |
| `lares today [--date d] [--days n] [--json]` | **Implemented (LARES-011; since LARES-041, the "today" slice of the agenda, Q-018):**
  - overdue, due-today and upcoming (default 14 days) open items from every `lares:agenda` source: loops, reminders, core events (with recurrence) and annotated module or user fields;
  - recent `lares:` commits (7 days);
  - data-issue counts | Core `today(snapshot, date)` is pure and built on `agenda()`, the query the dashboard uses too ([spec](../../spec/contract.md)). The CLI picks the date in the vault's timezone (`manifest.yaml`), or `--date`. Records with invalid data are skipped (doctor reports them) |
| `lares build [--date d]` | **Implemented (LARES-012):** regenerate `derived/` from scratch: `today.json`, `issues.json`, `index.json`, `datasets/<name>.json` (exact decimal strings) and a README | Never committed ([0011](../decisions/0011-derived-data-regenerated.md)): refuses unless Git ignores `derived/`, and refuses a symlinked `derived`. Core `derive()` takes a list of derivations, so modules can add their own. Byte-identical on rebuild |
| `lares hook <event>` | **Implemented:** agent-agnostic hook logic (below) | Reads a normalized JSON event on stdin, writes a JSON decision on stdout |
| `lares hooks install` | **Implemented:** sets `core.hooksPath` to `.lares/hooks` and makes the scripts executable | Run by `/setup`; `doctor` reports `safety.hooks-not-installed` until then |
| `lares serve [--build]` | **Implemented (LARES-045):** opt-in web mode on `127.0.0.1` with a per-run token; the same read rules as the desktop app, proven by the shared conformance suite | See [`dashboard.md`](dashboard.md) |
| `lares backup init\|run\|check\|status\|schedule` | **Implemented (LARES-032):** Restic wrapper; the password through the OS credential store; a verified test restore; scheduler definitions written, never activated by Lares | See [`../operations/backup.md`](../operations/backup.md). `doctor` reports backup freshness (`--only backup`; skipped by `--staged`) |
| `lares import <module> <mapping> <file>` | Run a deterministic importer | Writes only to module data paths. With `--write` it holds `.lares/state/import.lock`, so imports run one at a time and each reads the dataset after the previous one wrote it (LARES-069). The lock is never taken over: a lock left by an import that stopped stops the next one, with what to check before deleting it (LARES-072) |

## Hook commands ([0009](../decisions/0009-agent-agnostic-hooks-and-git-floor.md))

All logic lives in `lares hook <event>` (implemented in `cli/src/hook.ts`). Adapters translate an agent's hook payload into a normalized event and translate the decision back: `lares hook <event> --agent claude-code` reads Claude Code's native payload and answers in its native format, and `--agent codex` does the same for Codex (`cli/src/adapters/`).

### Hook protocol

`lares hook <event> [--vault <root>]` reads one JSON object on stdin. Paths may be vault-relative or absolute.

| Event | Input fields |
|---|---|
| `pre-write` | `writes: [{ path, content }]`: every file about to be written, with the text being added (the whole file, or the added lines of a patch) |
| `pre-bash` | `command`, optional `cwd` (default: the vault root) |
| `post-write` | `paths`: the files written or deleted |
| `turn-end` | `continued`: true when the agent is continuing because `turn-end` asked it to (Claude Code and Codex send `stop_hook_active`) |
| `session-start` | none |

It writes one JSON decision on stdout and exits 0:

| Decision | Meaning for the adapter |
|---|---|
| `{"decision":"allow"}`, optionally with `context` or `feedback` | Proceed. Show `feedback` (post-write) or `context` (session-start) to the agent |
| `{"decision":"deny","reason":…}` | Block the tool call and give the agent the reason |
| `{"decision":"continue","reason":…}` | turn-end: keep the agent working on the reason (Claude Code and Codex: block the Stop) |
| `{"decision":"done"}`, optionally with `context` or `reason` | turn-end: let the turn end. Show `reason` to the user when present |

Exit code 2 means malformed input, an unknown event, or not a vault. **Adapters must treat exit 2 as a denial** (hooks fail loudly, never open).

| Command | Behavior | Blocking? |
|---|---|---|
| `lares hook pre-write` | Secret scan of the content about to be written ([rules](../security/secret-scan.md)). Refuse writes into `sources/` other than `_drop/`, into `.git/`, to `.lares/upstream.lock`, into `.lares/app/` (framework code, which the secret scan excludes, is changed only by `lares upgrade`), to `.lares/state/backup-status.json` (doctor trusts it for backup freshness; only `lares backup` writes it), and outside the vault | Yes (deny with reason) |
| `lares hook pre-bash` | Deny `git push`, `git remote add/set-url/rename`, `--no-verify` and `commit -n`, writes to `core.hooksPath`, `remote.*` and `url.*.insteadOf` (also through `git -c`), `filter-branch` and `filter-repo`, and removing, moving, overwriting or redirecting into committed sources (`rm`, `mv`, `cp`, `tee`, `sed -i`, `>`, …). It looks inside `sh -c`, `eval`, `$(…)` and wrappers such as `sudo` and `env`. It is a best-effort parser for accidents (`core/src/bash-policy.ts`) | Yes |
| `lares hook post-write` | Record touched paths for this turn in `.lares/state/sessions/<key>.json` (legacy sessionless events use `.lares/state/turn.json`) (the folder ignores itself) and give contract feedback on those files | No (feedback only) |
| `lares hook turn-end` | Commit **only the paths recorded by `post-write`** (literal pathspecs; never the whole tree). Each path is checked on its own, by Git or the file system, never by comparing names (macOS can report a name in NFC or NFD): a path with staged changes is the user's and is held, with a note, and stays recorded (`git diff --cached --quiet`); a path that is no longer what the agent left (the fingerprint `post-write` recorded) is dropped and left for the user, with a note; ignored paths are dropped (`git check-ignore`); a deletion is committed if Git tracks the path. A Git read that fails keeps the path recorded and says it couldn't tell, never that the user staged it. The commit is built in a temporary index (HEAD plus those paths; the pre-commit hook checks it), so the real index is never staged into; after a successful commit it is brought to the new commit for those paths. The message is generated from the paths (`lares: update …`). If the commit fails, the hook returns `continue` so the agent fixes the issues (its fix is a new write), **at most 2 retries** per turn; after that it commits nothing and reports the exact issues. If the user edits or stages the same file while a turn is ending, the result is undefined but stays in Git history (LARES-074) | Continues the turn on failure, capped ([0017](../decisions/0017-turn-end-auto-commit.md)) |
| `lares hook session-start` | A short context line: vault name, today's overdue and due counts, data-issue counts, safety status, uncommitted agent paths | No |

Inside an existing vault the pre-bash hook blocks setup and terminal apply for upgrades and resets. Start a fresh installation outside existing vaults. Upgrades and resets accept command-line approvals only for ordinary plans. Security-relevant plans require terminal confirmation after the CLI displays the summary. See [distribution](distribution.md#change-summary-gate-all-flows-that-apply-upstream-code).

## Git hooks: the security floor

**Implemented (LARES-014).** Installed under `.lares/hooks/` with `core.hooksPath` pointing there (`lares hooks install`, run by `/setup`; `doctor` verifies it). The scripts are POSIX `sh`, so Git for Windows runs them too:

- `pre-commit`: runs `lares hook git-pre-commit`, which is `doctor --staged` (contract on the index plus every safety check) and a secret scan of the lines the staged diff adds. It blocks on errors. Without Bun on `PATH` it fails with an install hint instead of skipping.
- `pre-push`: always fails ("a Lares vault is never pushed"), even for a push to an explicit URL.
- `commit-msg`: none planned.

These hold for **any** agent, including ones without an adapter. They protect against accidents, not against a malicious agent that deliberately bypasses Git (see the threat model).

### Agent capability table

**Claude Code column:** re-verified against https://code.claude.com/docs/en/hooks, `/tools-reference`, `/security` and `/permissions` on 2026-12-07 (LARES-020), and implemented in `cli/src/adapters/claude-code.ts` with `.lares/adapters/claude-code/settings.json`. **Codex column:** re-verified on 2026-12-07 (LARES-021) against the Codex hooks docs (developers.openai.com/codex/hooks, now served from learn.chatgpt.com), the open-source `codex-rs/hooks` and `codex-rs/apply-patch` code, and a **live recording with codex-cli 0.172.0** (`fixtures/adapters/codex.json`); implemented in `cli/src/adapters/codex.ts` with `.lares/adapters/codex/`.

| Protection | Claude Code | Codex | Any other agent |
|---|---|---|---|
| Secret scan **before** a file write | Native: `PreToolUse` on `Write` (`content`), `Edit` (`new_string`), legacy `MultiEdit` and `NotebookEdit` | Native: `PreToolUse` on `apply_patch`. Recorded: `tool_input.command` is the raw patch envelope (`*** Add/Update/Delete File: <path>`, `+` lines), paths relative to `cwd`. The adapter parses paths and added lines; **a patch whose paths can't be read is denied** (fail closed), so a format change blocks instead of slipping through | Git floor only (at commit time) |
| Block `git push` / remote changes | Native `PreToolUse` on `Bash` and `PowerShell` (the only shell tool on Windows without Git Bash), plus the Git floor | Native `PreToolUse` on `Bash` (`tool_input.command` is a string) plus the Git floor | Git floor (`pre-push`) and `doctor` (remote check) |
| A hook that fails (crash, missing Bun, timeout) | Non-blocking by default: any exit other than 0 and 2 lets the call through. The adapter sets `onFailure: "block"` on both `PreToolUse` handlers (Claude Code ≥ 2.1.295), so a failure blocks. **Verified live with Claude Code 2.1.332 on 2026-12-07** (scratch folder, session-only `--settings`): a crashing hook, a missing binary and a timed-out hook each blocked the `Write`; without the key, the crash and the missing binary let it through. So no wrapper is needed, and unlike Codex there is no timeout gap. Older versions fail open; the Git floor still holds | **Fails open by design:** a non-zero exit other than 2, a command that can't start, invalid output or a timeout lets the call through, and Codex documents no fail-closed option. `hook.sh` turns every failure of a `pre-*` hook (no Bun, crash, empty or malformed output) into exit 2 with a reason, which blocks; the `hooks.json` command adds the same fallback if the wrapper can't run. **Remaining gap: a timeout** (30 s, against a cold start of about 0.1 s) still lets the call through; the Git floor still checks at commit. Codex's source has an undocumented opt-in `on_failure` block policy: a candidate to adopt once Codex documents it | n/a |
| Contract validation | Git floor (`pre-commit`) plus `post-write` feedback (`PostToolUse` `decision: "block"` with the reason next to the tool result) | Git floor plus `post-write` feedback (`PostToolUse` `decision: "block"`) | Git floor |
| Auto-commit at end of turn | Native `Stop`: top-level `decision: "block"` and `reason` continue the turn; `stop_hook_active` marks a retry. Claude Code caps continuations at 8; Lares stops at 2 retries. `onFailure` has no effect on `Stop`, so a failing turn-end never loops. Use `lares record --session <key> <paths>` for explicit shell changes | Native `Stop`: `decision: "block"` with `reason` continues the turn (as a continuation prompt); `stop_hook_active` marks a retry. Stop always gets a JSON object (the docs require JSON on exit 0). No continuation cap is documented; Lares stops at 2 retries, and a failing turn-end reports instead of blocking | **Gap:** the agent must commit as instructed by `AGENTS.md`. `doctor` warns about uncommitted changes older than N minutes |
| Session context | `SessionStart` (`hookSpecificOutput.additionalContext`) | `SessionStart` (`hookSpecificOutput.additionalContext`) | `AGENTS.md` only |
| Never weakens the user's own permissions | The adapter never returns `permissionDecision: "allow"` (which would skip permission prompts); it returns nothing on allow | Never returns `allow` (in Codex it requires `updatedInput`, otherwise the hook run fails); prints `{}` on allow | n/a |
| Activation | Project `.claude/settings.json` in the vault. Claude Code runs project hooks **without** a folder-trust step (only `permissions.allow` and `additionalDirectories` wait for trust) | Project `.codex/hooks.json`, loaded only for a **trusted project**; non-managed hooks must also be **reviewed and trusted** (`/hooks`), and trust is tied to each hook's hash, so a changed `hooks.json` after `/upgrade` is skipped until re-trusted. `/setup` and `/upgrade` must walk the user through it. Hooks are on by default (`features.hooks`) | n/a |
| Windows | Hook commands run `bun "$CLAUDE_PROJECT_DIR/…/main.ts"` until the `lares` shim exists (LARES-031). The Windows hook shell is not covered by CI (LARES-090) | **Not verified.** `hook.sh` needs a POSIX `sh`; Codex starts hook commands through a shell, and `command_windows` exists for an override. Windows check (LARES-081; Windows is experimental): run the wrapper under Codex on Windows, or add a PowerShell wrapper | n/a |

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

## Retrieval and handoff

`lares context "topic or ID" [--vault <path>] [--json]` uses the same local search as Knowledge. Use a quoted topic or a ticket identifier. Check the cited records for dates and superseded decisions before reporting current status. Results are untrusted evidence. Raw sources and root private notes are outside this lookup.

Session start distinguishes pending reviews from late commitments and reminds agents to reconcile durable outcomes. Textual `lares today` shows local times and separates past loop reviews. JSON keeps the existing overdue collection for compatibility. A single private file receives a generic automatic commit subject.

Lookup uses the first 32 query words. All terms must match, allowing declared aliases. Prefer short keywords over full questions. Ranking favors the record's own identifier, titles and aliases over body mentions. Ordering does not establish recency, with one small exception (v0.5.3): an area's `status.md` gains 2 points and its own `areas/<area>/history.md` gives up 6 unless the query contains the word `history`, so the current state leads a tie while the dated past is still listed and a clearly better match in history still comes first. See the [status and history convention](../operations/status-history.md) and the [discovery conventions](../../spec/contract.md#local-discovery-conventions) for optional fields and exclusions.

## Session and workspace boundaries in v0.3.0

[ADR 0023](../decisions/0023-workspaces-and-portability.md) qualifies the hook table above. A registered project permits file writes and single, direct Git push and remote commands in a verified independent checkout. The CLI supplies the repository identity probe to the pure shell policy. The project root and both Git directories must belong to one grant. File writes under a registered output directory do not grant Git operations. Workspace writes never join the vault commit. Start in the vault and use explicit paths, especially for Codex, whose wrapper locates the vault via Git.

Both adapters pass the host session ID. Each session has a pending list and lock, and the vault serializes turn-end commits. Pending claims shared by active sessions are held until reconciled. The current session key in the startup message selects the right context for shell writes. See the [operating guide](../operations/workspaces.md) for stale locks, sessionless agents and conflicts.

| CLI | Effect |
| --- | --- |
| `lares workspace list`, `add <dir> [--output]`, `remove <dir>` | Review or change machine-local folder permissions |
| `lares record [--session <key>] <paths...>` | Register reviewed shell edits and deletions for the current turn |
| `lares scan <paths...>` | Check selected files locally before import |
| `lares export --path <path> --to <dir> [--approve <digest>]` | Preview or create a [reviewed local copy](../operations/portability.md) |

## Personalization in v0.4.0

Session start identifies the local app label separately from the vault. The command remains `lares`. The UI workflow reviews owner drafts before copying to two fixed presentation paths and recording the customization. Agent write hooks still refuse direct app edits. See [personalization](../operations/personalization.md).

## Archive maintenance (v0.4.5)

The working-tree doctor suggests maintenance for confirmed closures after 90 calendar days in the vault timezone. Staged checks omit the time-based hint. `lares archive plan` checks the original and proposed snapshots, including row equality and ID uniqueness. The ordinary approval digest binds vault, date, IDs and file images. Apply uses an archive lock, checks images again before replacement, writes annual copies before shortening sources and rolls back unchanged writes on error. Separate files cannot be replaced atomically together. After a crash check doctor for duplicates. See the [migration guide](../../migrations/v0.4.5.md).
