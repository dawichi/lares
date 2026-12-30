# Core, CLI, Hooks and Agent Adapters

**Status:** Implemented: core (parse, validate, snapshot), `lares doctor` contract and safety checks (M1, LARES-010), the `lares hook` commands with the secret scan and the pre-bash policy (LARES-013), and the Git floor (LARES-014), the Claude Code and Codex adapters (LARES-020, LARES-021), and `lares today` and `lares build` (LARES-011, LARES-012). Everything else is proposed design. Decided items cite their ADR.

## Core (`.lares/app/core/`)

Pure TypeScript ([0007](../decisions/0007-bun-runtime-and-runtime-agnostic-core.md)): no Bun, Node, `fs`, `path`, DOM or Tauri imports. A lint rule (Biome `noRestrictedImports`) plus a test that imports core in a plain environment enforce this.

Proposed public API:

```ts
// Ports implemented at the edges
interface VaultReader { listFiles(): Promise<readonly VaultPath[]>; readText(path: VaultPath): Promise<string> }  // implemented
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

**`VaultReader` (implemented, `core/src/vault-reader.ts`).** The port has two methods. `listFiles()` returns every file of the vault as a vault-relative `VaultPath` (not one directory at a time, and without `.git/` and `node_modules/`). `readText(path)` returns one file as UTF-8 text, or throws with a message that names the problem. `isRelevantFile` decides which listed files core reads: Markdown and CSV content, the manifest, schemas, view files and module manifests. It never reads `private/`, `workspaces/`, `mirrors/`, `sources/` or `derived/`. `readVaultFiles(reader)` lists, filters and reads each file on its own and returns a `VaultFiles` map. A file that fails to read (not UTF-8, too large, deleted after the listing, a permission error) is left out of the map and listed in its `unreadable` property with a short reason that never quotes its content, so `buildSnapshot` can report it as `file.unreadable` and keep the rest of the vault ([one bad file never hides the vault](vault-and-contract.md)). Only a failure to list the vault rejects. There are three implementations, one per edge:

| Implementation | Edge | Reads |
|---|---|---|
| `BunVaultReader` (`cli/src/fs-reader.ts`) | CLI | The working tree, with strict UTF-8 and the dashboard's 20 MB limit |
| `GitIndexReader` (`cli/src/git-index-reader.ts`) | `lares doctor --staged`, the Git floor | The Git index, so the files are checked as they will be committed |
| `TauriVaultReader` (`desktop/ui/src/tauri-reader.ts`) | Dashboard, desktop and web mode | The `vault_list` and `vault_read_text` commands, which `lares serve` answers with the same allow-list rules in web mode |

The other two lines of the block's ports (`Clock`, `Platform`) are not ports in the code: `today` is a field of the agenda query and the path style is an argument of the path functions ([overview](overview.md#components-and-dependency-direction)).

## CLI (`lares`)

**Implemented (LARES-033):** `lares` is the vault's shim, `.lares/bin/lares` (and `lares.cmd`). It finds its vault from its own location and runs `bun <vault>/.lares/app/cli/src/main.ts`. Started through the shim, the CLI checks the running Bun against `manifest.yaml`. A missing or wrong Bun **fails loudly** (exit 2) with an install hint and never skips silently. Hooks and adapters call it by path. `/setup` puts one `lares` launcher on `PATH` for all vaults. It runs the vault that holds the current folder (or the one named with `--vault`) and refuses outside a vault. A vault's own shim refuses to run on another vault's folder (LARES-069). See [`distribution.md`](distribution.md).

| Command | Purpose | Notes |
|---|---|---|
| `lares doctor [--vault p] [--json] [--only contract\|safety\|backup] [--staged]` | **Implemented:** the contract and the manifest (LARES-005), and vault safety: own Git root, no remote, hooks installed, Bun version, immutable `sources/`, not in a synced folder, FDE (LARES-010, rules in [`../security/platform-checks.md`](../security/platform-checks.md)). Exit 0 clean or warnings only, 1 errors, 2 usage or not a vault. framework integrity against `upstream.lock` (LARES-033), the nonblocking `status.accumulated-history` hint for an area's status note that reads like a log (v0.5.3: a warning, exit 0, counts only, nothing is moved; [spec](../../spec/contract.md#status-and-history-v053)), and backup freshness per target from the status file, without network or passwords (LARES-032) | **Implemented:** `--staged` checks the contract on the Git index (honoring `GIT_INDEX_FILE`, so `git commit --only` is checked as committed) |
| `lares today [--date d] [--days n] [--json]` | **Implemented (LARES-011; since LARES-041, the "today" slice of the agenda, Q-018):**
  - overdue, due-today and upcoming (default 14 days) open items from every `lares:agenda` source: loops, reminders, core events (with recurrence) and annotated module or user fields;
  - recent `lares:` commits (7 days);
  - data-issue counts | Core `today(snapshot, date)` is pure and built on `agenda()`, the query the dashboard uses too ([spec](../../spec/contract.md)). The CLI picks `--date`, else the date in the vault's timezone (`manifest.yaml`, core `vaultDay`, shared with the dashboard), else in the system zone, with a note. Records with invalid data are skipped (doctor reports them). Registry rows follow `checkRegistries` (`core/src/registry-check.ts`), the rule views use: a file missing a required column is not read, and a row that breaks its schema or repeats an id is left out |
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
| `lares hook pre-write` | Secret scan of the content about to be written ([rules](../security/secret-scan.md)). Refuse writes into `sources/` other than `_drop/` (the refusal names `lares file` as the way to file a document that waits in `_drop/`; v0.6.1), into `.git/`, to `.lares/upstream.lock`, into `.lares/app/` (framework code, which the secret scan excludes, is changed only by `lares upgrade`), to `.lares/state/backup-status.json` (doctor trusts it for backup freshness; only `lares backup` writes it), and outside the vault unless the folder is [approved](../operations/workspaces.md). That refusal tells the agent to ask the owner first and how a folder is approved; for a path with a `.git`, `.lares`, `.ssh` or `.gnupg` folder it says approval doesn't help. Protected locations are compared without case and without trailing dots or spaces (`Sources/…`, `.GIT/config` and `sources./…` name the protected file on macOS and Windows); only `sources/_drop/` written exactly so is exempt. A `.git` folder anywhere in the vault (a nested repository's) is refused too. Once the rules pass, it asks Git (`git status`) whether each file already has uncommitted changes the session did not make, and notes those in the session's state (`before`) so turn-end never commits them as the agent's (v0.6.0, issue #8). If that note can't be written (a per-session lock was left behind), the write is refused with the lock to check | Yes (deny with reason) |
| `lares hook pre-bash` | Deny `git push`, `git remote add/set-url/rename`, `--no-verify` and `commit -n`, writes to `core.hooksPath`, `remote.*` and `url.*.insteadOf` (also through `git -c`), `filter-branch` and `filter-repo`, and removing, moving, overwriting or redirecting into committed sources (`rm`, `mv`, `cp`, `tee`, `sed -i` and `-I`, `>`, …). **Since v0.6.1,** `mv` and `git mv` are also refused when they put something into `sources/` outside `_drop/`; before, only what they take from was checked, so a move could replace an original that only the commit floor then caught. The refusal names `lares file`, the one route that adds a document there. An empty argument names no file, so macOS's `sed -i ''` is an ordinary edit; `cp`, `git mv` and `git rm` can read it as the current folder, and there it counts as one. It looks inside `sh -c`, `eval`, `$(…)` and wrappers such as `sudo`, `env`, `timeout`, `nice`, `flock`, `su -c`, `env -S` and `xargs`, skipping their options and values (`sudo -u root rm …`). Since v0.6.0 it also resolves paths where the command runs them (`git -C dir`, and a `cd` earlier in the line, from both the old and the new folder), checks `find -delete`, `find -exec`, `dd of=` and `rsync`, compares names and the vault prefix without case (`RM Sources/…` on macOS), and treats a glob that can match `sources` (`s*`, `*/a.csv`, `[sS]ources`) as touching it. It is a best-effort parser for accidents (`core/src/bash-policy.ts`) | Yes |
| `lares hook post-write` | Record touched paths for this turn in `.lares/state/sessions/<key>.json` (legacy sessionless events use `.lares/state/turn.json`) (the folder ignores itself) and give contract feedback on those files. If the session's lock was left behind by a stopped command, it says the file was written but not recorded, which lock to check and how to record the file afterwards (v0.6.0, issue #19), instead of failing with nothing said | No (feedback only) |
| `lares hook turn-end` | Commit **only the paths recorded by `post-write`** (literal pathspecs; never the whole tree). Each path is checked on its own, by Git or the file system, never by comparing names (macOS can report a name in NFC or NFD): a path with staged changes is the user's and is held, with a note, and stays recorded (`git diff --cached --quiet`); a path `pre-write` noted as already carrying uncommitted changes the agent did not make is dropped and left for the user, with a note, because its commit would record the user's draft as the agent's (v0.6.0, issue #8; `lares import` notes its target the same way); a path that is no longer what the agent left (the fingerprint `post-write` recorded) is dropped and left for the user, with a note; a path inside a nested Git repository, or a folder, is dropped with a note, and a pointer (mode 160000) that reaches the temporary index anyway stops the commit, because Git would store a pointer instead of the files (v0.6.0, issue #21); ignored paths are dropped (`git check-ignore`); a deletion is committed if Git tracks the path. A Git read that fails keeps the path recorded and says it couldn't tell, never that the user staged it. The commit is built in a temporary index (HEAD plus those paths; the pre-commit hook checks it), so the real index is never staged into; after Git records the commit it is brought to the new commit for those paths, path by path and only where nobody else changed that entry meanwhile (v0.5.4, LARES-099). The message is generated from the paths (`lares: update …`). If Git **rejects** the commit (the pre-commit floor exits non-zero), the hook returns `continue` so the agent fixes the issues (its fix is a new write), **at most 2 retries** per turn; after that it commits nothing and reports the exact issues. A commit that is **stopped** (timed out or killed) is not a rejection: nothing is asked of the agent, and a commit Git did record is finished, not repeated ([limits and recovery](#turn-end-limits-and-recovery-v054)). If the user stages the same file while a turn is ending, their staged content stays in the index and is named in the message; it is not in Git history (LARES-074, LARES-099) | Continues the turn on failure, capped ([0017](../decisions/0017-turn-end-auto-commit.md)) |
| `lares hook session-start` | A short context line: vault name, today's overdue and due counts, data-issue counts, safety status, local backup and restore status (including failed first runs, without repository addresses or error details), uncommitted agent paths, and paths another session left uncommitted after an hour without activity (the agent or terminal closed before its turn ended; v0.6.0, issue #7) | No |

When a turn ends with nothing recorded and the session's own state lock was left behind by a stopped command, turn-end says so (which lock, what to check, `lares record` for files written meanwhile) instead of ending in silence. With paths recorded, the commit goes ahead and the lock is reported when the pending list can't be settled ([index sync](#index-sync-lares-099)). `lares import --write` takes the session's lock before it writes the rows and records them under the same lock, so a lock left behind stops it with nothing written; if only the record fails, it says the rows are there and must not be imported again (v0.6.0, issue #19).

**Changes left uncommitted (v0.6.0, issue #7).** A session idle for an hour or more whose recorded paths still have uncommitted changes (as `git status` reports; paths the owner committed or reverted since are not listed) is reported by `lares doctor` (`safety.session-pending`, a warning; not in the pre-commit floor), by `lares today` (an "Uncommitted agent changes" section; `uncommitted` in `--json`) and at another session's start. Lares does not commit them: only the session that wrote them may. What the report says depends on what is known about each path, and it never suggests discarding anything:

- **Only the agent's own changes** (a real session; nothing marked, and the file is still what the agent last wrote): review with `git diff` and commit them, or resume that session to let its turn end commit them.
- **Paths that may also hold the owner's edits** are named separately: `pre-write` noted that they already had uncommitted changes (`before`), or their content is no longer what the agent last wrote, or there is no record of what it wrote. The end-of-turn commit leaves such a path alone, so the report offers no "resume to commit", and advises reviewing with `git diff` and committing what the owner wants. A session with both kinds gets this wording for the whole report, since one commit would not cover both.
- **Changes recorded outside any session** have no session to resume: the owner commits them.
- **Git could not be read:** every path is listed as recorded and unchecked, none is called the agent's alone, and the report says only to check `git status` and `git diff`.
- **A stale note** changes nothing: a note on a path the session never recorded does not make that path a finding, and a path whose changes were committed or reverted since is not listed whatever its note says.

The same care applies where `pre-write` asks Git. If Git cannot be read, the path is noted as possibly changed (holding the agent's write back is the safe mistake), and the messages say "Git could not be read to tell" instead of claiming the file has uncommitted changes; turn-end's note for such a path says the same. When a lock stops `pre-write` from updating a note, the refusal names what is known: a file with changes, a file Git could not be read for, or an old note that only has to be cleared because the file is clean now.

**Sources restored to their first content (v0.6.0, issue #13).** `safety.source-modified` is about the vault as it is, not about history alone: a protected source changed in history whose HEAD (outside the pre-commit floor), index and working-tree content and mode are all back to the first committed version is `safety.source-restored`, a warning. The pre-commit floor judges the index and working tree, not HEAD, so the commit that restores a source is accepted. The error names the command that restores the first version (`git restore --source=<first commit> --staged --worktree -- <path>`). Doctor also warns (`safety.nested-repository`) about a repository the vault tracks only as a pointer.

Inside an existing vault the pre-bash hook blocks setup and terminal apply for upgrades and resets. Start a fresh installation outside existing vaults. Upgrades and resets accept command-line approvals only for ordinary plans. Security-relevant plans require terminal confirmation after the CLI displays the summary. See [distribution](distribution.md#change-summary-gate-all-flows-that-apply-upstream-code).

## Filing a document into `sources/` (v0.6.1)

**Status: implemented in v0.6.1** (`cli/src/file.ts`, `cli/src/hook.ts`, `core/src/bash-policy.ts`), approved by the maintainer on 2026-12-28 and verified on macOS. Windows and Linux desktops are not verified. It answers issue #2: an agent could record a payment and update notes but could not put the new receipt where it belongs. File tools and `cp` were refused with a message about committed files for a file that was new, and a document the owner had moved by hand could not be recorded by the agent either. The owner ended up moving and committing the file. [ADR 0025](../decisions/0025-filing-into-protected-sources.md) records the decision.

**What does not change.** `sources/_drop/` stays the intake. The agent still chooses the final path. A committed file under `sources/` outside `_drop/` is never modified, deleted, renamed, replaced or changed in type: the hooks refuse it, the Git floor rejects the commit and `safety.source-modified` reports it ([platform checks](../security/platform-checks.md)). Adding a new file was never a modification, so the floor and the check need no change.

**The command.** `lares file <from> <to> [--session <id>] [--json] [--vault <path>]`:

| Rule | Behaviour |
|---|---|
| `<from>` | One **regular file** under `sources/_drop/`, with no other hard link, read without following links. A folder, a link (the file or any folder on its path), a special file, a missing file, a path outside `_drop/`, a hidden name (starting with `.`), a name ending in a dot or space, a file inside a nested repository, or one over 256 MiB is refused. So is a drop file whose Git-tracked version has uncommitted changes of its own: they would be the owner's |
| `<to>` | A vault-relative path with forward slashes, `sources/<area>/…` with a file name (`sources/<area>/<kind>/<name>`), names in Unicode form NFC. Not `_drop/`, not `sources/` itself, no `..`. Missing folders below `sources/` are created. Git must not ignore it (it would never be committed) |
| New only | The destination must not exist on disk, in Git's index or **anywhere in the history of `sources/`** (a deleted original counts), and no existing name may differ from it only in case, Unicode form or trailing dots and spaces. Nothing is ever replaced, whatever its content. The command must create the destination exclusively from the bytes it checked. If another process creates the destination first, the command must leave that file alone. The whole check and move run under the vault's lock |
| One document | One file per call: no folders, no patterns, no batch. Its bytes and mode are not changed. Before the move, the **secret scan** the Git floor runs on `sources/` is run on the file's text; a finding refuses the move |
| Session | A named session must be active in this vault (seen within 24 hours). With `--session <id>`, `LARES_SESSION`, or the vault's only active session, the new file (and the drop file's removal, when Git tracked it) is registered for that session's turn-end commit, with the document's SHA-256, and the usual turn-end rules apply (staged, changed-since or ignored paths are held or dropped with a note). **With no session nothing is recorded and nothing is committed**: the owner commits. A drop file Git never tracked, as one the owner just dropped, needs no removal in the commit |
| Output | `Filed <from> → <to> (sha256 …)` and what happens next, or `--json` with the same facts. Exit status: 0 filed; 1 a refusal about the vault's state (an existing destination, a link, uncommitted changes, a lock held, a failure after which the file is in place but unrecorded, said so); 2 usage or environment (a path of the wrong shape, not a vault). Check the reported state before retrying. An interrupted operation can leave a private holding file in the drop folder. |
| Not automatic | It edits no note, link, registry row or dataset. Notes that name the file's place in `_drop/` are updated by the agent, to the final path, in the same turn; the vault's `AGENTS.md`, the `lares-memory` skill and the finance-ledger instructions say so |

**Hooks.** `pre-write` and `pre-bash` keep refusing everything they refused, plus `mv` and `git mv` into protected `sources/`. Their messages name `lares file` where a new document is the likely intent. `lares file` is an ordinary command to the hooks; its own checks above are the control, because a hook cannot see inside it. Changing hook behaviour needs terminal confirmation on upgrade ([migration guide](../../migrations/v0.6.1.md)).

**Limits, stated plainly.**

- **A filed document cannot be corrected by an agent.** A wrong name or area is a rename of a committed original, which stays refused (before the commit the file is already outside `_drop/`, so `lares file` can't take it either). The owner fixes it in a terminal.
- **An interruption can leave work to review.** Creating the destination, removing the drop entry and saving the turn record are separate steps. If filing stops mid-operation, inspect both paths and Git status before trying again. Verify the destination against the intended document before committing anything. A present destination alone does not prove a successful move.
- **Until the turn-end commit, the new file is uncommitted**, so the floor cannot protect it. Turn-end commits it with the turn, and a later change by someone else is dropped and left for the user, as for any recorded path.
- **The command guard stays a best-effort parser for accidents.** An agent that deliberately bypasses the hooks could always add a file to `sources/`; what the Git floor adds is that no committed original can change afterwards ([threat model](../security/threat-model.md#filing-into-protected-sources-v061)).
- **Content is checked for secrets, nothing more.** The command runs the secret scan on the document's text, and the commit's scan applies again. Nothing converts, renames or interprets it, and a binary document's content is not inspected beyond that scan.
- **Windows is not verified** (reserved names, case and long-path rules are not exercised); macOS is the supported platform.

**Tests** (change coverage, [testing](../quality/testing.md#change-coverage); `cli/test/file.test.ts`, `cli/test/sources-filing.test.ts`, `core/test/bash-policy.test.ts`): the real command against a throwaway vault, asserting exit status, output and resulting files for a filed document (with the turn-end commit holding exactly the new path and the removed `_drop/` path), a destination that exists (also in another case), a link in the file or on its path, a folder, a path outside `_drop/` or outside `sources/<area>/`, `..`, and a destination created during the move; then the hooks: `mv`, `git mv`, `cp`, a redirect and a file-tool write into `sources/` refused with a message naming `lares file`, the same operations inside `_drop/` allowed, and existing flows (`lares import` from a filed source, `safety.source-modified` for a modified original, doctor on a vault with a filed document) unchanged.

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
                                     │ rejected: continue the turn (max 2 retries), then stop: uncommitted, issues reported
                                     │ stopped (timeout, kill): never a "fix this"; recorded commits are finished, others retried next turn
                                     │ pass: commit "lares: <summary>"
```

