# Memory workflows

The rules in `SKILL.md` apply to all of these: save without being asked, respect read-only requests, send nothing.

## Meeting prep

Search the person, organisation and topic. Give, on one screen: what the meeting is for, where things stand (dated, with file references), open commitments in both directions, and up to three questions worth asking. Preparing is reading: write only if the owner adds new facts.

## Debrief

Take the owner's account as it comes. Pull out outcomes, decisions, commitments and open points, ask at most one or two questions that change a record, then file and reconcile. Draft a follow-up message only if asked; the owner sends it.

## Handoff

State the goal, where it stands, what is done (with references), the next step, blockers, open questions and the files to read. For a later chat, save it in the area's folder or in `knowledge/inbox/`. For another person, use only shareable material. Handing something over doesn't close it: set the loop to `waiting` with a review date.

## Freelance work

Per client, keep scope, agreed terms, deliverables and deadlines, each with its source. Record invoice sent and invoice paid separately: one doesn't imply the other. Tie money facts to a source document when there is one. Keep one client's material out of anything meant for another.

## Personal matters

A reflection is not a task: add a loop or reminder only if the owner wants to act. Don't diagnose or advise unasked. Sensitive thoughts follow the `private/` rules.

## Recurring follow-ups

- "Check again on this": one loop whose `review` date you move after each check.
- A deadline that comes round: a reminder for the next one; add the following one when it is confirmed done.
- A fixed schedule: an `events.csv` row with `repeat` (`yearly`, `monthly` or `weekly` only).

Lares doesn't notify anyone. Items show up when `lares today` or the dashboard is read, so don't promise to remind.

## Work from another repository

Use the vault only when the owner points you to it. Read the vault's `AGENTS.md`, then run `<vault>/.lares/bin/lares context "topic" --vault <vault>`. Record what changed, decisions and the next step, with the repository name and a branch, commit, pull request or ticket as the reference, not code, logs or credentials. Never copy vault content into that repository unless asked, and nothing from `private/`. The vault's session hooks don't run there, so your writes aren't committed automatically: say so.
