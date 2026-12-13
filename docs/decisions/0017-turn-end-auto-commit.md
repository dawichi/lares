# ADR 0017: Auto-commit once per agent turn

- **Status:** Accepted
- **Date:** 2026-12-07
- **Supersedes:** None
- **Superseded by:** None

## Context
Every agent change must be versioned and backed up without asking the user to confirm each commit. Committing after every file write produces noisy history and can commit half-finished multi-file changes that fail validation.

## Decision
- `lares hook post-write` records each path the agent wrote during the turn.
- `lares hook turn-end` (Claude Code and Codex `Stop` hooks) MUST stage **only the recorded paths**. It MUST NOT use `git add -A` or `git add .`, and MUST NOT stage or commit changes the user made outside the agent. It then commits once per turn with a generated message (`lares: <summary>`, with the agent name in a trailer).
- If the pre-commit floor fails, `turn-end` returns a "continue" decision with the issues so the agent fixes them in the same turn. This loop is **capped at 2 retries per turn**. After the cap, `turn-end` commits nothing and reports the exact issues to the user; the agent's changes stay in the working tree, uncommitted.
- Amended by LARES-074 (2026-12-13), after three rounds of review found edge cases in tracking what the agent had staged:
  - Any staged change in the vault is the user's. A recorded file with staged changes is held, with a note, and stays recorded.
  - `turn-end` never stages in the real index. It builds the commit in a temporary index (HEAD plus the recorded paths), so a blocked commit leaves the user's index exactly as it was. After a successful commit, the real index is brought to the new commit for those paths, as `git commit --only` does.
  - `post-write` records what the agent left at each path (a content fingerprint, or "deleted"). `turn-end` commits a path only while it is still exactly that; a file changed since the agent's last write is dropped and left for the user, with a note.
  - When a Git read fails, `turn-end` says it couldn't tell, never that the user staged the file.
  - **Accepted limitation:** if the user edits or stages the same file while an agent's turn is ending, the result is undefined, but it stays in Git history (no index-locking protocol).
- Agents without a turn-end hook commit as instructed by `AGENTS.md` (same path rule), and `lares doctor` warns about stale uncommitted changes.

## Consequences
- Coherent commits per turn in the Changes view, with no accidental capture of the user's own edits.
- A turn can end with uncommitted work (blocked, held or changed by the user) that the user must resolve, so `lares today` and the dashboard surface it.
- Depends on `Stop` hook semantics, which must be re-verified per agent version.

## Alternatives considered
Commit after every write (noisy, partial states); a file watcher daemon (an extra background process, agent-agnostic but invisible to the agent).
