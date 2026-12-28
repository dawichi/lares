# Architecture Overview

**Status:** Implemented. Every layer below exists; [`work/TODO.md`](../work/TODO.md) holds the current version and what is next, and the document that owns a part (linked under "Important workflows") says which of its details are still proposed. Decided items cite their ADR.

## System context

```
                 ┌───────────────────────── user's machine ─────────────────────────┐
                 │                                                                   │
  person ──reads──▶ Dashboard (Tauri, read-only, no network)                          │
     │           │        │ allow-listed Rust read commands                           │
     │ talks     │        ▼                                                           │
     ▼           │   ~/<vault>/  (Git repo, no remote, OS disk encryption)           │
  agent (Claude  │     ├── content: about/ areas/ knowledge/ sources/ registries      │
  Code, Codex,   │     ├── .lares/: manifest, schemas, skills, hooks, views, app src  │
  others) ─writes─▶    └── derived/ (git-ignored, regenerated)                        │
     │           │        ▲                                                           │
     └─runs──────┼──▶ lares CLI (Bun, from source) ◀── git hooks / agent hooks       │
                 │        │                                                           │
                 │        └── restic ──encrypted──▶ backup targets (N)  ─────────────┼──▶ local disk / cloud drives
                 └───────────────────────────────────────────────────────────────────┘
  model provider ◀── whatever the agent reads (outside Lares' control; see threat model)
  upstream repo  ──tagged releases──▶ /setup, /upgrade (fetched into a cache outside the vault)
```

## Layers

| # | Layer | Responsibility | Lives in |
|---|---|---|---|
| 1 | Vault | User content and framework copy | `~/<vault>/` |
| 2 | Contract | Typed notes, registries, datasets; schemas in the vault | `.lares/schemas/`, module schemas |
| 3 | Core | Pure parse → validate → snapshot → queries | `.lares/app/core/` |
| 4 | Agent operation | Skills, hook commands, agent adapters, Git hooks, auto-commit | `.lares/skills/`, `.lares/hooks/`, CLI |
| 5 | Ingestion | Deterministic importers plus agent judgement | `modules/<m>/importers/` |
| 6 | Dashboard | Read-only views: core, declarative (Vega-Lite), module | `.lares/app/desktop/` |
| 7 | Security and backup | No remote, allow-list, secret scan, FDE and sync checks, Restic | CLI checks, `lares backup` |
| 8 | Evolution | Tagged releases, lockfile, `/upgrade`, `/reset-app`, `/propose` | `upstream.lock`, `migrations/` |

## Components and dependency direction

```
            core  (pure TS: no I/O, no runtime APIs)
           ▲    ▲
           │    │
   cli (Bun I/O edge)      desktop/web UI (React; I/O via a VaultReader port)
     ▲                        ▲                        ▲
     │                        │                        │
 git hooks, agent adapters   Tauri Rust commands     `lares serve` (Bun, web mode)
```

