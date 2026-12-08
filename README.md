# Lares

Lares is a framework for a personal knowledge and records vault: one plain-text folder that AI agents write and maintain, that a person reads, and that a local, read-only dashboard visualizes. It is distributed as source code plus a setup guide. Each user's own agent installs it, adapts it and keeps it evolving inside the user's vault.

> **Status:** M1–M6 are implemented. Lares has a local vault CLI, agent and Git hooks, signed source releases, encrypted backups, a read-only dashboard, the finance ledger, and local upgrade, reset and contribution flows. The landing page and public release are pending. See [the documentation](docs/README.md) and [work queue](docs/work/TODO.md).

## What it is (by design)

- **A vault:** Markdown, CSV and YAML in one folder in the user's home directory, versioned with Git locally and never pushed anywhere.
- **A contract:** typed notes, registries and datasets with schemas that live in the vault and are validated by one TypeScript core.
- **A CLI (`lares`)** with `doctor`, `today`, `build` and hook commands, run with Bun from source.
- **A dashboard:** a Tauri desktop app (React) that only reads the vault. An opt-in, hardened localhost mode exists for machines where the desktop build is blocked.
- **Modules:** domains (`media-log`, `finance-ledger`, ...) that add schemas, skills, views and importers.
- **Agent skills and hooks** for Claude Code and Codex, with Git hooks as the protection floor for any agent.
- **Encrypted backups** with Restic to any number of targets.

## Repository layout

| Path | Purpose |
|---|---|
| `docs/` | Design, architecture, ADRs, work queue |
| `spec/` | User-facing specification of the vault and contract |
| `setup/` | The `/setup` install guide for a user's agent |
| `template/` | Files copied into a new vault: `.lares/` (framework, including `app/` with core and CLI) and `vault/` (starting files) |
| `modules/` | Module catalog |
| `migrations/` | Agent-readable upgrade guides, one per release |
| `demo-vault/` | Fictional persona used for development, tests, screenshots and examples |
| `landing/` | Static Astro landing page (planned) |

## Requirements

- Claude Code or Codex is recommended for the Lares skills and agent hooks. Other agents get only the Git-hook floor.
- Use [Bun](https://bun.sh) at the version pinned in [package.json](package.json), and Git 2.32 or newer with a configured user name and email.
- Enable full-disk encryption and choose a vault folder outside cloud-synced locations.
- Configure at least one encrypted backup target with Restic. Write the Restic password on paper and keep it somewhere safe so that you can restore the vault.
- Build the default Tauri desktop dashboard from source with the pinned Rust toolchain and the platform’s webview prerequisites. If the desktop build is blocked, `lares serve` is an opt-in fallback. It serves the read-only dashboard over loopback with a per-run token. Other local processes can reach the listener, and the browser and its extensions can see the vault data you open. The desktop app avoids that browser exposure. [Development environment](docs/development.md) · [Web-mode security](docs/architecture/dashboard.md#web-mode-lares-serve-opt-in)

| Desktop OS | Supported build targets | Verified desktop targets |
|---|---|---|
| macOS | 13 and later | macOS with WKWebView |
| Windows | Windows 10 22H2 and Windows 11 with WebView2 | Pending |
| Linux | Ubuntu 22.04 and later, Debian 12 and later, Fedora 40 and later with WebKitGTK 4.1 | Desktop verification pending |

Linux CI separately runs CLI, contract and Rust path checks, and setup, backup and evolution end-to-end tests. [Setup guide](setup/SETUP.md) · [Platform verification](docs/work/TODO.md#current-state)

## Development commands

```sh
bun install --frozen-lockfile
bun run check       # format, lint, links
bun run typecheck
bun run test
bun run lares --help
bun run lares doctor --only contract --vault demo-vault
bun run e2e:setup   # end-to-end /setup in a throwaway clone and temporary HOME (network)
```

## License

[MIT](LICENSE).

## Release signing

Before the first public release, the maintainer publishes the authorized SSH signing-key fingerprints here and on the landing page. Cross-check those fingerprints against the upstream owner's GitHub-published SSH signing keys. The signers file is reviewed and pinned during setup. [Setup instructions](setup/SETUP.md) · [Release migration guides](migrations/README.md)

See [contributing](CONTRIBUTING.md) and [security reporting](SECURITY.md).
