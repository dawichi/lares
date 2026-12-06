# ADR 0010: Upgrades via a hash lockfile and three-way merge from an out-of-vault cache

- **Status:** Accepted
- **Date:** 2026-12-07
- **Supersedes:** None
- **Superseded by:** None

## Context
Users customize their framework copy. Upgrades must keep customizations, detect silent edits, never add a remote to the vault, and never install unreviewed code.

## Decision
- `.lares/upstream.lock` records the upstream tag, commit and a sha256 per framework file of the **upstream** content, LF-normalized (`.gitattributes` enforces LF). Only `/setup`, `/upgrade` and `/reset-app` write it.
- `/upgrade` fetches the old and new tags into a **cache outside the vault's Git repository** (shallow clone or tarball), does a **three-way merge** (base = old tag), uses `CUSTOM.md`/`CHANGES.md` for intent, and **stops and explains on conflicts**. The cache is deleted afterwards.
- `/setup` and `/upgrade` install **tagged releases only**. Before applying, they show a change summary covering code diff stats, dependency changes (`bun.lock`, `Cargo.lock`) and **hook changes, always called out explicitly**, and the user confirms.
- `/reset-app` uses the same lockfile: a full reset restores all locked files, a selective reset restores chosen files and leaves `CUSTOM.md` features alone unless selected.

## Consequences
- Offline detection of local divergence. Line-ending noise never counts as a change.
- Release authenticity (signing) is still open ([Q-001](../questions.md)) and must be decided before the first public release.

## Alternatives considered
- **Diff against the pinned tag only:** needs a fetch to detect divergence and is noisier.
- **`CHANGES.md` only:** silent edits would go undetected.
