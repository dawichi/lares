# Lares

Lares is a framework for a personal knowledge and records vault: one plain-text folder that AI agents write and maintain, that a person reads, and that a local, read-only dashboard visualizes. It is distributed as source code plus a setup guide. Each user's own agent installs it, adapts it and keeps it evolving inside the user's vault.

> **Status: milestone M1 (contract core) implemented.** Core parsing and validation, `lares doctor`, the fictional demo vault and contract fixtures exist. Hooks, setup, backups, modules, the dashboard and the landing page are designed but not implemented yet. See [`docs/README.md`](docs/README.md) for the design and [`docs/work/TODO.md`](docs/work/TODO.md) for the implementation plan.

## What it is (by design)

- **A vault:** Markdown, CSV and YAML in one folder in the user's home directory, versioned with Git locally and never pushed anywhere.
- **A contract:** typed notes, registries and datasets with schemas that live in the vault and are validated by one TypeScript core.
- **A CLI (`lares`)** with `doctor`, `today`, `build` and hook commands, run with Bun from source.
- **A dashboard:** a Tauri desktop app (React) that only reads the vault. An opt-in, hardened localhost mode exists for machines where the desktop build is blocked.
- **Modules:** domains (`media-log`, `finance-ledger`, ...) that add schemas, skills, views and importers.
- **Agent skills and hooks** for Claude Code and Codex, with Git hooks as the protection floor for any agent.
- **Encrypted backups** with Restic to any number of targets.

## Repository layout (planned)

| Path | Purpose |
|---|---|
| `docs/` | Design, architecture, ADRs, work queue (exists now) |
| `spec/` | User-facing specification of the vault and contract |
| `setup/` | The `/setup` install guide for a user's agent |
| `template/` | Files copied into a new vault, including `.lares/app/` (core, CLI, desktop) |
| `modules/` | Module catalog |
| `migrations/` | Agent-readable upgrade guides, one per release |
| `demo-vault/` | Fictional persona used for development, tests, screenshots and examples |
| `landing/` | Static Astro landing page |

## Commands

Requires [Bun](https://bun.sh) at the version pinned in `package.json`.

```sh
bun install --frozen-lockfile
bun run check       # format, lint, links
bun run typecheck
bun run test
bun run lares --help
bun run lares doctor --only contract --vault demo-vault
```

## License

[MIT](LICENSE).
