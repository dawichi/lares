# ADR 0005: Tauri desktop dashboard with an opt-in hardened web mode

- **Status:** Accepted
- **Date:** 2026-12-07
- **Supersedes:** None
- **Superseded by:** None

## Context
The dashboard must be read-only, offline, cross-platform (macOS, Linux, Windows) and buildable locally from source. Some machines block locally built desktop apps (antivirus, corporate policy).

## Decision
- The default dashboard is a **Tauri v2** desktop app. File access goes only through custom Rust commands that enforce read-only access and a canonicalized folder allow-list. There is no network: a strict CSP and no HTTP plugin.
- An **opt-in web mode** (`lares serve`) exists as a fallback. It is hardened by default: bound to 127.0.0.1, a per-run random token, Host and Origin checks, read-only with the same allow-list semantics, fully bundled assets, foreground only.
- Onboarding explains why the desktop app is the safer default.

## Consequences
- Two implementations of the read API (Rust and TS) need a shared conformance suite.
- Users need a Rust toolchain and the platform webview dependencies to build the desktop app.

## Alternatives considered
- **Electron:** larger, Node in the main process enlarges the attack surface, and weaker default permission model.
- **Web mode only:** any local process and browser extension can reach it.
- **Obsidian plugin:** ties the dashboard to one app and offers no Rust-level enforcement. Obsidian remains usable for reading prose.