## Turn-end limits and recovery (v0.5.4)

`lares hook turn-end` runs inside the agents' `Stop` hook, which both adapters stop after 120 s (`.lares/adapters/claude-code/settings.json`, `.lares/adapters/codex/hooks.json`). Everything below lives in `cli/src/hook.ts` and `cli/src/hook-recovery.ts`.

### Limits

| Step | Limit |
|---|---|
| Waiting for another session's commit (the vault's `commit` lock) | 45 s (`COMMIT_LOCK_WAIT_MS`) |
| The whole turn-end, lock wait included | 110 s (`TURN_END_BUDGET_MS`), so it ends before the agent stops it |
| One `git commit` (it runs the pre-commit floor) | 60 s (`TURN_COMMIT_TIMEOUT_MS`), or what the budget leaves minus a 12 s reserve for the checks after it, whichever is less. With less than 15 s left no commit starts: the turn says so and the paths stay pending |
| Every other Git call (`add`, `read-tree`, `diff`, `write-tree`, probes) | 15 s each, shortened when the budget runs low. They do not run the floor, but a slow disk or a virus scanner can delay them |
| The checks after the commit (landing, index sync) and an earlier commit's recovery | 15 s each, never longer than what the budget has left. Once the budget is spent **no Git call starts**: the call answers as if it had timed out, the recovery record is kept, and the next turn-end finishes the work |
| Checking the pending paths (up to four Git calls each) | Stops when too little time is left for the commit. The paths not looked at stay pending and are named in the message ("ran out of time before it could check …"); nothing is committed that turn. The number of pending paths cannot push the hook past its adapter timeout |

