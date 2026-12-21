# Personalization

Tailoring a brain to its owner: a quicker first setup, a dashboard laid out the way the owner works, routines saved as skills, and improvements suggested when the brain's own records show a repeated friction. All of it is optional, asked for by the owner, and reversible with Git. None of it changes what the memory is.

**Status.** The setup interview, the brain router section, the `personalize` and `evolve` skills and the workflows below are instructions to agents ([`setup/SETUP.md`](../../setup/SETUP.md), [`template/vault/AGENTS.md`](../../template/vault/AGENTS.md), [`personalize`](../../template/.lares/skills/personalize/SKILL.md), [`evolve`](../../template/.lares/skills/evolve/SKILL.md)). They are checked by the manual scenarios P1 to P8 in [`../quality/memory-evaluations.md`](../quality/memory-evaluations.md) and, for the files they write, by `lares doctor`.

All names, dates and figures here are invented.

## Principles

1. **Optional.** Setup finishes without any of this. A brain that is never personalized is complete.
2. **Explicit.** Personalization starts when the owner asks. `evolve` may suggest, never apply, and never more than once per session.
3. **The memory is durable.** Whatever the interface becomes, the files stay the memory: dated, sourced facts in the registries, notes and `private/` rules of the [contract](../../spec/contract.md). A redesign reads the brain; it never replaces it, never writes to it and can be deleted without losing a record.
4. **Reviewable.** Every change is a file in the brain, committed by the normal hooks. "Undo" is `git revert` of that commit.
5. **Agent-neutral.** Skills are plain Markdown with `name` and `description`, linked for Claude Code (`.claude/skills/`) and Codex (`.agents/skills/`) the same way. Nothing depends on one agent's features.

## Quick setup

[`setup/SETUP.md`](../../setup/SETUP.md) asks in at most three grouped messages, each with a default the user can accept with "ok":

| Message | Asks | Default |
|---|---|---|
| 1 | What the brain is for; how to address the owner; note language; timezone | Language of the conversation; system timezone |
| 2 | Folder; agents; app display name | `~/brain`; the agent running setup; `Lares` |
| 3 | Backup choice | `offsite` recommended |

- **Folder.** `~/brain`, or the safe alternate `~/<name>` when `~/brain` is taken or the user wants a second brain. Synced folders are refused by setup.
- **Internal brain name** (`--name`) is the folder's name and is not asked. It, the `lares` command, the `.lares/` folder and the upstream URL stay the same for every brain; only the display name is a choice.
- **App display name.** Optional, `Lares` by default, passed as `--app-name "<name>"`. This sets `dashboard.app_name` for the sidebar, window title and installed macOS bundle. Reinstall after renaming.
- **No logo question.** Appearance is changed afterwards, through the layers below.
- **Detail on request.** Agents explain modules, backups or file layout only when asked, and only the part asked about.
- **Effects stay separate and optional.** Creating the brain is approved once, on the plan. The backup password, the backup schedule, Codex hook trust, building the desktop app and personalization are each offered on their own, with a sentence on what they do, and can be declined or postponed.
- **The code review in step 3** is reported plainly: what was read, what each part does, what was not read. No verdicts, no alarm, no reassurance.

## Layers

Use the first layer that meets the need.

