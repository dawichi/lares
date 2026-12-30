# <img src="landing/public/lares.svg" width="32" height="32" alt="" align="absmiddle"> Lares

**Start with Lares. End up with your own.**

Lares is a starting point for a system of your own. It gives your AI agent a durable memory in plain files, your **brain**, so a fresh session in Claude Code or Codex picks up where the last one stopped. A dashboard is optional and independent of that brain. You and your agent can reshape both until they fit how you live or work.

[Getting started](#getting-started) · [Durable memory](#durable-memory) · [Your own system](#your-own-system) · [Demo brain](demo-vault/) · [Documentation](docs/README.md)

**v0.7.0** · MIT · macOS supported · Linux and Windows experimental

You can set up just the brain for your agents, open it in a browser or build the desktop app. [Upgrading from v0.6.1](migrations/v0.7.0.md) keeps your current setup and explains how to switch later.

## Durable memory

A new conversation knows nothing. Lares gives it somewhere to look: your brain, a folder of Markdown, CSV and YAML that every session reads and updates, whichever agent runs it. The conversation can start in Lares and continue in another tool. What lasts is the outcome, its evidence and the next step.

**Illustrative example.** The record comes from the fictional [demo brain](demo-vault/decisions.md). The sessions, and which agent ran each, are invented.

1. **2026-08-12, Claude Code.** "I'll wait a week before buying optional hardware over EUR 50." The decision and its reason are filed as `D-006` in `decisions.md`.
2. **2026-12-10, a fresh Codex session.** "Should I buy a second controller?" The agent runs `lares context "optional hardware"`, cites `decisions.md:15` and suggests trying the current controller with the laptop first.
3. **2026-12-17, any agent.** "It works with the laptop. I won't buy another." The agent records the outcome with its date and source, then closes the follow-up.

- **`lares context "topic or ID"`** gives an agent matching records with file and line citations. It opens the files before relying on them.
- **Memory guidance** at session start asks Claude Code and Codex to look up relevant records, save outcomes that matter with an absolute date and a source, and keep private reasoning out of drafts.
- **Not tied to one agent.** Instructions and skills are Markdown. Claude Code and Codex get the full set. Other agents get only the Git-hook safety floor.
- **Other folders and apps.** Keep project files where they are. [Workspaces](docs/operations/workspaces.md) let the same session work in approved folders, and the [adopt](template/.lares/skills/adopt/SKILL.md) skill brings over an existing system one topic at a time. [Scan or export](docs/operations/portability.md) a reviewed selection locally.

## An independent dashboard

Agents read and write the files, so your brain works with or without a dashboard. The dashboard is a separate window for you: Daily, Agenda, Knowledge search, and views such as boards and charts, drawn from the same files. As shipped, it is read-only and has no network access. Skip it, or have your agent redesign it with you, from one view to the whole navigation. Changes are drafted as files in your brain and reviewed by you before they apply ([personalization](docs/operations/personalization.md)).

These are real screenshots of the default dashboard, using the fictional demo brain.

![Agenda on December 10, 2026, with the winter wipers task in Later for December 17](docs/images/agenda.png)

![The Daily view of the fictional demo brain](docs/images/daily.png)

![November spending by category, with limits and six-month averages from the fictional bank](docs/images/budget.png)

<details>
<summary>More default views: custom views and an interview board</summary>

Ask your agent to show car costs by month or group interview steps by status. It can define charts, tables and boards in files alongside your records.

![Views including car costs by month, a reading log and a games backlog](docs/images/views.png)

![Career board in dark mode with active, waiting and closed interview steps](docs/images/area-board-dark.png)

</details>

## Your own system

Lares starts with a plain, general structure. What grows from it is up to you and your agent. The [landing page](landing/) shows three custom Lares dashboards running on fictional data. These examples are separate from the default installation. The [terminology](docs/product/terminology.md) defines brain, dashboard, area, tab, view, module and agent.

| | Personal · "Casa" | Freelance · "Studio" | Work · "Workbench" |
|---|---|---|---|
| Home page | Today’s plans and collections | Projects by stage | This week's tickets and follow-ups |
| Navigation | Sidebar of areas | Tabs across the top | Icon rail and search |
| Records | Household tasks and lists | Client projects, fees and stages | Tickets, conversations and decisions |

Each **brain** is a folder that belongs to one person. Use one for personal records, a freelance practice or your own work notes, or mix them. Tickets from a work tracker are read with the tracker's own CLI and your own sign-in. No credential goes into the brain.

Setup is quick and has defaults. Making the system yours is optional and comes later:

- **Personalize.** Ask your agent to run the [`personalize`](template/.lares/skills/personalize/SKILL.md) skill to tailor the dashboard, saved routines and custom skills to how you work.
- **Evolve.** The [`evolve`](template/.lares/skills/evolve/SKILL.md) skill suggests one improvement when your own records show the same friction again: at most one per session, never in the middle of a task, and nothing changes without your yes.
- **History analysis is opt-in.** Your agent reads past Claude Code or Codex sessions only when you ask it, in that chat, to analyze your own history. It stays inside the sources and period you choose and copies nothing from them into the brain. Nothing scans your history in the background. What it reads goes to its model provider.
- **The core stays put.** Dates, sources, the registries and the `private/` rules stay as they are, whatever your dashboard looks like.

## Getting started

Lares installs from source. Expect rough edges and format changes before v1. **What your agent reads goes to its model provider** (Anthropic for Claude Code or OpenAI for Codex). Read the [privacy notes](#privacy-and-ownership) before adding sensitive information.

### Before you start

- **macOS 13 or later** with FileVault on. Linux (Ubuntu 22.04+, Debian 12+, Fedora 40+) and Windows 10 22H2 / 11 are experimental.
- **Claude Code or Codex.** Other agents get only the Git-hook safety floor, not the Lares skills.
- **[Bun](https://bun.sh)** at the version pinned in [package.json](package.json), and **Git** 2.32 or newer with your name and email configured.
- **[Restic](https://restic.net)** 0.20.0 or later, for Lares-managed backups only.
- **Rust** at the version in [rust-toolchain.toml](template/.lares/app/desktop/rust-toolchain.toml), to build the desktop dashboard from source. Without it, `lares serve` shows the same read-only dashboard in your browser over loopback, with a per-run token ([web-mode security](docs/architecture/dashboard.md#web-mode-lares-serve-opt-in)).
- A brain folder **outside cloud-synced folders** (iCloud Drive, Desktop and Documents with iCloud, Dropbox, OneDrive, Google Drive). Setup refuses them.

### Set up a brain

Open Claude Code or Codex in your home folder and paste this prompt:

```text
Set up Lares from https://github.com/dawichi/lares.
Read setup/SETUP.md and run /setup with me.
```

Your agent follows the [guided setup](setup/SETUP.md). It proposes a default for every choice and asks a few grouped questions, so "ok" is a full answer:

- **Folder:** `~/brain`, a plain folder in your home directory.
- **App name:** Lares. A custom name is optional.
- **Language, timezone and agent:** proposed from your system.
- **Backups:** your choice of encrypted Restic backups, backups you manage yourself, or none.
- **Looks:** no questions about logos, themes or colors. You can change them later.

Then review the release with your agent and approve the plan in chat. With local or offsite backups, create the Restic password yourself and keep it somewhere safe, away from the agent. Run `lares backup run` to make a backup and test a restore before adding real data. Skipping backups requires terminal confirmation. On macOS, `lares dashboard --build --install-app` installs the dashboard in your Applications folder. For other desktops use `lares dashboard --build`, or use `lares serve --build` for the browser.

Start your next agent session in the brain folder.

## Privacy and ownership

- The brain is a local Git repository with no remote. A hook blocks `git push`. Your files stay readable even if you stop using Lares.
- **Your agent sends what it reads to its model provider**, under that provider's terms. Only use information you're comfortable sharing with Anthropic or OpenAI.
- The desktop dashboard as shipped is read-only and has no network access. The browser version runs locally over loopback with a per-run token, so other local processes can reach it. A dashboard that you or your agent rewrite is trusted code: review the draft before it is applied.
- Owner-only notes can go in the top-level `private/` folder. Dashboard file reads and default search skip it. **It doesn't guarantee they stay undisclosed:** they remain plain files in your brain, Git history and backups can keep copies, and an agent that reads them sends their contents to its model provider.
- Optional Restic backups are encrypted before they go to the destinations you choose. Backups you manage yourself are outside what Lares can verify. Without a backup, losing the drive can mean losing the brain and its history.

## Upgrades

Setup records the installed release and its exact commit. `/upgrade` moves the brain to a named, newer release tag, shows what changed and asks before touching hooks, permissions or dependencies. It stops on conflicts. A heavily redesigned dashboard is the likeliest to cause one, your drafts stay local but overlapping edits need your review, and the `reset-app` skill restores chosen app files from your locked release. Codex asks you to review changed hooks again. Read the [migration guides](migrations/README.md) before you upgrade.

## Under the hood

- **Checks.** Schemas in the brain describe the records. `lares doctor` validates them, and Git hooks block commits that break the rules.
- **Agents and tools.** Claude Code and Codex use Lares skills and hooks. The Bun CLI includes `today`, `import`, `backup` and `upgrade`. Optional modules, extensions for one domain, include [finance-ledger](modules/finance-ledger/) and [media-log](modules/media-log/).
- **A look inside.** Your agent works with plain Markdown, CSV and YAML files, which you can open in any editor and review in local Git history. The [demo brain](demo-vault/) is a fictional example.

## Contributing and security

Issues and discussions are welcome; pull requests aren't accepted yet. Report security problems privately from the Security tab. [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## For developers

| Path | Purpose |
|---|---|
| `docs/` | Design, architecture, ADRs, work queue ([index](docs/README.md)) |
| `spec/` | User-facing specification of the brain and contract |
| `setup/` | The `/setup` guide for a user's agent |
| `template/` | Files copied into a new brain: `.lares/` (framework, including `app/` with core, CLI and dashboard) and `vault/` (starting files) |
| `modules/` | Module catalog |
| `migrations/` | Agent-readable upgrade guides, one per release |
| `landing/` | The static landing page ([build notes](landing/README.md)) |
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
