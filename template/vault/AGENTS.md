# Vault router: {{vault-name}}

This is a Lares vault for {{vault-use}} use: {{vault-purpose}}, written down as plain files. Agents keep it current; the owner reads it.

Start every first response with `✅ vault router loaded`.

## How this vault works

- **Agents write, the owner reads.** Write facts into the right file and record each fact's absolute date (`YYYY-MM-DD`) and its source. A typical fact: "{{example-fact}}".
- **Language:** write notes in {{language}} unless the owner asks otherwise.
- **Sources are immutable.** Never edit files under `sources/` except `sources/_drop/` (the inbox).
- **Structured facts follow the contract** in `.lares/schemas/`. Run `lares doctor` after changes; `lares today` shows what is due.
- **Store references, never secrets:** "card ending in 1234", "in the password manager". Hooks block full account numbers, card numbers, tokens and passwords.
- **Never push and never add a remote.** Backups go through Restic only (`lares backup status` shows the owner's choice).
- **External tools stay outside.** Ticket trackers and other work systems are read with their own CLI and the owner's own sign-in; credentials never go into the vault. See the `lares-trackers` skill.
- Registries: [`loops.md`](loops.md) (open things), [`reminders.md`](reminders.md) (dated items to act on), [`events.csv`](events.csv) (appointments, birthdays, trips; `repeat` is yearly, monthly or weekly), [`decisions.md`](decisions.md).
- Profile: [`about/`](about/profile.md). Synthesized knowledge: [`knowledge/`](knowledge/).
- Framework: `.lares/` (do not edit `.lares/app/`; record structural changes in `.lares/CHANGES.md`).

## Areas

Read an area's `AGENTS.md` only when a task touches that area.

| Area | Purpose |
|---|---|
{{areas}}

Suggested areas for this vault (create one only when its first fact arrives, with a `status.md`):

{{suggested-areas}}
