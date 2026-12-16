---
name: lares-trackers
description: Keep a vault dataset of tickets from an external work tracker (Jira, Linear, GitHub Issues or similar) in sync by hand, with the tracker's own CLI, and show it on the dashboard as a table or board. Use when the user asks to sync, refresh or add tickets, or to follow a tracker's work in the vault.
---

# Tickets from an external tracker

The vault keeps a small copy of the tickets the owner follows: one CSV row per ticket, refreshed when the owner asks. The tracker stays the source of truth. Lares never connects to it: you do, on request, with the tracker's own command-line tool and the owner's own sign-in.

## Rules

- **Credentials stay outside the vault.** The tracker's CLI keeps its sign-in in its own configuration or the OS credential store. Never write a token, cookie, API key or password into the vault, a command line you record, or a note. If the CLI isn't signed in, ask the owner to sign in themselves (for example `acli jira auth login` for Jira or `gh auth login` for GitHub) and wait.
- **Sync only when asked.** No scheduled or background sync. "Sync my tickets", "refresh ABC-123" and "add the ticket I was just assigned" are requests; a session starting is not.
- **Read only.** Never change a ticket in the tracker (status, comment, assignee) unless the owner asks for exactly that change in this session.
- **Copy only what the owner needs** to plan their work: key, title, status, address, and when you checked it. Not descriptions, comments or attachments: they belong to the tracker, may hold other people's data, and go stale.
- **Respect the owner's context.** Follow what the vault's `about/profile.md` says about work data; when in doubt, ask.

## The dataset

One vault-owned dataset per tracker or project, for example `areas/tickets/data/tickets.csv`, with a descriptor in `.lares/schemas/datasets/tickets.resource.json`:

| Field | Type | What |
|---|---|---|
| `id` | string, primary key | The tracker's key: `ABC-123` (Jira, Linear) or `owner/repo#42` (GitHub) |
| `title` | string | The ticket's title as the tracker shows it |
| `status` | string | Lowercase, words joined by hyphens: `todo`, `in-progress`, `in-review`, `done`, `cancelled` |
| `url` | string | The ticket's `https://` address. The dashboard shows it as a chip with the key and opens the system browser |
| `checked` | date | The day you last confirmed this row against the tracker |

Add a field only if the owner asks for it (for example `due`, a date, to put due dates on the agenda with a `lares:agenda` annotation, or `priority`).

## Syncing

1. Read the dataset and list the keys to check: every row not `done` or `cancelled`, plus any key the owner named.
2. For each key, ask the tracker with its own CLI, one ticket at a time, and read only the fields above. Examples (check `--help`: options change between versions):
   - Jira: `acli jira workitem view ABC-123 --fields summary,status --json`
   - Linear: the command-line tool the owner already uses for Linear, asked for one issue by its key (`INK-12`) as JSON
   - GitHub Issues: `gh issue view 42 --repo owner/repo --json title,state,url`
3. Update each row: title and status as the tracker says now, `url`, and `checked` set to today. Keep rows for tickets that are done; remove a row only when the owner asks.
4. Tell the owner what changed: new tickets, status changes, tickets you couldn't read (and why: not found, no access, not signed in). Never guess a status you couldn't read; leave the row as it was.
5. Run `.lares/bin/lares doctor` and fix what it reports.

## On the dashboard

Use the `lares-views` skill. A board grouped by status is the usual view:

```yaml
title: Tickets
description: Synced by hand from the tracker; each card says when it was last checked.
placement: { area: tickets }
source:
  dataset: tickets
board:
  group: status
  columns: [todo, in-progress, in-review, done]
  title: title
  fields: [url, checked]   # the url chip shows the ticket's key
```

A `table` view with the columns `id`, `title`, `status`, `url` and `checked`, sorted by `checked`, suits a long list. The `url` column shows as a link chip. In notes, write ticket links as Markdown links (`[the login bug](https://…/browse/ABC-123)`); the dashboard shows each as a chip with its key.

## When the owner works on a ticket

Use a typed note as the working record. The small CSV above is for following tickets. Avoid maintaining the same state twice. Put the owner's reasoning, next action, waiting party, evidence references, delivery links and dated outcomes in the note. Link to tracker discussions and keep their original wording outside. On closure, reconcile follow-ups and preserve decisions before archiving.

For example, define a vault-owned `ticket` schema with string fields for the ID, title, status and next action, plus arrays for repositories and reviews. Give status an enum for board order. A note can start like this:

```yaml
---
type: ticket
id: ART-42
title: Revise print proof
status: in-review
next: Check the updated sample
reviews:
  - {url: "https://example.org/review/42"}
---
```

With the `lares-views` skill, use `source: {notes: {type: ticket}}` and `board: {group: status, title: title, fields: [id, next, reviews]}`. The same pattern works for commissions and personal projects with their own type. Only ticket types appear in Daily's ticket list.
