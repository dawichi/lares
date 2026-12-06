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
- If the pre-commit floor fails, `turn-end` returns a "continue" decision with the issues so the agent fixes them in the same turn. This loop is **capped at 2 retries per turn**. After the cap, `turn-end` commits nothing, leaves the agent's changes staged but uncommitted, and reports the exact issues to the user.
- Agents without a turn-end hook commit as instructed by `AGENTS.md` (same path rule), and `lares doctor` warns about stale uncommitted changes.

## Consequences
- Coherent commits per turn in the Changes view, with no accidental capture of the user's own edits.
- A turn can end with staged, uncommitted work that the user must resolve, so `lares today` and the dashboard surface it.
- Depends on `Stop` hook semantics, which must be re-verified per agent version.

## Alternatives considered
Commit after every write (noisy, partial states); a file watcher daemon (an extra background process, agent-agnostic but invisible to the agent).
