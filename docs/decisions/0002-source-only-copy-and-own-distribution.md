# ADR 0002: Source-only, copy-and-own distribution

- **Status:** Accepted
- **Date:** 2026-12-07
- **Supersedes:** None
- **Superseded by:** None

## Context
Each user's vault and dashboard are expected to diverge: users and their agents add types, views and features. Signed binaries and packages create a vendor-controlled surface, signing costs, antivirus friction, and an update channel that overwrites customizations.

## Decision
Lares MUST NOT publish binaries or packages. Upstream ships source. `/setup` copies the template (including the app source) into the user's vault and builds it locally. The copy belongs to the user and may be changed freely. Upstream improvements reach users through `/upgrade` ([0010](0010-upgrade-lockfile-and-three-way-merge.md)).

## Consequences
- Users need the build toolchains (Bun; Rust and the platform webview libraries for the desktop app). `/setup` detects them and proposes installing them.
- Self-built apps avoid code-signing requirements and most antivirus false positives.
- Every dependency is duplicated into every vault, so the dependency budget is strict ([dependencies](../architecture/dependencies.md)).
- Upgrades are agent-mediated merges, not package bumps.

## Alternatives considered
- **Signed installers plus a plugin API:** easier first install, but customization is limited to the plugin API and it carries signing and distribution costs.
- **npm package for the core:** a version-bump model conflicts with per-vault modification.
