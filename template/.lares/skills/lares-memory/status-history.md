# Area status and history

The rule: **`status.md` is rewritten; `history.md` is appended.** The working tree says where an area stands today, and Git and `history.md` say how it got there. Every example below is invented.

## `areas/<area>/status.md`: the current state

It answers "where does this stand now?" in one read. When something changes, **rewrite the line in place**. Do not add a dated bullet under it, and do not leave the old claim beside the new one with a note such as "superseded below" or a `~~strikethrough~~`. A reader who finds two versions has to work out which one won.

- Put in it: what the area is, who owns what, the decisions in force (below), where things stand, the questions that are still open, and a file map. Remove a question when it is answered, and an old snapshot when it stops being true.
- Keep the frontmatter as it is (`type`, `area`, `summary`, `icon`, `color`, `tabs`, `pages`, `view_order`, `goal`, milestone fields). Set `updated` to the date the current state was last written or confirmed. A dated entry added only to `history.md` that changes nothing about the present leaves it alone.
- Keep it short enough to read in one go. About 150 lines is a good ceiling for an agent's habit, not a rule: Doctor never judges size alone.
- A fact still needs its absolute date and its source, and its certainty (confirmed, reported, unconfirmed) when it is not settled. Where a line would be a dated event, the date belongs in `history.md`; where the line states a present fact, write "since 2026-11-20" in the line.

### Decisions in force

A short table makes "what do we do now, and was it always so?" a single read, as an index of decisions does for a code repository:

```markdown
## Decisions in force

| Topic | Now | Since | Replaced |
|---|---|---|---|
| Beds | Raised cedar beds | 2026-11-20 (D-004) | Ground beds (2026-11-02) |
| Water | Drip line | 2026-11-24 (D-006) | Hand watering |
```

- One row per topic. A new choice **changes the row** and names what it replaced in `Replaced`. The old wording then lives in `history.md` (and, for a decision, in its `decisions.md` row, which is never deleted; see "Decisions" in the `lares-memory` skill).
- When `decisions.md` already has the reason, cite the ID (`D-004`) instead of repeating the reason. The table holds the answer, the registry holds the why.
- Doctor does not count the rows of a table as dated entries, so a long table of decisions never raises the hint.

## `areas/<area>/history.md`: the optional dated log

Create it when there is dated history worth keeping that the current state should not carry. An area that never accumulates any needs no file.

- **Append only**, newest at the bottom or the top (pick one and keep it). One entry per event: the absolute date, what changed or happened, why when it matters, and the source. Never rewrite an entry. Correct a wrong one with a new, dated entry that says what it corrects.
- Start it with a line that says what it is: how the area got here, not where it stands. Link the status note, and link `history.md` from the status note's file map.
- It is an ordinary note of the area: same privacy and audience rules, same `sources/` immutability, nothing from `private/` or restricted material.
- Search ranks the current state above it on a tie and still finds it. Ask for history by name (`lares context "garden history"` or a date) when the dated past is what you need.

## Do not log twice

Record a fact once, where its owner file is, and link to it:

| The event is… | Its record | In `status.md` | In `history.md` |
|---|---|---|---|
| A choice and its reason | a `decisions.md` row | the "Decisions in force" row, with its ID | one dated line and the ID, only if it adds context |
| Something to chase | a `loops.md` row | an open question that cites `L-012` | nothing, unless the outcome matters later |
| A dated action | a `reminders.md` row | nothing, or a link | nothing |
| A meeting, message or milestone | none of the above | only what it changed in the present | the dated entry, with its source |
| A lasting lesson | `knowledge/` | nothing | at most a link |

A meeting that confirms the present state moves `updated`; a meeting that changes it rewrites the line and also adds its dated entry to `history.md`. Do not paste the same entry into `knowledge/`, the status note and the history.

## When Doctor says "reads like a log"

`status.accumulated-history` is a **warning**, so `lares doctor` still exits 0. It appears when a status note has at least 20 dated entries, or at least 4 together with a very long page (200 non-empty lines) or three lines struck through or marked superseded. It never fires for size alone, for a table of dates, for dates in code or comments, or for one cancelled item. It names counts and one line number, never the note's text, and **nothing is moved for the owner**.

- On a read-only request, only report it.
- Otherwise offer once to review that area with the owner. Do not split on your own initiative: it is a larger edit than the task that surfaced it.
- If the owner agrees, follow the procedure below. The hint disappears when the dated entries are in `history.md`. A note that is fine as it is can stay as it is.

## Splitting an existing note (only when the owner asks)

There is no command and no automatic migration. An agent does it with the owner, one area at a time, and the original stays recoverable in Git.

1. **Plan before writing.** A request to look or plan authorizes no writes. Start from a clean working tree with the last state committed. Read the note, count its dated entries and old snapshots by heading and line, and list every other file that links to it or to one of its headings (notes, area pages, registry `source` cells, decisions). Tell the owner what you would keep, what you would move and which links would change.
2. **Draft the new current state** in the new `status.md`, from the newest dated entries. Verify each current claim against its newest source. Anything you cannot confirm stays marked unconfirmed, or becomes an open question. Add the decisions-in-force table. Never invent a fact to make it tidy.
3. **Move, don't rewrite.** Create `history.md` and move the dated entries, old snapshots and superseded text into it **verbatim**, in their order, with their dates, sources, headings and strikethrough. Do not summarize them. Do not copy anything from `private/`, restricted or `sources/` files.
4. **Check nothing was lost.** Every non-empty line of the old note must appear in the new `status.md` or in `history.md`. Compare the old version from Git with the two new files (for example, sorted unique non-empty lines of `git show HEAD:areas/<area>/status.md`, minus those of the two new files, must come out empty) and show the owner any difference.
5. **Keep links working.** Repoint a link that pointed to a moved entry at `history.md`, or keep the heading it used in `history.md`. Keep the headings other pages link to in whichever file still holds them. Do not leave a link that resolves to nothing.
6. **Keep the frontmatter and `updated` honest** (see above).
7. **Verify and hand over.** Run `lares doctor` (the hint should be gone and nothing new reported), look up one current fact and one dated fact with `lares context` (the current one cites the status note, the dated one cites `history.md`), register your shell edits with `lares record --session <your-session> <paths>`, and show the diff. The owner decides; one `git revert` undoes the split.

The fuller walk-through, with a worked fictional example, is in the Lares repository: `docs/operations/status-history.md`.
