# Area status and history

How an area keeps its current state and its dated past apart, and how an agent and an owner split a note that has grown into a log. The rules are plain-file conventions in the vault. There is no new required field, command or schema, and Lares never rewrites a note.

**Status.** Implemented in v0.5.3: the guidance for agents ([`status-history.md`](../../template/.lares/skills/lares-memory/status-history.md) beside the `lares-memory` skill, the vault router, and the `personalize`, `adopt`, `evolve` and `lares-doctor` skills), the nonblocking `status.accumulated-history` hint in `lares doctor` ([`status-history.ts`](../../template/.lares/app/core/src/status-history.ts)) and a small ranking nudge in `lares context` ([`context.ts`](../../template/.lares/app/core/src/context.ts)). Checked by [`status-history.test.ts`](../../template/.lares/app/core/test/status-history.test.ts), the "current status and area history" tests in [`context.test.ts`](../../template/.lares/app/core/test/context.test.ts) and [`cli/test/status-history.test.ts`](../../template/.lares/app/cli/test/status-history.test.ts). All names, dates and figures here are invented.

## The problem

`areas/<area>/status.md` is meant to be the quick "where does this stand?". Agents that follow the memory rules save dated facts with a source, and with nowhere else to put them, the dated facts land in the status note. Replaced plans stay in place with a "superseded below" remark, answered questions stay open, and old snapshots stay written as if current. The file becomes the most expensive and least reliable one to read: an agent has to find the newest entry, follow notes that point forward and decide which statement won. Git already keeps every earlier version of a file, so the working tree can say only what is true now.

## The rules

1. **`status.md` is rewritten, `history.md` is appended.** The status note holds the current state and nothing else. When something changes, the line is rewritten in place. A dated change worth keeping is added to the area's optional sibling `areas/<area>/history.md`, which is append-only.
2. **Decisions in force.** A short table of Topic, Now, Since and Replaced answers "what do we do now, and was it always so?". A new choice changes the row and names what it replaced. The reason lives in the `decisions.md` row, which is kept, and the table cites its ID.
3. **No duplicate logs.** A fact is recorded once, in its own file, and linked: a decision in `decisions.md`, a chase in `loops.md`, a dated action in `reminders.md`. The status note and the history do not repeat them.
4. **Everything else still holds.** Each fact keeps its absolute date and its source, links keep resolving, the privacy rules are unchanged (`private/` and restricted material never move into either file) and `sources/` stays immutable. `updated` is the date the current state was last written or confirmed, so a note that only gained history keeps its old date.
5. **No automatic migration.** Nothing moves an existing note. Upgrading to v0.5.3 changes no content. A split happens only when the owner asks, with an agent, one area at a time.
6. **A hint, never a gate.** `lares doctor` may warn that a status note reads like a log. It exits 0 (warnings do not fail it or a commit), names counts and a line number but never the note's text, and moves nothing.

An owner-approved area `AGENTS.md` may restate rule 1 or set its own layout. It cannot weaken a date, source or privacy rule.

## What the hint counts

`status.accumulated-history` is a warning for `areas/<area>/status.md` only. Outside the frontmatter, fenced code, HTML comments and tables, it counts:

- **Dated entries:** a list item, line or heading that starts with an ISO date (`2026-12-09: …`, `- **2026-12-09** …`), or a heading that contains one (`## Team (2026-11-25)`). A date in the middle of a sentence is not an entry, and neither is an impossible date.
- **Marked lines:** lines with a `~~struck~~` span or the word "superseded".
- **Lines:** non-empty lines.

It appears at **20 or more dated entries**, or at **4 or more together with 200 lines or 3 marked lines**. Size alone, strikethrough alone, one cancelled item, a long table of dates (the decisions-in-force table) and dated lines in fenced examples never raise it. The message points to the area's `history.md` and to `.lares/skills/lares-memory/status-history.md`. Long dated catalogs can also trigger the hint. Leave them intact when they accurately describe the current state.

## Search

`lares context` ranks by how well a record matches, never by date. Two small nudges keep the current state ahead of the dated past on a tie: an area's `status.md` gains 2 points (as before) and an area's own `areas/<area>/history.md` gives up 6 unless the query contains the word `history`. They only reorder. The same records remain eligible before the result limit is applied, a clearly better match in history still comes first, and a query that names the history (`garden history`) or a date finds it. Other files called `history.md`, registry rows and dataset rows are not nudged.