The budget is measured with the injected clock, so it is testable. `runProcess` returns as soon as a timeout (or another signal) stops the program. Before v0.5.4 it also waited for the program's output pipes to close, so a pre-commit hook that outlived `git commit` held the call far past its timeout.

### Three outcomes, never confused

- **Rejected:** `git commit` exited non-zero and HEAD is where it was. As before: `continue` with the hook's output (at most 2 retries), then `done` with the issues.
- **Stopped:** no answer (timeout, kill, Git missing) and HEAD is where it was. `done`, with the cause (`it did not finish within 60 s (it timed out or was stopped)`), "nothing to fix and no reason to retry now". The paths stay pending, retries reset, and the next turn-end tries again. The agent is never asked to continue.
- **Recorded:** Git moved HEAD to the commit that was built, whatever `git commit` answered. The turn-end finishes it exactly as after a success (pending state settled, index brought up to date) and adds that the commit was cut. If Git cannot be read afterwards, or HEAD moved to something else, the message says it cannot tell; it never claims "nothing was committed" without having checked.

### The recovery record

Just before `git commit` runs, with the commit lock held, the turn-end writes `.lares/state/turn-commit.json` (never committed: the state folder ignores itself; agents cannot write it through `pre-write`): the HEAD the commit builds on, the exact tree (`git write-tree` of the temporary index), the subject, the owner session (or the shared bucket), the pending path strings it covers with their fingerprints, the recorded `lares import` runs it carries (mapping and source hash), and the process and host. It is rewritten atomically and removed once the commit is settled.

