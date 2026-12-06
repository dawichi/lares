# ADR 0009: Agent-agnostic hook commands, thin adapters, Git hooks as the security floor

- **Status:** Accepted
- **Date:** 2026-12-07
- **Supersedes:** None
- **Superseded by:** None

## Context
Lares is tool-agnostic, but agents differ in their hook capabilities. Duplicated per-agent logic diverges. Some protections must hold for every agent.

## Decision
- All hook logic lives in agent-agnostic commands: `lares hook pre-write | pre-bash | post-write | turn-end | session-start`.
- v1 ships thin adapters for **Claude Code** and **Codex** that map native events to those commands. Adapters contain no logic.
- **Git hooks are the security floor:** `pre-commit` runs `lares doctor --staged` and the secret scan, and `pre-push` always fails. Everything that must hold is enforced there, so agents without an adapter are still protected.
- The documentation keeps a per-agent capability table (native vs. Git floor), verified against each agent's official docs.

## Consequences
- Native hooks add earlier feedback (before a write) and auto-commit. The Git floor guarantees the minimum.
- Codex requires the user to trust project hooks, and `/setup` must guide this.
- Hooks are accident protection, not a sandbox (see the threat model).

## Alternatives considered
- **Git hooks only:** no pre-write scanning and no turn-level auto-commit.
- **Claude Code only:** doesn't demonstrate tool-agnosticism.
