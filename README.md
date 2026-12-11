# Lares

**Your own records, kept by your AI agent, in plain files on your own machine.**

Lares turns one folder in your home directory into a vault: notes, registries and datasets in Markdown, CSV and YAML that your AI agent (Claude Code or Codex) writes and maintains as you work with it, that you can always read yourself, and that a local, read-only dashboard shows as an agenda, area pages, charts and a budget. Nothing is uploaded: the vault is a Git repository with no remote, backed up with encrypted Restic backups to targets you choose.

Lares is not an app you download. It is source code plus a setup guide. Your agent installs it into a new vault, adapts it to you, and keeps it up to date from tagged releases, reviewing every change before it applies.

> **Status: v0.1 beta.** macOS is the supported platform; Linux and Windows are experimental. Expect rough edges and format changes before v1. See [the work queue](docs/work/TODO.md).

![The Agenda board of the fictional demo vault: overdue, today, this week and later columns of loops, reminders and events](docs/images/agenda.png)

## Who it is for

One person who wants their agent to keep records for them. Every vault has **one owner**; it is never shared. When you set it up, you say what it is for:

- **personal:** your own life: money, home, health, documents, a journal;
- **freelance:** your own practice: clients, projects, invoices, admin;
- **work:** your own work notes: projects, meetings, people, the tickets you follow (read with the tracker's own CLI and your own sign-in; no credential goes into the vault);
- **mix:** personal and work in one vault. Or keep them apart in two vaults.

If you use it for work, check first that your employer allows notes about work in a personal tool and with your agent's model provider.

## Quickstart

1. **Point your agent at this repository's URL and run `/setup`.** Open Claude Code or Codex in your home folder and say:

   > Set up Lares from `<this repository's URL>`: read `setup/SETUP.md` and run `/setup` with me.

   Use the address of the page you are reading. `/setup` is the guided install in [setup/SETUP.md](setup/SETUP.md); your agent follows it step by step.
2. **Answer the interview.** What the vault is for, its name and folder (for example `~/brain`), your language and timezone, which agents you use, and how to back it up. Modules such as the household ledger are offered only when they fit.
3. **Review the release and confirm in your own terminal.** Your agent fetches a release tag over HTTPS, notes its exact commit, reads the Lares code it is about to install and run, and tells you in plain words what it does: anything that uses the network, your credentials or the scheduler, or writes outside the vault, is called out. Then it gives you one command to confirm. Nothing is installed until you do.
4. **Set up a backup before real data goes in.** You create the Restic password yourself and keep it on paper; your agent never sees it. Then `lares backup run` makes a backup and checks it with a test restore.
5. **Open the dashboard:** `lares dashboard --build` (the first build takes a few minutes).

Then just work with your agent in the vault: tell it facts ("renewed the car insurance, 2026-12-01"), ask what is due, import a bank export. It files things where they belong, and every turn is a commit you can review.

### Before you start

- **macOS 13 or later** with FileVault on. Linux (Ubuntu 22.04+, Debian 12+, Fedora 40+) and Windows 10 22H2 / 11 are experimental.
- **Claude Code or Codex.** Other agents get only the Git-hook safety floor, not the Lares skills.
- **[Bun](https://bun.sh)** at the version pinned in [package.json](package.json), and **Git** 2.32 or newer with your name and email configured.
- **[Restic](https://restic.net)** 0.20.0 or later, unless you choose to run without a backup.
- **Rust** at the version in [rust-toolchain.toml](template/.lares/app/desktop/rust-toolchain.toml), to build the desktop dashboard from source. Without it, `lares serve` shows the same read-only dashboard in your browser over loopback, with a per-run token ([web-mode security](docs/architecture/dashboard.md#web-mode-lares-serve-opt-in)).
- A vault folder **outside cloud-synced folders** (iCloud Drive, Desktop and Documents with iCloud, Dropbox, OneDrive, Google Drive). Setup refuses them.

## What you get

| | |
|---|---|
| ![Budget page: spending per category against its limit, with sparklines](docs/images/budget.png) | ![Views page: charts, tables and numbers defined as files in the vault](docs/images/views.png) |
| **Budget** from the optional household ledger: categories against limits, averages, exceptional spending. | **Views**: charts, tables, stat tiles and boards, declared as small files your agent writes. |

![An area page in dark mode: a board of interview steps grouped by status](docs/images/area-board-dark.png)

- **A vault:** plain Markdown, CSV and YAML in one folder, versioned with Git locally and never pushed anywhere.
- **A contract:** typed notes, registries and datasets with schemas that live in the vault. `lares doctor` checks them, and Git hooks block a commit that breaks them.
- **A CLI (`lares`):** `doctor`, `today`, `import`, `backup`, `upgrade` and more, run with Bun from source.
- **A dashboard:** a Tauri desktop app that only reads the vault, through an allow-list, with no network access.
- **Modules:** `finance-ledger` (one household ledger with bank imports, reconciliation and shared balances) and `media-log`.
- **Agent skills and hooks** for Claude Code and Codex, with Git hooks as the protection floor for any agent.
- **Encrypted backups** with Restic to as many targets as you like, each checked by a real test restore.

Every screenshot here comes from [demo-vault](demo-vault/), a fictional persona with an invented bank.

## Privacy and safety

- Your data stays on your machine, except through the encrypted backups you configure. The vault has no Git remote, and a hook blocks `git push`.
- **What your agent reads goes to its model provider**, under that provider's terms. Keep sensitive areas out of agent tasks if that matters to you.
- Lares assumes a trusted, encrypted machine. Its guards prevent accidents by an agent using the normal hooks and CLI; they don't stop a deliberately malicious agent. [Threat model](docs/security/threat-model.md)

## How you can trust an install

Releases are **not signed**. What you rely on, plainly:

1. **The maintainer's GitHub account**, which has two-factor authentication, and **HTTPS** to github.com.
2. **Pinning.** Setup installs one named release tag and records its exact commit in your vault (`.lares/upstream.lock`); if the tag is moved after your agent's review, setup refuses it. `/upgrade` only moves to a named, newer tag and records the new commit.
3. **Your agent's review.** Before anything is installed, your agent reads the Lares code it will run (the CLI, the hooks and their wrappers, the setup and upgrade code, the desktop opener) and explains it to you. Every `/upgrade` shows what changed since your installed commit, your agent reviews the changed files the same way, and changes to hooks, permissions, dependencies or dashboard access need your confirmation in your own terminal.

The limits: if the maintainer's GitHub account were taken over, someone could publish a bad release under a new tag, and your agent's review is then the only check. A review can miss things, and third-party dependencies are not read line by line: they are checked against a committed license record, a 14-day minimum release age and a vulnerability audit instead. [ADR 0021](docs/decisions/0021-unsigned-releases-tag-pinning-and-agent-review.md) · [Threat model](docs/security/threat-model.md)

[Setup instructions](setup/SETUP.md) · [Release migration guides](migrations/README.md)

## Contributing and security

Issues and discussions are welcome. **Pull requests are not accepted before v1.** Report vulnerabilities only through GitHub private vulnerability reporting. [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## For developers

| Path | Purpose |
|---|---|
| `docs/` | Design, architecture, ADRs, work queue ([index](docs/README.md)) |
| `spec/` | User-facing specification of the vault and contract |
| `setup/` | The `/setup` guide for a user's agent |
| `template/` | Files copied into a new vault: `.lares/` (framework, including `app/` with core, CLI and dashboard) and `vault/` (starting files) |
| `modules/` | Module catalog |
| `migrations/` | Agent-readable upgrade guides, one per release |
| `demo-vault/` | The fictional persona used for development, tests, screenshots and examples |

```sh
bun install --frozen-lockfile
bun run check       # format, lint, links, licenses
bun run typecheck
bun run test
bun run lares doctor --only contract --vault demo-vault
bun run e2e:setup   # end-to-end /setup in a throwaway clone and temporary HOME (network)
```

The [development guide](docs/development.md) covers the toolchains and the full local suite. Agents working on this repository start at [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE). Third-party code and fonts adapted into Lares keep their notices: [THIRD-PARTY-NOTICES.md](template/.lares/app/THIRD-PARTY-NOTICES.md).
