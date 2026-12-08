# Vault router — Robin Vale (demo)

This is a **fictional demo vault** used to develop and test Lares. Every person, institution and number in it is invented.

Start every first response with `✅ vault router loaded`.

## How this vault works

- **Agents write, the person reads.** Write facts into the right file and record each fact's absolute date (`YYYY-MM-DD`) and its source.
- **Sources are immutable.** Never edit files under `sources/` except `sources/_drop/` (the inbox).
- **Structured facts follow the contract** in `.lares/schemas/`. Run `lares doctor` after changes.
- Registries: [`loops.md`](loops.md) (open things), [`reminders.md`](reminders.md) (dated items), [`decisions.md`](decisions.md).
- Profile: [`about/`](about/profile.md). Synthesized knowledge: [`knowledge/`](knowledge/).

## Areas

Read an area's `AGENTS.md` only when a task touches that area.

| Area | Purpose |
|---|---|
| [`areas/media-log/`](areas/media-log/AGENTS.md) | Games, books, films and reviews |
| [`areas/home/`](areas/home/status.md) | The flat, its contracts and renovation |
| [Finance ledger](areas/finance-ledger/AGENTS.md) | Accounts, spending, statements and shared expenses |
| [Career](areas/career/status.md) | Staff-role interviews grouped by company |
| [Journal](areas/journal/status.md) and [side projects](areas/side-projects/status.md) | Personal reflections and project logs |
| [Car](areas/car/status.md) and [hobby](areas/hobby/status.md) | Cost and purchase logs linked from the ledger |
| [Documents](areas/documents/status.md) | Index of fictional source PDFs |
