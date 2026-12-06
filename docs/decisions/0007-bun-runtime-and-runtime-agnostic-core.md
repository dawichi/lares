# ADR 0007: Bun runtime from source, runtime-agnostic core

- **Status:** Accepted
- **Date:** 2026-12-07
- **Supersedes:** None
- **Superseded by:** None

## Context
No packages are published ([0002](0002-source-only-copy-and-own-distribution.md)). The CLI and hooks run on the user's machine from the vault copy. The same parsing and validation must run in the CLI and in the dashboard webview, which has no filesystem access.

## Decision
- **Bun** is required at runtime, at an exact version pinned in `manifest.yaml` and installed by `/setup`. `bun.lock` is committed. The CLI runs from source through a `lares` shim. Nothing is compiled.
- The **core** is pure TypeScript: parse, validate, snapshot and query functions over text and data, with no Bun, Node, `fs`, DOM or Tauri APIs. I/O lives at the edges (CLI with Bun; desktop through Rust commands; web mode through `lares serve`).
- Dependencies are minimal, and each one is justified in the dependency budget or an ADR.
- `node_modules` and build output are git-ignored and excluded from backups.
- Hooks **fail loudly** when Bun is missing or the wrong version. They never skip silently.

## Consequences
- Edits to CLI code take effect immediately, so agents can modify and rerun.
- Purity is enforced by lint rules and a test.

## Alternatives considered
- **Compiled standalone binary:** about 60 MB per vault, a rebuild after every edit, and an artifact to keep out of Git and backups.
- **Node compatibility:** two runtimes to test for little benefit.
