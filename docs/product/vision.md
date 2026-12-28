# Product Vision

**Status:** Decided where an ADR is cited. Everything else here is proposed design.

## Purpose

Lares gives one person a durable, private brain (a "second brain") for their personal life (finances, documents, journals, possessions, media, career facts), their freelance practice or their own work notes ([ADR 0020](../decisions/0020-work-and-freelance-vaults-backup-choice-and-links.md)), that:

- AI agents can write and maintain safely and consistently, using any agent tool;
- the person can read as plain files and through a read-only dashboard;
- never leaves the machine unencrypted;
- belongs entirely to the user: the content, the structure and the app code.

Lares is shipped as **source plus a guide**, not as a product binary. Each user's agent copies the template into the brain, builds the app locally and adapts it (ADR [0002](../decisions/0002-source-only-copy-and-own-distribution.md)).

## Users

Terms such as brain, area, tab, view, module and agent follow the [terminology](terminology.md).

- **Brain owner:** a single person who works with an AI coding or assistant agent (Claude Code, Codex, or others) and is comfortable letting it run local commands. They read the brain and the dashboard, and they make the decisions.
- **The owner's agent:** writes content, runs importers, keeps the contract valid, installs and upgrades the framework.
- **Contributors:** people who turn structural improvements from their brain into upstream modules, types or views through `/propose`.

## Scope

In scope: one owner's **personal, freelance or work** data and workflows, or a mix (ADR [0020](../decisions/0020-work-and-freelance-vaults-backup-choice-and-links.md), superseding the scope line of ADR [0003](../decisions/0003-upstream-repository-and-demo-vault.md)). Data from external work systems, such as ticket trackers, enters only through the owner's agent with the tool's own CLI and the owner's own sign-in (the `lares-trackers` skill).

Out of scope:

- team features: shared multi-user brains, sync between people, or a connection from Lares itself to a work system (no stored tracker credentials, no background sync);
- cloud hosting, accounts, telemetry, or any server component;
- published binaries or packages;
- a write-capable UI (the dashboard never writes; agents write).

## Principles (stable; changes need an ADR)

1. **One folder of plain text.** All data is Markdown, CSV or YAML under a single root, with no database.
2. **Writing is the agent's job, reading is the person's.** No UI component writes to the brain.
3. **Raw sources are immutable; distilled files are the current truth.** Each distilled fact records an absolute date and where it came from.
4. **Dates are absolute** (ISO 8601), never relative.
5. **No dependence on one agent tool.** Instructions live in `AGENTS.md` (with a `CLAUDE.md` link) and skills are Markdown files. Nothing important lives only in an agent's private memory.
6. **Nothing leaves the machine unencrypted.** The brain has no Git remote, and Lares-managed backups leave only as Restic ciphertext. Owner-managed backups and reviewed local exports follow [ADR 0023](../decisions/0023-workspaces-and-portability.md).
7. **Structured facts follow a contract.** Contract violations are surfaced as data issues and never suppressed.
8. **Users own the structure.** Content, layout and app code are expected to diverge per brain.

## Critical journeys

| # | Journey | Done when |
|---|---|---|
| J1 | **Set up from zero:** the user asks their agent to follow `setup/SETUP.md` | The agent asks what the brain is for, runs a short interview, shows a plan and installs a brain from a tagged release, adapted to the use. With a backup chosen, backups are configured and a test restore succeeds; with no backup, the choice is confirmed in the terminal and recorded |
| J2 | **Daily write:** the user tells the agent a fact ("renewed the car insurance, 2026-12-01, 412 EUR") | The agent writes it to the right file with date and source. Hooks scan for secrets, `lares doctor` validates, and the change is auto-committed |
| J3 | **Ingest a file:** the user drops a bank export into `sources/_drop/` | The module importer parses it deterministically and the agent handles the judgement calls. The ledger is updated and reconciled, the raw file is filed in `sources/` by the agent (`lares file`, to a new path) and stays unchanged, and data issues show up if reconciliation fails |
| J4 | **Read today:** the user opens the dashboard or runs `lares today` | Overdue loops and reminders, upcoming milestones, recent agent changes and data issues are visible |
| J5 | **Customize a view:** the user clicks "Customize" or "New view" in the dashboard | A copy-paste prompt for their agent is generated, pre-filled with the view file and the brain's real datasets, registries and fields. It asks only for view files and schema changes; a request that needs code is answered plainly, not worked around (code customization by agents: Q-019) |
| J6 | **Upgrade:** the user runs `/upgrade` | The agent shows a plan (code diff stats, dependency changes, hook changes) and applies it after confirmation, keeping local customizations. It stops on conflicts |
| J7 | **Restore:** the machine is lost | The user restores the brain from any Restic target with the password kept on paper or in a password manager |

## Publish criteria (when the repository becomes public)

- A stranger can go from zero to a working brain with `/setup` alone (J1).
- `demo-vault/` passes `lares doctor`.
- The dashboard runs on macOS.
- Ideally, a real beta migration has validated the flow (done outside this repository).

## Fresh sessions

An owner can start a new conversation for each topic. An agent should recover the current agreement, its evidence, unresolved questions and the next step from files, even when a different agent handled the preceding conversation. Capture relevant outcomes during authorized work. Preserve the reason for a change without disclosing owner-only reasoning to other audiences. See the [integration and field tests](../work/memory.md).

A conversation can start in Lares and continue in another tool. The enduring record is the outcome, evidence and next step. A household may use only notes. A designer can leave artwork in a studio folder and track agreements in a client note. A programmer can work across repositories while preserving a single project history in the brain. Each uses the same optional [workspace and memory workflow](../operations/workspaces.md).
