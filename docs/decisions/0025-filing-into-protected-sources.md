# ADR 0025 — Filing a new document into protected sources

**Proposed** for the v0.6.1 candidate on 2026-12-28; the maintainer approved the filing command and the hook changes for that candidate. It becomes Accepted when the change is merged and verified. Extends [ADR 0009](0009-agent-agnostic-hooks-and-git-floor.md) (hooks and the Git floor) and [ADR 0017](0017-turn-end-auto-commit.md) (turn-end commits). Replaces no decision: committed sources stay immutable.

## Context

Raw material is immutable once committed (`safety.source-modified`), and new material waits in `sources/_drop/`. The area instructions say to file it afterwards, in `sources/<area>/<kind>/`. An agent could not do that step. File tools and `cp` were refused with the message that committed files are immutable, although the file was new. A document the owner moved by hand could not be recorded by the agent. The owner ended up moving and committing the file (issue #2).

The command guard also had a gap in the other direction. It checked what `mv` takes from, not where it puts it, so a move could land on an existing original. Only the commit floor caught that.

## Decision

- **One sanctioned route.** `lares file <sources/_drop/path> <sources/<area>/path> [--session <id>] [--json] [--vault <path>]` moves one regular document from `_drop/` to a **new**, explicit path under `sources/<area>/`. It never replaces, merges into or changes an existing entry, and refuses a destination that exists on disk, in the index or anywhere in the history of `sources/`, compared without case or Unicode form. The check and the move are one step under the vault's lock. Folders, links and special files are refused, and the command runs the secret scan on the document's text.
- **Intake and naming stay as they are.** New material still goes to `_drop/`; the agent chooses the final path.
- **The move belongs to the turn.** With a session (`--session`, `LARES_SESSION` or the only active one), the new path, and the drop file's removal when Git tracked it, are registered as `lares record` registers shell edits, so the session's turn-end commit holds them under the existing turn-end rules. With no session nothing is recorded or committed, and the owner commits.
- **No automatic changes.** The command edits no note, link or row. The agent updates the notes that named the file in `_drop/`, in the same turn; the shipped instructions say so.
- **`mv` and `git mv` into protected `sources/` are refused**, with a message naming `lares file`. The refusal of `cp`, redirects, in-place edits, deletion and file-tool writes there stays, with messages that name `lares file` for a document waiting in `_drop/`.
- **The Git floor and `safety.source-modified` do not change.** They already treated an addition as no change. An upgrade that changes hook code needs terminal confirmation, as before.

## Consequences

- Filing is finished by the agent in one turn, with one commit, and nothing existing can be replaced by it.
- An agent can't correct a wrong name or area afterwards: a committed original can't be renamed. The owner fixes it in a terminal. This is a deliberate cost of "never rename a committed original".
- Until the turn-end commit the new file is uncommitted and unprotected, as for any agent write.
- The command guard stays a best-effort parser for accidents, not a sandbox ([threat model](../security/threat-model.md#filing-into-protected-sources-v061)). `lares file` adds a controlled route rather than a new kind of trust in the agent.
- Windows is not verified for this change.

## Alternatives considered

- **Allow `cp` and `mv` into new paths in the hooks.** The hook sees only a command line, so it cannot tell a new destination from an existing one in all forms (globs, `cd`, wrappers) without more guessing. A command with its own checks is smaller and testable.
- **Let file tools write new files into `sources/`.** The pre-write hook can see the path, but a tool write replaces a file in place, and a document is a binary file the agent should not recreate from text.
- **Drop `_drop/` and let agents write straight into an area.** Rejected: the drop folder is the only place the owner and tools add raw files without any rule applying, and keeping it leaves the intake unchanged.
- **Rewrite links automatically.** Rejected: it would edit notes the command cannot classify, outside the turn's review. The agent does it, and the diff shows it.