## Splitting an existing note with an agent

Use this when the owner has a status note that reads like a log and asks for it to be fixed. It is a reviewed edit like any other, not part of an upgrade.

### 0. Prepare

- The owner asks for it in this chat. A request to look or plan authorizes no writes.
- Start from a clean working tree with the last state committed, so one `git revert` undoes the split. Check `git status` before and after.
- Work on one area. Do not batch several areas, and do not touch `private/`, `sources/`, registries or other areas' notes while you do it.

### 1. Plan, read only

- Count the dated entries, old snapshots and sections of the note and list the headings with their line numbers.
- Find every file that links to the note or to one of its headings: other notes, `pages:` area pages, registry `source` cells, decisions, views. Write down the links that would change.
- Tell the owner what stays in the status note, what moves and which links change. Anything private or restricted that you find stays where it is and is not quoted in your plan.

### 2. Draft the current state

Write the new `status.md` from the newest dated entries.

- Keep the frontmatter keys as they are (`type`, `area`, `summary`, `icon`, `color`, `tabs`, `pages`, `view_order`, `goal` and milestone fields).
- Add a "Decisions in force" table, the owners and the people, where things stand, the questions that are still open and a map of the area's files.
- Check each current claim against its newest source. A claim you cannot confirm stays marked unconfirmed or becomes an open question. Do not invent anything to make the page tidy.
- Set `updated` to the day the new state is confirmed.

### 3. Move, don't rewrite

Create `history.md`. Start it with one line saying it explains how the area got here and not where it stands, with a link to the status note. Move the dated entries, old snapshots and replaced text into it **verbatim** and in their order, keeping their dates, sources, headings and strikethrough. Do not summarize or correct them. If an entry is wrong, append a new dated entry that says so.

### 4. Check that nothing was lost

Compare the old note, from Git, with the two new files. Every non-empty line of the old note must appear in the new `status.md` or in `history.md`. A mechanical check is enough, for example the sorted unique non-empty lines of `git show HEAD:areas/<area>/status.md` minus those of the two new files, which must come out empty. Show the owner any difference, and the count of lines each file ended with.

### 5. Keep the links

Repoint a link that pointed at a moved entry to `history.md`, or keep the heading it used in `history.md`. Keep the section titles that other pages link to. A relative link in an area page resolves from the page's own folder (`../history.md`). The goal is no link that resolves to nothing.

### 6. Verify and hand over

- `lares doctor` reports nothing new, and the `status.accumulated-history` hint is gone (or the owner decides to keep the note as it is).
- `lares context "<a current fact>"` cites the status note first and `lares context "<a dated fact>"` cites `history.md`.
- Register shell edits with `lares record --session <your-session> <paths>`, show the diff and let the owner decide. The commit goes through the normal hooks.

### Worked example (fictional)

`areas/garden/status.md` is 410 lines. It has a "Channel and next steps" section with 120 dated bullets, two plans for the greenhouse (one marked "superseded by the 2026-12-09 plan below"), an open question about the water supply that was answered on 2026-11-24, and a "Team (2026-11-25)" snapshot.

After the split, `status.md` has about 70 lines: what the garden is, who owns what, a table with six rows (Beds: raised cedar since 2026-11-20 (D-004), replacing ground beds; Water: drip line since 2026-11-24 (D-006), replacing hand watering; and so on), where things stand, two open questions (L-012 and L-015) and a file map with a link to `history.md`. `history.md` has the 120 dated bullets, both greenhouse plans and the old team snapshot, untouched. `lares doctor` no longer shows the hint, `lares context "drip line"` cites the status note and `lares context "ground beds"` cites `history.md`.

## What Lares does not do

- It does not move, delete or rewrite a note, in the dashboard, the hook or the upgrade.
- It does not add a required field, a schema, a registry or a dependency, and it does not decide for the owner which entries are worth keeping.
- It does not look at the meaning of a note. The hint counts what is on the page, so a log written without dates is not found, and a note with many dated entries that is nevertheless current can be left as it is.

See also: [`../../spec/contract.md`](../../spec/contract.md#status-and-history-v053), [`../architecture/core-cli-hooks.md`](../architecture/core-cli-hooks.md#retrieval-and-handoff) and [`personalization.md`](personalization.md).