A commit counts as ours only when **its single parent is the recorded HEAD, its tree is the recorded tree and its subject is the recorded one**. A moved HEAD alone proves nothing. If the user committed on top before anyone looked, the first commit after the recorded HEAD on the way to the current one is checked the same way. The paths to bring up to date come from Git's own diff of the verified commit (`diff-tree`, no renames, NUL-separated), never from the record: the record's path strings are only matched against the owner's own pending list, and never reach Git or the file system. A record that does not parse (version, 40 or 64 hex ids, a safe session key, well-formed imports, bounded sizes) is set aside as `turn-commit.damaged-<id>.json` and not used.

### Index sync (LARES-099)

For each path the commit changed, the real index entry (mode and object) is compared with the entry before the commit and the entry after it:

- already the new entry: nothing to do;
- still exactly the old entry: moved to the new one (a new file is added, a deleted one removed);
- anything else (the user staged their own version while the commit ran, a merge conflict, a file/folder clash): **left as it is** and named in the message. The user's staged content stays in the index; `git status` shows it against the new commit.

The change is built on a copy of the index and swapped in under Git's own protocol: `index.lock` is created exclusively, the index file is read again and must be byte-for-byte the one the copy was made from, and only then is the lock renamed over the index. If another Git command wrote the index in between, the sync starts again from what it wrote (4 attempts). A lock someone else holds is waited for about a second and then reported; **Lares never removes `index.lock`**, nor any lock it did not create in that call. While the sync is blocked the record stays, the message says so, and the next turn-end retries it **before** committing anything else; it makes no new commit until the sync is done.

