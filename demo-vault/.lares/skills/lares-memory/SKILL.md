---
name: lares-memory
description: Recall and save durable memory in this Lares vault. Use whenever a chat needs earlier context or produces something worth keeping (a fact, decision, commitment, outcome, status change, thought, meeting or handoff), without waiting to be asked to save it.
---

# Vault memory

The vault's files are the only memory shared between chats and agents. No command saves for you: read and write the files.

## Recall

1. From the vault root, run `.lares/bin/lares context "topic or ID"` (`--json` for machine-readable output). Every word must match, so use one or two, and try another name before concluding there is nothing.
2. It returns ranked excerpts with `path:line`, at most 20. Open the files before relying on them. For anything current, check the rows in loops, reminders and decisions and the area's `status.md`. An area's dated past is in its `history.md`: search ranks the current status first on a tie but still lists history, so check the date and which file a hit comes from. If two statements disagree, prefer the newer, better-sourced one; if you can't tell, show both.
3. It skips `private/`, `sources/` and notes marked private or not for sharing. Open a filed source only when the task needs that evidence.

## Save

Save what a later chat would need: confirmed facts, decisions and why, commitments (who, what, by when), outcomes, status changes, open questions. Not transcripts, secrets, guesses, or more about other people than the owner needs.

Give each an absolute date and a source, and keep certainty visible: confirmed, reported by someone, or unconfirmed. Label your own inferences.

| What | Where |
|---|---|
| Something unresolved to come back to | `loops.md`: `open` or `waiting`, `review` = when to look again |
| A dated action with a deadline | `reminders.md` |
| Appointment, birthday, trip | `events.csv` |
| A choice and its reason | `decisions.md` |
| Where an area stands now | `areas/<area>/status.md` (`summary`, `updated`). A new area also gets an `icon` and optionally a `color` (names in `.lares/skills/personalize/dashboard.md`); leave an existing area's alone unless asked |
| How an area got here: dated changes, meetings, replaced plans | `areas/<area>/history.md`, optional and append-only; see `.lares/skills/lares-memory/status-history.md` |
| Stable facts about the owner and their people | `about/` |
| Lasting, synthesized learning | `knowledge/` |
| Not clear yet where | `knowledge/inbox/YYYY-MM-DD-short-slug.md`, one capture per file |
| A thought for the owner only | `private/YYYY-MM-DD-note.md` |
| A raw file | `sources/_drop/`, plus a note saying it is there (search doesn't see it). To file it: `lares file sources/_drop/<name> sources/<area>/<kind>/<name> --session <key>` to a path that doesn't exist yet, then point the note at the final path in the same turn |

Registry rows take the next unused ID (`L-`, `R-`, `D-`, `E-`); never reuse one. Remove a filed inbox note only after Git has it.

## Reconcile before finishing

Search the same topic again and update what is there instead of adding a second version:

- **Loops and reminders:** close them only when the owner confirms or evidence shows it (`done`; `dropped` or `dismissed` if abandoned). A delay or a handoff is not completion: move the date, set a loop to `waiting`, and say why in the row.
- **Recurring events:** one missed or moved occurrence never changes the series. Note that occurrence; edit the repeating row only if the schedule itself changed.
- **Decisions:** a new choice gets a new row naming the one it replaces. Keep the old row.
- **Status:** `status.md` is the current state only. Rewrite the line that changed, in place, and set `updated` to the date the state was written or confirmed. Do not leave the old claim beside the new one with a "superseded" note, and do not append dated bullets to it. Put the dated event (what changed, when, why, source) in the area's optional `history.md`, record a fact once (a decision in `decisions.md`, a chase in `loops.md`) and link to it, and when a line replaces an earlier choice name the one it replaced in the "Decisions in force" table. See `.lares/skills/lares-memory/status-history.md`.
- **Other notes:** update what is there, and correct or mark as superseded any older claim that now misleads. Do not use this for a status note.

Ask only when the answer changes a record; otherwise save it as unconfirmed. Run `.lares/bin/lares doctor`, fix what it reports in your changes, and tell the owner in a line or two what you saved and where.

## Read-only requests

If the owner asked you not to save or change anything, write nothing, including inbox notes. Say what you would have recorded.

## Owner-only thoughts

- Use `private/` when the owner says something is just for them, or it is a candid view on a person, their health or their feelings that no shared work needs. If unsure whether to keep it at all, ask.
- Prose only: no registry rows, datasets or links to it from other notes.
- File names stay neutral (a date, no names or topics). `private/` is still committed and backed up with the vault; it is not a secret store.
- Search never returns it. Read the folder directly, and only for a task meant for the owner alone. Drafts, handoffs, summaries and other notes must not reveal it, even reworded. Anything written for someone else uses only the facts that audience needs.

## Specific situations

For meeting prep, debriefs, handoffs, freelance and personal matters, recurring follow-ups or work from another repository, read `.lares/skills/lares-memory/workflows.md`.

## Keep history searchable

For loops and reminders, record the confirmed closure date in `closed` (YYYY-MM-DD). Add this optional column and its separator if absent, preserving custom columns. Leave unknown dates blank. Never infer closure from a due date, review date or last edit. Clear it on reopening. Record the outcome and source. Before assigning an ID, check the active table and all sibling annual registries (`loops.year-YYYY.md`, `reminders.year-YYYY.md`). Use IDs for references. To reopen an archived item, move its complete row back under the same ID, reconciling columns and removing the archived copy in the same commit.

Start daily recall with active files. Use `lares context` for historical evidence. When doctor suggests archiving, follow the lares-doctor skill. When doctor says a status note reads like a log (`status.accumulated-history`), it is only a hint: offer to review that area once, never split it on your own, and follow `.lares/skills/lares-memory/status-history.md` if the owner agrees.
