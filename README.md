# <img src="landing/public/lares.svg" width="32" height="32" alt="" align="absmiddle"> Lares

**A second brain maintained by your AI agent.**

Tell Claude Code or Codex what you want to remember. Your agent organizes your notes, tasks and records in a folder on your computer. Ask about them later, open the files yourself or see what's coming up in a local, read-only dashboard.

[Getting started](#getting-started) · [Daily and Knowledge](#daily-and-knowledge) · [Demo vault](demo-vault/) · [Documentation](docs/README.md)

**v0.3.0** · MIT · macOS supported · Linux and Windows experimental

## Start here, work anywhere

Start a conversation in the vault. Ask what you last agreed, work in the appropriate app or project, then save the outcome and next step. A new chat can resume from those files. A family renovation, client commission or ticket can have a rich Markdown note and appear in a dashboard board without a second copy.

- Already have a system? Ask your agent to use [adopt](template/.lares/skills/adopt/SKILL.md) after setup. Try one topic before moving over.
- Keep project files where they are. [Workspaces](docs/operations/workspaces.md) let the same session work in approved folders. Other apps keep their own permissions.
- [Scan or export](docs/operations/portability.md) a reviewed selection locally. Inspect the text before sharing.

## How it works

**Illustrative example** from the fictional [demo vault](demo-vault/). Imagine asking your agent:

> Add “Check if the winter wipers streak” to my car tasks for December 17, 2026.

On December 10, the task appears at the top of **Later** in the Agenda.

![Agenda on December 10, 2026, with the winter wipers task in Later for December 17](docs/images/agenda.png)

The dashboard reads that task from a Markdown table. Here's the matching row in [loops.md](demo-vault/loops.md):

| id | title | status | opened | review | area | source | notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| L-014 | Check if the winter wipers streak | open | 2026-10-16 | 2026-12-17 | car | Robin |  |

Later you can ask, “What else do I need to do for the car this month?”

## What you can track

Each folder, or **vault**, belongs to one person. Use it for personal records such as renewals and journal entries, freelance projects and invoices, or your own meeting notes and follow-ups at work. Mix them in one vault or keep them separate.

## A look inside

Your agent works with plain Markdown, CSV and YAML files. You can open them in any editor and review changes in local Git history. Here's part of the [demo vault](demo-vault/):

```text
~/brain/
├── areas/
│   ├── car/
│   ├── career/
│   ├── home/
│   └── journal/
├── events.csv
└── loops.md
```

With the optional household ledger, you can import bank exports and compare spending with your budget.

![November spending by category, with limits and six-month averages from the fictional bank](docs/images/budget.png)

<details>
<summary>Explore custom views and an interview board</summary>

Ask your agent to show car costs by month or group interview steps by status. It can define charts, tables and boards in files alongside your records.

![Views including car costs by month, a reading log and a games backlog](docs/images/views.png)

![Career board in dark mode with active, waiting and closed interview steps](docs/images/area-board-dark.png)

</details>

## Daily and Knowledge

- **Daily** is the new start page. It keeps past-due dates apart from follow-ups that are ready for review.
- **Knowledge** searches notes, decisions, tasks and data locally. Press Cmd K or Ctrl K.
- **`lares context "topic or ID"`** gives your agent matching records with file and line citations.
- **Outcomes** start in the dashboard: "Record outcome" prepares a prompt to paste into your agent. The dashboard stays read-only.
- **Memory guidance** at session start asks Claude Code and Codex to look up relevant records, save outcomes that matter and keep private reasoning out of drafts.

![The Daily view of the fictional demo vault](docs/images/daily.png)

**Illustrative example** of recall across sessions. It starts from a fictional record in the [demo vault](demo-vault/decisions.md); the later sessions are invented.

1. **2026-08-12.** "I'll wait a week before buying optional hardware over EUR 50." The decision and its reason are filed as `D-006` in `decisions.md`.
2. **2026-12-10, a new session.** "Should I buy a second controller?" The agent runs `lares context "optional hardware"`, cites `decisions.md:15` and suggests trying the current controller with the laptop first.
3. **2026-12-17.** "It works with the laptop. I won't buy another." The agent records the outcome with its date and source, then closes the follow-up.

Owner-only notes can go in the top-level `private/` folder. Dashboard file reads and default search skip it. **It doesn't guarantee they stay undisclosed:** they remain plain files in your vault, Git history and backups can keep copies, and an agent that reads them sends their contents to its model provider.

## Getting started

Lares installs from source. Expect rough edges and format changes before v1. **What your agent reads goes to its model provider** (Anthropic for Claude Code or OpenAI for Codex). Read the [privacy notes](#privacy-and-ownership) before adding sensitive information.

### Before you start

- **macOS 13 or later** with FileVault on. Linux (Ubuntu 22.04+, Debian 12+, Fedora 40+) and Windows 10 22H2 / 11 are experimental.
- **Claude Code or Codex.** Other agents get only the Git-hook safety floor, not the Lares skills.
- **[Bun](https://bun.sh)** at the version pinned in [package.json](package.json), and **Git** 2.32 or newer with your name and email configured.
- **[Restic](https://restic.net)** 0.20.0 or later, for Lares-managed backups only.
- **Rust** at the version in [rust-toolchain.toml](template/.lares/app/desktop/rust-toolchain.toml), to build the desktop dashboard from source. Without it, `lares serve` shows the same read-only dashboard in your browser over loopback, with a per-run token ([web-mode security](docs/architecture/dashboard.md#web-mode-lares-serve-opt-in)).
- A vault folder **outside cloud-synced folders** (iCloud Drive, Desktop and Documents with iCloud, Dropbox, OneDrive, Google Drive). Setup refuses them.

### Set up a vault

Open Claude Code or Codex in your home folder and paste this prompt:

```text
Set up Lares from https://github.com/dawichi/lares.
Read setup/SETUP.md and run /setup with me.
```

1. Follow the [guided setup](setup/SETUP.md). Choose a folder, language, timezone, agents, modules and backup plan.
2. Review the release with your agent. With local, offsite or externally managed backups selected, approve the plan in chat and your agent can install it. Skipping backups requires terminal confirmation.
3. If you choose local or offsite backups, create the Restic password yourself and keep it somewhere safe, away from the agent. Run `lares backup run` to make a backup and test a restore before adding real data.
4. On macOS, run `lares dashboard --build --install-app` from the vault to install Lares in your Applications folder. The first build can take a few minutes. Open it later from Spotlight or the Dock. For other desktops use `lares dashboard --build`, or use `lares serve --build` for the browser.

Start your next agent session in the vault folder.

## Privacy and ownership

- The vault is a local Git repository with no remote. A hook blocks `git push`. Your files stay readable even if you stop using Lares.
- The desktop dashboard is read-only and has no network access. The browser version runs locally over loopback.
- **Your agent sends what it reads to its model provider**, under that provider's terms. Only use information you're comfortable sharing with Anthropic or OpenAI.
- Optional Restic backups are encrypted before they go to the destinations you choose. Without a backup, losing the drive can mean losing the vault and its history.

## Under the hood

- **Checks.** Schemas in the vault describe the records. `lares doctor` validates them, and Git hooks block commits that break the rules.
- **Agents and tools.** Claude Code and Codex use Lares skills and hooks. The Bun CLI includes `today`, `import`, `backup` and `upgrade`. Optional modules include [finance-ledger](modules/finance-ledger/) and [media-log](modules/media-log/).
- **Updates.** Setup records the installed release and its exact commit. `/upgrade` shows what changed and asks before touching hooks, permissions or dependencies. See the [migration guides](migrations/README.md).

## Contributing and security

Issues and discussions are welcome; pull requests aren't accepted yet. Report security problems privately from the Security tab. [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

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