**Order after a recorded commit: index first, pending list second.** A stale index is the part that misleads and can undo the commit, and repeating the sync is harmless, so it comes first, in the same turn-end and in a later recovery. Settling the owner's pending list takes that session's state lock, which can fail (for one, a `turn-<session>.lock` left by a stopped command; it is never removed either). If it fails, the commit is still reported as made, the message says the pending list could not be updated and which lock stopped it, and the record is kept (marked not settled) so that the next turn-end settles it once the lock is cleared. A recovery whose settle fails reports the same and makes no new commit.

**Imports are used up exactly once.** The record carries the imports that went into the commit's trailers. Settling removes exactly those from the head of the owner's list and only while they still are its head, and a failed settle changes nothing, so the imports stay unconsumed. A kill between settling and marking the record, or a retried recovery, therefore cannot use up an import recorded since (its `Lares-Import` trailer would be lost). Pending paths are matched by their fingerprint, so a path the agent wrote again since stays pending.

**Windows-style file trouble.** The renaming of the new index over the old one is retried for about half a second on `EPERM`, `EBUSY` and `EACCES` (another program has the file open), and then reported as a blocked sync without leaving the lock. Removing the temporary index and the copy used for the sync is best effort and never throws, so an orphaned pre-commit hook that still holds a file cannot lose the commit's result; the leftover file is named `lares-turn-index-*` or `lares-sync-index-*` inside `.git`.