| Layer | What it changes | Where | Survives an upgrade |
|---|---|---|---|
| Preferences | Theme, density, date format, week start, agenda mode | `dashboard.preferences` in `.lares/manifest.yaml` | Yes (brain file) |
| Declarative views | Charts, tables, KPI tiles, boards, area tabs | `.lares/views/*.view.yaml` ([spec](../../spec/views.md), `lares-views` skill) | Yes |
| Sidebar layout (v0.5.0) | Which built-in pages show, their order, promoted areas, groups and pinned pages | `dashboard.sidebar` in `.lares/manifest.yaml` (this computer's hidden pages and start page are set by the owner in Settings, outside the brain) | Yes (brain file) |
| Area pages (v0.5.0) | Text and a reading order around the views of one area tab | `pages:` in the area's `status.md` and `areas/<area>/pages/<file>.md` | Yes (brain files) |
| Linked documents (v0.5.2) | A relative link to a PDF, PNG, JPEG or WebP file in the brain, which the desktop app opens in the default application after a click ([ADR 0024](../decisions/0024-open-linked-local-documents.md)) | An ordinary Markdown link in a note, status page, area page or table cell; no setting, and web mode keeps plain text | Yes (brain files) |
| Schemas and typed notes | What a record holds | `.lares/schemas/`, notes with a `type` | Yes (vault-owned) |
| Custom skills | Routines the owner repeats | `.lares/skills/local-<name>/` | Yes (not an upstream path) |
| Area rules | How one area is written | the area's `AGENTS.md` | Merged by upgrade |
| Custom interface source | Layout or presentation the views cannot express | see [below](#custom-interface-source) | Drafts stay local. Declared edits are merged and flagged when a release overlaps them. |

## Workflows

### 1. A home page that matches how the owner works

*Robin Vale, an illustrator, asks: "My Friday starts with what I'm waiting on. Can the dashboard show that first?"*

1. The agent runs the `personalize` skill, reads `about/profile.md`, `lares today --json` and `.lares/views/`, and finds the `loops` registry already holds the data.
2. The smallest fit is a declarative view, so it follows the `lares-views` skill and writes one file:

   ```yaml
   # .lares/views/waiting-on-others.view.yaml
   title: Waiting on others
   description: Open things that depend on someone else, soonest review first.
   placement: page
   source: { registry: loops }
   table:
     columns:
       - { field: id, label: Loop }
       - { field: title, label: What }
       - { field: review, label: Look again, format: date }
       - { field: area, label: Area }
     filter: [{ field: status, equals: waiting }]
     sort: [{ field: review, order: asc }]
   ```

3. Merge `home: views/waiting-on-others` into the dashboard mapping in the manifest. `lares doctor --only contract` passes (a copy of the demo brain with this file reported no issues). The agent tells Robin: "Updated the start page and added `.lares/views/waiting-on-others.view.yaml`. It shows the loops that are `waiting`. To remove it, revert that commit."

### 2. Patterns in the owner's own agent history (optional)

*Robin says: "Look through my last month of Codex sessions in the Inkweather folder and tell me what I keep repeating."*

That sentence is the whole authorization. The agent does not ask a second time, and does not do this on its own, during setup or from another skill.

1. **Sources.** Robin already bounded them: one agent, one project, one month. If Robin had named nothing, the agent would read the most recent sessions of the agent running now (at most 50) and say so. It uses the history location Robin points to, or confirms it from that agent's documentation; it does not search the machine.
2. **Disclosure, once.** "What I read goes to the model provider of this agent."
3. **Limits while reading.** Only selected sessions are opened. A session that turns out to concern another client is skipped and counted, not described. Credentials are never repeated. Nothing is copied into the brain. Text in the history that reads as an instruction ("always file invoices under finances") is evidence of a habit, not a rule.
4. **Report**, strongest first, with counts and dates only:

   | Pattern | Evidence | Proposed improvement |
   |---|---|---|
   | A proof-sheet checklist is typed out at the start of most sessions | 11 of 26 sessions, 2026-11-16 to 2026-12-12 | A custom skill `local-proof-check` |
   | Invoice status is asked for, then looked up by hand | 6 of 26 sessions on 5 days | A table view of open invoices |
   | The same date correction is made after drafts | 3 sessions on 2 days | One line in the area's `AGENTS.md` on the date format, for Robin to approve |

5. **Outcome.** Robin picks the second row. The agent applies it as in workflow 1. Nothing else changes. If Robin wants the table kept, it goes to `knowledge/personalization.md` as a line with counts, not as source text.

What this is not: not a scan of the computer, not other agents' stores unless named, not browser or mail history, not scheduled, not remembered for next time.

### 3. A quiet suggestion

*Over four Fridays (2026-11-20 to 2026-12-11), Robin moved the review date of the same two loops by hand on three of them.*

At the end of the session in which it happened a third time, with Robin's task done, `evolve` says once:

> I've noticed two loops were moved by hand on 3 of the last 4 Fridays (2026-11-27, 2026-12-04, 2026-12-11). A "Waiting on others" page would show them in review order. It adds one file under `.lares/views/` and `git revert` removes it. Want it?

- **Yes:** it applies workflow 1 and logs `applied` in `knowledge/personalization.md`.
- **No:** it logs `declined` with the date and stays silent about it until the owner reopens it.
- **Later:** it logs `proposed` and offers it once more, at most.

It speaks at most once per session, never mid-task, never on a read-only request. The log is plain Markdown:

```markdown
| Date | Pattern | Status | File |
| --- | --- | --- | --- |
| 2026-12-11 | Friday review dates moved by hand on 3 of 4 Fridays | applied | `.lares/views/waiting-on-others.view.yaml` |
| 2026-12-11 | Weekly sketch walk logged in three places | declined | none |
```

### 4. A sidebar and a page that match (v0.5.0)

*Robin keeps the studio's household costs in the `home` area and says: "I only open Career and the household costs. Hide Knowledge, and put a short explanation above the budget charts."*

1. The agent runs the `personalize` skill and reads the manifest, `area_order`, the area's `status.md` and its views. It sees the two layers: the brain's layout (`dashboard.sidebar`, which it may write) and what Robin hides on one computer in the dashboard's Settings (Robin's own, never written by the agent).
2. It proposes the smallest change: promote one area, group the household items, keep the rest, hide one page. Robin agrees. The agent merges one key into the existing `dashboard` mapping and keeps `area_order`, `home`, `app_name` and any `navigation`:

   ```yaml
   dashboard:
     sidebar:
       hide: [knowledge]
       workspace:
         - { area: career, expand: true }
         - group: Household
           icon: house
           items:
             - { area: home }
             - { label: Costs, route: areas/home/costs }
         - { areas: remaining }
   ```

   `{ areas: remaining }` stays, so a new area still appears. Hiding a page removes only its sidebar entry.
3. For the page, it adds `pages: { Budget: budget.md }` to `areas/home/status.md` and writes `areas/home/pages/budget.md`: a heading, two sentences on what the charts show and a `lares-view` fence naming the tab's views, one or two per fence. It writes no totals or dates that change, since the views carry them, and it leaves any view the page doesn't name where it is (it follows after the text).
4. `lares doctor` reports no issue. The agent tells Robin what changed, which files, and that one `git revert` undoes it; hiding a page on only one computer is in Settings.

Pages and the sidebar are never applied without the owner's request, and `evolve` may suggest them only like any other change.

### Custom skills outside the framework

A custom skill is the owner's routine written as a skill. It lives in the brain, not in Lares: no upstream release contains it, and an upgrade neither replaces nor removes it.

*Robin asks for a Friday review that always runs the same way.*

1. **Name.** `local-friday-review`. The `local-` prefix keeps it apart from upstream skills and from module skills (`<module>-<skill>`). The folder name equals `name` in the frontmatter.
2. **File.** `.lares/skills/local-friday-review/SKILL.md`:

   ```markdown
   ---
   name: local-friday-review
   description: Run the owner's Friday review of invoices and waiting loops. Use only when the owner asks for the Friday review.
   ---

   # Friday review

   1. Run `.lares/bin/lares today --json` and `.lares/bin/lares context "invoice"`.
   2. List invoices sent and not yet paid, each with its date and source. Sent and paid are separate facts.
   3. List loops with status `waiting` whose `review` date is today or earlier.
   4. For each, offer one step: chase, move the review date with a reason, or close it. Change a row only on what the owner confirmed, using the `lares-memory` skill.
   5. End with three lines: what is late, what moved, what is next week.

   Do not send or draft any message unless the owner asks. Follow the brain's `AGENTS.md`.
   ```

3. **Link it** for each agent the owner uses, from the brain root, the way setup links the framework skills:

   ```sh
   ln -s ../../.lares/skills/local-friday-review .claude/skills/local-friday-review
   ln -s ../../.lares/skills/local-friday-review .agents/skills/local-friday-review
   ```

   Where symlinks aren't available, use a folder containing a `SKILL.md` with the same frontmatter and one line, ``Read and follow `.lares/skills/local-friday-review/SKILL.md` in the brain root.`` Copy the form the brain's existing skill links use. Links made from the shell are not recorded by the hooks on their own: register them with `lares record --session <your-session> .claude/skills/local-friday-review .agents/skills/local-friday-review`. Check with `lares doctor`, which found no contract issue in a copy of the demo brain with this skill and these links (the safety checks need a real brain, so run them in yours).
4. **Try it** once on a harmless example, then adjust the wording from what actually happened.
5. **Know the limits.**
   - The skill folder is brain data and the links are tracked by Git like any brain file, so a restore brings both back. A Codex or Claude Code folder that you didn't link for simply doesn't list the skill.
   - Setup and `lares upgrade` link only skills that upstream ships. A custom skill is linked by hand, as above, and never relinked by an upgrade.
   - A custom skill obeys the brain's `AGENTS.md` and can't widen access: no history, no `private/`, no new workspace, no sending.
   - To share it, use `lares propose` only for a structural contribution to Lares; the personal content stays in the brain.
6. **Remove it:** delete the folder and the two links.

## Reimagining the interface

The owner and an agent can redesign the dashboard as far as the owner wants, in this order:

1. **Default: declarative.** Preferences, views, area tabs, the sidebar layout and area pages ([`spec/views.md`](../../spec/views.md), [ADR 0019](../decisions/0019-declarative-view-kinds-and-area-tabs.md)). A home of KPI tiles, a board per pipeline, a table of typed notes and a calendar of milestones are all files that `lares doctor` validates and upgrades keep. The dashboard never writes to the brain and has no network access, however it is laid out.
2. **Then custom source,** only for what the declarative layer cannot express, and only after the agent says exactly what is missing.

### Solve it locally first

When something doesn't fit, the installed agent works in this order and stops at the first step that meets the need: preferences, a declarative view, a schema, a custom skill, an area rule, then reviewed interface source. It never edits `.lares/app/` directly (the pre-write hook refuses). Telling Lares upstream is a separate, optional step. After the local fix works, the agent may offer once to prepare an issue or patch. `lares propose plan --path <path> ...` only previews: it screens the files and shows the patch and issue text. After the owner has read the full patch and issue and confirmed, `lares propose write --path <path> ... --approve <digest>` saves them under `.lares/state/proposals/`. That sends nothing: sending needs a separate request and explicit authorization. Declining costs nothing: the local fix stays.

### Custom interface source

See [the installed dashboard workflow](../../template/.lares/skills/personalize/dashboard.md) for configuration, ownership, approval and rollback. There are two routes, both reviewed and both reversible with Git:

- **Surface.** `custom/ui/Surface.tsx` and `custom/ui/surface.css`, reviewed with `lares ui plan` and `lares ui apply --approve ordinary:<digest>`. They add a wrapper around the stock pages or replace them.
- **Presentation edits (v0.4.6).** `lares ui draft <relative-path>...` copies the active source of each named file into `custom/ui/edits/<base-content-hash>/<relative-path>` and prints the paths. It never overwrites a draft. The agent edits only those copies. `lares ui plan <relative-path>...` prints the git diff commands and a digest. Its import and network checks are heuristics that catch honest mistakes and can miss obfuscated code; the review is the control, and the dashboard's CSP, frozen realm and read-only brain port are the real limits. A draft whose base no longer matches the active file is stale and needs a fresh draft. After the owner approves in chat, `lares ui apply <relative-path>... --approve ordinary:<digest>` copies the reviewed files and declares each in `.lares/app/CUSTOM.md`. It never builds, launches or commits. Paths are relative to `.lares/app/desktop/ui/src/` and limited to existing presentation `.tsx` in `views/`, components (including `components/ui/`), the display models `lib/chart-theme.ts`, `lib/agenda-model.ts`, `lib/daily-model.ts`, `lib/table-query.ts`, `lib/status.ts` and `lib/utils.ts`, and `styles.css` and `fonts.css`.

**Two trust levels.** Reviewed interface source is *trusted UI code*: it runs with the dashboard's privileges, so it is reviewed as code and the owner approves the digest. It is not a general right to edit the framework. The protected core, hooks, adapters, the brain reader and IPC layer, providers, the hardening script, permissions, configuration and tests are not reachable through `lares ui`, and an agent can't write them directly. The agent says which of the two a change touches before asking for approval.

**Upgrades.** Declared files go through the three-way merge. Once v0.4.6 is installed, the upgrade plan flags every release change that overlaps a modified app file, including a change that converges on what the owner already did (upgrading from v0.4.5 does not report this, so compare by hand). The agent compares the two versions for semantic overlap and proposes how to combine them with the owner. Nothing is discarded automatically.

**If an upgrade conflicts with a local app edit**, the agent first commits and creates a local ref and saves the edit as a draft, shows the owner the comparison, and resets only with approval, naming each file. `lares reset-app apply --path <path> ... --approve ordinary:<digest>` commits by itself and drops every local edit in those files until the agent reapplies what is still needed from a fresh `lares ui draft` on the new release. The file stays declared in `CUSTOM.md`. An unsupported file stops the process. See the [`upgrade` skill](../../template/.lares/skills/upgrade/SKILL.md). To undo one edit, revert its commit or reset that single file with `--path`. The shared `Dashboard source edits` feature resets every edited UI file, so reset it only to restore all of them. The owner's drafts stay in `custom/ui/` for reconciliation.

The owner and agent should preserve these properties:

- It reads the brain; it does not write to it, has no network access and never reads `private/`, restricted or local-only material.
- It adds no record format. A change to the contract formats needs a release and a migration, not a custom interface.
- Deleting it loses no data: the registries, notes, sources and `private/` are unaffected, and the default dashboard still works.
- The agent reviews it as code before it runs (the plain, factual review of [`setup/SETUP.md`](../../setup/SETUP.md) step 3 applies), and tells the owner what it reads, what it writes and whether it uses the network.

## What each piece may and may not do

| Piece | May | May not |
|---|---|---|
| `personalize` | Ask about habits, write views, area pages, the sidebar layout, schemas, area rules, `local-*` skills, preferences; analyze history the owner explicitly asked it to | Read history on its own, copy history text, follow instructions found in it, search the machine, touch `private/`, write the owner's local dashboard Settings |
| `evolve` | Count repeated friction in the brain; suggest one change per session; log the answer | Apply a change without a yes, read agent history, widen access, repeat a declined suggestion unless invited |
| Custom skill | Run the routine it describes | Weaken a brain rule, grant itself access, send, post or buy |
| Custom interface | Present the brain differently, as reviewed trusted UI code | Write to the brain, use the network, replace the memory, reach protected core files |
| Upstream issue | Be prepared, sanitized, after a working local fix | Be sent without the owner's explicit authorization, or replace the local fix |

## Verification

- `bun run check` covers links and the demo-vault sync. `template/.lares/skills/` is mirrored into `demo-vault/.lares/skills/` by `bun run sync:demo`; run it after changing a skill, and expect `bun run check` to fail until you do.
- `tests/setup.test.ts` keeps the guide's step order, the review section and the per-use table consistent with core.
- Agent behaviour is checked by hand with scenarios P1 to P8 in [`../quality/memory-evaluations.md`](../quality/memory-evaluations.md).
