---
name: evolve
description: Notice repeated friction in this Lares brain and suggest one small improvement, quietly. Use at the end of a session in which the owner's own work showed a repeated manual step, a recurring question or an unused structure, or when the owner asks what could be improved. Never applies a change without a yes.
---

# Evolve the brain, quietly

The brain should get easier to use over time, without turning every chat into a settings page. This skill decides when to say something, and when to stay silent. It is proactive about noticing and quiet about speaking. Same behaviour in Claude Code and Codex.

## What counts as evidence

Use judgment and evidence from the brain and current conversation. Examples, not thresholds:

- the same manual step repeated (the same lookup, the same loop being moved by hand, the same kind of note filed each week);
- a registry or note field that stays empty, or a status that always gets the same value;
- a question the owner asks in most sessions that no view or note answers;
- a dashboard page or view the owner never opens and says is noisy (only if they said so);
- a custom skill that the owner works around;
- an area's `status.md` that Doctor says reads like a log (`status.accumulated-history`), or that the owner says is hard to follow. The suggestion is the split described in `.lares/skills/lares-memory/status-history.md`: the current state stays in `status.md`, dated entries go to an optional `history.md`. Name the file and the counts Doctor gave, never copy the note's text, offer it once, and apply it only after a yes, one area at a time;
- (v0.5.0) only what the owner says or the brain shows: built-in sidebar pages they say they never use or find noisy, an area they ask to reach first in most sessions, or the views of one area tab they ask to have explained or read in a set order. The dashboard keeps no usage record, so never infer it from how the sidebar is used.

Use `.lares/bin/lares context`, `lares today --json` and `git log` for the brain to count occurrences. Do **not** read any agent's history to find evidence: that happens only inside the `personalize` skill, when the owner asks for exactly that. Describe the evidence honestly. Never invent counts or assume telemetry exists.

## When to speak

Respect the owner’s preference in `about/profile.md`. If they turn suggestions off, record that choice once and stop making proactive suggestions. An explicit review request still works.

- **At most one suggestion per session**, after the owner's task is done, in the closing lines. Never in the middle of work, never before an answer, never twice in a row.
- **Skip it** on a read-only request, on a quick question, when the owner seems rushed, or when the session already changed the brain's structure.
- **Stay silent** about anything in `knowledge/personalization.md` marked `declined`, unless the owner reopens it. Never argue with a no.

## How to speak

One short message, in the owner's language:

> I've noticed the Friday invoice check has been done by hand on 3 of the last 4 Fridays (2026-11-27, 2026-12-04, 2026-12-11). A "Fridays" view of open invoices would show it directly. It adds one file under `.lares/views/` and nothing else, and one `git revert` removes it. Want it?

It names: what was seen (with counts and dates), the proposed change, the files it touches, and how to undo it. No lists of alternatives, no sales language. The owner answers yes, no or later.

## What to do with the answer

- **Yes:** apply it with the right skill (`lares-views` for a view, `personalize` for a custom skill or an area rule, `lares-memory` for a record). Run `.lares/bin/lares doctor`. Say what changed.
- **No:** record it as `declined` with the date. Do not repeat it unless invited.
- **Later:** record it as `proposed`, with its date. Offer it once more, at most, in a later session.

Keep the record in `knowledge/personalization.md`, a plain list with one line per suggestion: date, the pattern, status (`proposed`, `accepted`, `declined`, `applied`) and the file touched. It holds counts and dates only, never text copied from another source.

## Limits

- Suggest only what a hook lets an agent write (views, schemas, notes, area `AGENTS.md`, skills named `local-*`). Use the reviewed UI workflow for personal code. Never edit `.lares/app/` directly, hooks, adapters or the manifest's backup section.
- A suggestion never widens access: no new workspace, no history, no external system, no scheduled job, no sending.
- A sidebar or page suggestion (promote an area, group or pin a page, hide a built-in page, add an area page) follows the same rules as any other: at most one per session, a yes before any change, and applied through `personalize` (`dashboard.sidebar` in the manifest, `pages:` and a page file in the area). Never suggest or write the owner's local Settings: a page hidden on one computer is theirs to choose, and you may only say that Settings has it.
- If the improvement needs a bigger redesign, hand it to `personalize` and say that is what you are doing.