- `core` depends on nothing in the repo. It reads a vault only through one port, `VaultReader` (`listFiles`, `readText`; [details](core-cli-hooks.md#core-laresappcore)), which the edges implement (ADR [0007](../decisions/0007-bun-runtime-and-runtime-agnostic-core.md)). The clock and the platform are not ports: `today` is a plain field of the agenda query and the path style (`posix` or `win32`) is an argument of the path functions, so tests inject both.
- `cli` implements the ports with Bun file APIs and adds commands, hook handlers and OS checks.
- The UI imports `core` and talks to a `VaultReader` implemented either by Tauri IPC (desktop) or by the `lares serve` read API (web mode). The UI never touches the filesystem directly.
- Modules depend on `core`'s public API only. They never import the CLI or the UI internals, except for module views, which use a small UI extension API.

## Technology choices

| Concern | Choice | Status | Rationale |
|---|---|---|---|
| Storage | Plain Markdown/CSV/YAML plus local Git | Decided ([0001](../decisions/0001-plain-text-vault-no-database.md)) | Readable by any agent and by humans, diffable, no lock-in |
| Language | TypeScript (strict) | Decided ([0007](../decisions/0007-bun-runtime-and-runtime-agnostic-core.md)) | One language for core, CLI and UI; agents know it well |
| Runtime and package manager | Bun, pinned, run from source | Decided ([0007](../decisions/0007-bun-runtime-and-runtime-agnostic-core.md)) | No build step for the CLI; edits take effect immediately |
| Desktop shell | Tauri v2 | Decided ([0005](../decisions/0005-tauri-desktop-with-hardened-web-fallback.md)) | Small, built locally, capability-based permissions enforced in Rust |
| Frontend | React + Vite, Tailwind CSS, Lucide | Decided ([0006](../decisions/0006-react-vite-frontend.md)) | What agents modify most reliably; fits copy-the-source distribution |
| Charts | Vega-Lite (with the CSP-safe interpreter) | Decided ([0016](../decisions/0016-eval-free-validation.md)) | Declarative views are data files, not code |
| Note schemas | JSON Schema (draft 2020-12) | Decided ([0008](../decisions/0008-vault-contract-shapes.md)) | Standard, agent-known, editable in the vault |
| Dataset schemas | Frictionless Table Schema (supported subset) | Decided ([0008](../decisions/0008-vault-contract-shapes.md)) | Types, enums, primary and cross-dataset foreign keys |
| Schema validation in the webview | Interpreting (eval-free) validator | Decided ([0016](../decisions/0016-eval-free-validation.md)); `@cfworker/json-schema` (Q-012, [dependencies](dependencies.md)) | A strict CSP forbids `eval`, so code-generating validators are ruled out |
| Formatter and linter | Biome | In use (TS-008) | One tool, fast, standards default |
| Backups | Restic to N targets | Decided ([0004](../decisions/0004-data-never-leaves-unencrypted.md)) | Encrypted, deduplicated, many backends, verifiable |
| Landing | Astro static on Vercel | Decided ([0014](../decisions/0014-landing-static-on-vercel.md)) | Static, no tracking |
| License | MIT | Decided ([0012](../decisions/0012-mit-license.md)) | Fits copy-and-own |

## Upstream repository layout

```
lares/
├── AGENTS.md, CLAUDE.md      redirects to docs/AGENTS.md
├── README.md, LICENSE, CONTRIBUTING.md, SECURITY.md
├── package.json, bun.lock    Bun workspace root (dev tooling only)
├── spec/                     user-facing spec: vault contract, modules, views, sidebar, UI, finance ledger
├── setup/SETUP.md            the single install guide for a user's agent
├── template/                 copied into a new vault
│   ├── vault/                AGENTS.md, CLAUDE.md, about/, knowledge/, sources/_drop/, decisions.md, loops.md,
│   │                         reminders.md, events.csv, .lares/CHANGES.md, .lares/app/CUSTOM.md
│   └── .lares/               schemas/, skills/, hooks/, bin/, adapters/{claude-code,codex}/
│       └── app/              LICENSE, core/, cli/, desktop/{ui,src-tauri,vault-access}/
├── modules/<name>/           catalog (media-log, finance-ledger)
├── migrations/<version>.md   agent-readable upgrade guides
├── demo-vault/               a fully installed vault of a fictional persona
├── fixtures/, tests/, scripts/   shared conformance fixtures, upstream-only tests, repository tooling
├── landing/                  Astro site
└── docs/                     this design package
```

`/setup` writes the vault's `.lares/manifest.yaml` and `.lares/upstream.lock`; neither is in the template.

In development, `demo-vault/` has no `.lares/app/`: the CLI runs from `template/.lares/app/` against `--vault demo-vault`, so there is one copy of the app source. The demo vault's other framework files are **generated from `template/.lares/`** by `bun run sync:demo` (`scripts/sync-demo-vault.ts`). `bun run check` fails when they drift. The synced paths are listed in `demo-vault/.lares/synced-from-template.txt`, so files removed from the template are removed from the demo vault too. Every other file in `demo-vault/.lares/` is vault-local, like a real vault's own schemas (Q-005, resolved in LARES-002). The demo vault has no `upstream.lock`: this list is its record of what was synced.

## Important workflows

See [`core-cli-hooks.md`](core-cli-hooks.md) (write → validate → commit), [`distribution.md`](distribution.md) (setup and upgrade), [`dashboard.md`](dashboard.md) (read), and [`../operations/backup.md`](../operations/backup.md) (backup and restore).