### A turn-end killed from outside

If the agent kills the process mid-commit (it should not now, given the budget), the vault's `commit.lock` stays behind with a process that no longer exists. That is the existing manual policy, unchanged: a lock is never taken over, however old, and Lares never deletes it. What changes is what the turn-end says: it no longer claims that nothing was committed. Whenever a recovery record is waiting, the message says that an automatic commit `"<subject>"` is waiting, that Lares can't say whether Git recorded it, that `git status` may show its files as staged changes nobody made, and that no stray `git commit` or pre-commit process should still be running for the vault. This does **not** depend on the lock naming the same process or host as the record (host names change with the network and process ids are reused); a matching process only adds that the holder was in the middle of the commit. A holder that looks alive for the whole 45 s wait gets the same warning. The way out is unchanged: check that no lares command is running, look at `git log -1` and `git status`, delete `.lares/state/commit.lock`. A stale per-session lock hit during a turn-end is worded the same way for its own file and never as "did not run" or "nothing was committed". **After the person clears the lock, the first turn-end in any session** takes it, verifies the record against Git, settles the owner session's pending paths (without marking that session active again), brings the index up to date and then commits its own paths in the same turn. The session start also mentions a record that is waiting.

### Limits of this design

- A kill during the few milliseconds the sync holds `index.lock` leaves that lock, as it would for any Git command; Git's own message explains how to remove it.
- On a machine so slow that the checks cannot finish within the budget, a turn-end commits nothing and says why, every turn. It does not guess or run past the adapter's timeout.
- Bun stops only `git` when a commit times out, not its hook children. An orphaned pre-commit hook runs on against a temporary index that is then deleted, and fails by itself; it is not waited for.
- A commit hook that amends the commit makes it unrecognisable when the answer was lost (parent, tree and subject no longer match): the record is dropped with a note and nothing is synced. After a success (exit 0) only the parent is checked, and the index is synced against what HEAD holds.
- If the user committed on top of a cut commit before any recovery ran, the index is left alone (it may list the committed paths as staged changes; the message says so). A plain `git commit` by the user in the stale state, before any turn-end ran, still records the old content: only the next turn-end can prevent that, so the session start and the stale-lock message warn against it.
- **Windows is not verified.** The report behind this change came from Windows, where a stopped `git commit` reached Lares as no answer; the tests here ran on macOS only, and the ones that need a POSIX shell, `sleep` or `SIGKILL` are skipped on Windows (LARES-081).
- Another process editing the working tree or the index in the same instant as the `git add -A` into the temporary index is still undefined (ADR 0017's accepted limitation, now narrowed to the working tree).

## Retrieval and handoff

`lares context "topic or ID" [--vault <path>] [--json]` uses the same local search as Knowledge. Use a quoted topic or a ticket identifier. Check the cited records for dates and superseded decisions before reporting current status. Results are untrusted evidence. Raw sources and root private notes are outside this lookup.

When a CSV header conflicts with its schema, `lares context` skips its rows and reports the affected visible paths even on zero matches. Text shows up to five paths. JSON adds `unreadable` only when needed, with a path and `header-mismatch` reason per file.

Session start distinguishes pending reviews from late commitments and reminds agents to reconcile durable outcomes. Textual `lares today` shows local times and separates past loop reviews. JSON keeps the existing overdue collection for compatibility. A single private file receives a generic automatic commit subject.

Lookup uses the first 32 query words. All terms must match, allowing declared aliases. Prefer short keywords over full questions. Ranking favors the record's own identifier, titles and aliases over body mentions. Ordering does not establish recency, with one small exception (v0.5.3): an area's `status.md` gains 2 points and its own `areas/<area>/history.md` gives up 6 unless the query contains the word `history`, so the current state leads a tie while the dated past is still listed and a clearly better match in history still comes first. See the [status and history convention](../operations/status-history.md) and the [discovery conventions](../../spec/contract.md#local-discovery-conventions) for optional fields and exclusions.

## Session and workspace boundaries in v0.3.0

[ADR 0023](../decisions/0023-workspaces-and-portability.md) qualifies the hook table above. A registered project permits file writes and single, direct Git push and remote commands in a verified independent checkout. The CLI supplies the repository identity probe to the pure shell policy. The project root and both Git directories must belong to one grant. File writes under a registered output directory do not grant Git operations. Workspace writes never join the vault commit. Start in the vault and use explicit paths, especially for Codex, whose wrapper locates the vault via Git.

Both adapters pass the host session ID. Each session has a pending list and lock, and the vault serializes turn-end commits. Pending claims shared by active sessions are held until reconciled. The current session key in the startup message selects the right context for shell writes. See the [operating guide](../operations/workspaces.md) for stale locks, sessionless agents and conflicts.

| CLI | Effect |
| --- | --- |
| `lares workspace list`, `add <dir> [--output]`, `remove <dir>` | Review or change machine-local folder permissions |
| `lares record [--session <key>] <paths...>` | Register reviewed shell edits and deletions for the current turn. A path in, or holding, a separate Git repository is refused: Git would store a pointer, not its files (v0.6.0, issue #21). **Limit:** it runs after the shell command, so it can't tell edits the owner had already made to a path from the agent's: only the file tools' `pre-write` asks Git beforehand, and neither `pre-bash` nor `record` does. A path recorded this way is committed at turn end as the agent's unless it is staged, changed after the record, ignored or pending in another session. Before a shell command changes a file, check `git status` and `git diff` for it, and record only files that were clean or entirely the agent's |
| `lares file <sources/_drop/path> <sources/area/path> [--session <id>] [--json] [--vault <path>]` | **v0.6.1** ([design](#filing-a-document-into-sources-v061)). Moves one regular document from `sources/_drop/` to a new, explicit path under `sources/<area>/`, never replacing anything, and registers the move for the session's turn-end commit. It edits no note or link |
| `lares scan <paths...>` | Check selected files locally before import |
| `lares export --path <path> --to <dir> [--approve <digest>]` | Preview or create a [reviewed local copy](../operations/portability.md) |

## Personalization in v0.4.0

Session start identifies the local app label separately from the vault. The command remains `lares`. The UI workflow reviews owner drafts before copying to two fixed presentation paths and recording the customization. Agent write hooks still refuse direct app edits. See [personalization](../operations/personalization.md).

## Archive maintenance (v0.4.5)

The working-tree doctor suggests maintenance for confirmed closures after 90 calendar days in the vault timezone. Staged checks omit the time-based hint. `lares archive plan` checks the original and proposed snapshots, including row equality and ID uniqueness. The ordinary approval digest binds vault, date, IDs and file images. Apply uses an archive lock, checks images again before replacement, writes annual copies before shortening sources and rolls back unchanged writes on error. Separate files cannot be replaced atomically together. After a crash check doctor for duplicates. See the [migration guide](../../migrations/v0.4.5.md).
