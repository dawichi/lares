# Dashboard Views

**Status:** Implemented in LARES-042 (charts), LARES-064 (tables, stat tiles, boards and area tabs, [ADR 0019](../docs/decisions/0019-declarative-view-kinds-and-area-tabs.md)) v0.3.0 (typed notes as a source) and v0.6.0 (the `per-month` aggregate, tile tones and headline, up to eight tiles, a view badge, and the health of registry sources). Format schema: [`template/.lares/schemas/framework/view.schema.json`](../template/.lares/schemas/framework/view.schema.json). Rendering follows [`ui.md`](ui.md). Agents follow the `lares-views` skill (`.lares/skills/lares-views/SKILL.md`), whose format and chart guide come from core (`core/src/view-guide.ts`) and are included in every view prompt.

A view is a file, not code. "Show games by status" is `.lares/views/games-by-status.view.yaml`:

```yaml
title: Games by status
description: Count of games in the media log, by status.   # optional
placement: page                # its own page under Views; or  placement: { area: media-log, tab: Backlog }
size: normal                   # optional for charts, use wide to span an area row
source:
  dataset: media-log.games     # or  registry: loops,  or  notes: { type: ticket }
chart:                         # a Vega-Lite spec without data
  mark: bar
  encoding:
    x: { field: status, type: nominal, sort: [backlog, playing, finished, dropped], title: null }
    y: { aggregate: count, type: quantitative, title: Games }
```

**Badge (v0.6.0).** Any view may set `badge`, a short plain-text label shown beside its title, such as `Hatchback` or `Since 2025`:

```yaml
title: Hatchback running costs
badge: Hatchback
```

It is 1 to 32 characters on one line, with no control characters and no space at either end; anything else is a `view.invalid` error. It is text, never markup or a link. Use it for a name or a scope, not for a figure that changes.

## View kinds

A view has exactly one of `chart`, `table`, `stat` or `board`.

**Table:** rows to read and check, with formatted columns; rows open a detail sheet (their fields, reference, Git history and a "Tell me more" prompt).

```yaml
table:
  columns:
    - { field: date, format: date }
    - { field: description, label: What }
    - { field: amount_eur, label: Amount, format: money, currency: EUR }
  filter: [{ field: kind, in: [fuel, maintenance] }]
  sort: [{ field: date, order: desc }]
  group: kind          # optional: a heading per value
  limit: 50            # optional
```

Formats: `text`, `number`, `integer`, `money` (with `currency`, ISO code), `date` (the Date format setting), `percent`. Without a format, a `_eur`/`_usd`/`_gbp` field is money, a date field is a date and a number field is a number.

**Stat:** one to eight KPI tiles (v0.6.0; six before).

```yaml
stat:
  period: { field: date, unit: month, anchor: latest }   # optional; anchor: today (default) or latest
  tiles:
    - { label: Spent, aggregate: sum, field: amount_eur, format: money, currency: EUR, compare: previous }
    - { label: Fill-ups, aggregate: count, filter: [{ field: kind, equals: fuel }] }
    - { label: Odometer, aggregate: latest, field: odometer_km, by: date, period: all }
    - { label: Per month, aggregate: per-month, field: amount_eur, since: 2026-01-01, until: latest, format: money, currency: EUR, headline: true, tone: chart-1 }
```

Aggregates: `count` (rows, or rows with a value when `field` is given), `sum`, `average`, `min`, `max`, `latest` (the value of the latest row by `by`, or by the period field) and `per-month` (below). With a `period`, a tile counts the current period (the one holding today, or with `anchor: latest` the latest one with rows up to today) unless it says `period: all`; `compare: previous` adds the change against the period before.

**`per-month` (v0.6.0)** is a monthly rate: the total of `field` divided by the number of calendar months in a range.

- **Rows.** `field` is the number to add up and `by` the date field that places a row in a month (without `by`, the stat's `period` field; a datetime counts by its calendar date). A row is counted when the tile's `filter` keeps it, `field` holds a number and `by` holds a date or datetime between `since` and today. A row dated after today is never counted, whatever `until` says.
- **Range.** It starts on `since`: an ISO date (`2026-01-01`, a real calendar date, inclusive, and it starts the range even before the first row), or `first` (the default), the date of the first counted row. It ends on `until`: `today` (the default, inclusive) or `latest`, the date of the latest counted row. The stat's `period.anchor` doesn't apply.
- **Months.** The count is the calendar months from the month of the first day to the month of the last, **both included**; an empty month between them and a partial month at either end count as whole months. A first row on 3 October and today the 27th of December make three months (October, November, December), however few days October has.
- **Value.** The total, refunds and other negative amounts included, divided by the months, rounded to two decimals (a net-zero range is `0`, a negative one stays negative). No value (`null`) when no row can start or end the range, `since` is after today, or today is not a valid date; a fixed `since` up to today with no rows is a real range and gives `0`.
- **Not a period tile.** It is never cut to the current period and has no previous period: `compare` and `period: current` are `view.invalid` (`period: all` is accepted). `since` and `until` are `view.invalid` on any other aggregate. Without `format`, its value keeps decimals, even from an integer field, as an average does.

`tone` (v0.6.0) gives a tile an accent: `chart-1` to `chart-6` (the chart palette tokens) or `muted`, never a hex code. `headline: true` marks the view's main tile, drawn larger beside the view's title; a view has at most one, and a second is `view.invalid`. A tone is decoration, not a status. The dashboard's layout of tiles, headline and badge is in [`ui.md`](ui.md).

**A compact comparison of a few entities** (v0.6.0) is one stat view per entity, built the same way: the same tiles with the same labels, order, formats and tones, a `filter` on the entity field in every tile, the entity as the title and `badge`. Two views sit side by side with `lares-view 2` on the area tab's page, and a table of each entity's latest rows can follow in a `lares-card` inside `lares-columns` ([Area pages](#area-pages-v050-layout-v060)). For more than two entities one bar chart (one measure) or one table row per entity is clearer. The `lares-views` skill carries a worked example.

**Board:** cards grouped by a field's values.

```yaml
board:
  group: status
  columns: [active, waiting, closed]   # optional; else the field's allowed values, else alphabetical
  title: company
  subtitle: stage
  fields: [role, date]                 # up to four
  sort: { field: date, order: desc }
```

**Filters** (tables, tiles, boards) are lists of conditions, all of which must hold: `{ field, equals }`, `{ field, not }`, `{ field, in: [...] }`, `{ field, gte }`, `{ field, lte }`, `{ field, empty: true | false }`. Dates compare as text (`YYYY-MM-DD`), numbers as numbers.

## Typed notes

A view's source may be the typed notes of one type, for work that lives as notes rather than as rows (tickets, clients, projects):

```yaml
title: Active tickets
placement: { area: work, tab: Tickets }
source:
  notes: { type: ticket, path: areas/work/ }   # path is optional: a folder of the vault
board:
  group: status
  title: title
  fields: [labels, link]
```

- **Rows.** Each note of that type under `path` (all of the vault without it) is one row: its frontmatter fields, plus `title` (the frontmatter `title`, else the file name in words) and `path`. Only frontmatter is read, never a note's body. Rows are in path order.
- **Privacy.** The rules are the ones context and search follow, from the same code: notes in `private/`, `restricted/` or `local-only/` folders, and notes whose frontmatter marks them `private`, `audience` (other than `shareable`) or `processing` (other than `standard`), are never rows, so they are not counted, grouped or searched.
- **Values.** Text, numbers and booleans as written (long text is cut at 2,000 characters). A list field stays a list (at most 50 items; a list of objects keeps the `url` of each, a list inside a list is dropped). An object with a `url` is shown as that address, only when it passes the link rule ([ADR 0020](../docs/decisions/0020-work-and-freelance-vaults-backup-choice-and-links.md)): `https`, a public host name, no credentials. Any other object, or an address that fails the rule, is left out (`null`). Field names are letters, digits, `_` and `-`; others are ignored.
- **Lists in views.** A table cell or card shows each item as a chip (a link chip for an https address, a status badge for a `status` field). `equals`, `not` and `in` filters match when any item matches, `empty` is true for an empty list, and `group` puts the row under each of its items (a card in several columns of a board, a row in several groups of a table). Stat tiles and charts see a list as its items joined with `, `.
- **Links.** A row's sheet has an Open note link and the note's history. A table with `detail: false` makes its first column a link to the note.
- **Fields.** `view.unknown-field` accepts `title`, `path` and `type`, the properties of the note type's schema (`.lares/schemas/types/<type>.schema.json`) and any frontmatter key of the rows the view reads. Dates and enums from the schema format and order values the same way as a dataset's.
- **Daily.** Notes of a type with `ticket` in its name that have a `status` are also listed in the Daily page's Tickets section and found by its lookup, like tracker rows, under the same privacy rules.
- **Chart.** A chart over notes reads the same scalar rows (lists joined).

## Area tabs

`placement: { area: car, tab: Costs }` puts a view on the car area page's Costs tab; without `tab` it is on Overview. The tabs are Overview (the status note and its untabbed views), one tab per label the area's views name, and Data when the area folder holds datasets or registries (each one as a Raw data table). An area's `status.md` may declare the order and labels:

```yaml
---
type: status
area: car
updated: 2026-11-20
summary: Fuel and other costs through November.
tabs: [Overview, Costs, Table]
---
```

A declared tab with no views stays, with an empty state; Overview and Data keep their usual places unless declared. Each tab is a route, `#/areas/car/costs`.

## Area order (v0.4.7)

`.lares/manifest.yaml` may hold `dashboard.area_order`, an optional list of area folder slugs (the folder names under `areas/`, not titles):

```yaml
dashboard:
  area_order: [car, work, media-log]
```

- Listed areas come first, in the listed order; unlisted areas follow, alphabetical by title. A slug with no area folder is skipped with a warning in `lares doctor` and the dashboard. Without the key the order is unchanged: alphabetical by title. No migration is required.
- The order applies to the sidebar's Areas list, the Areas page and the groups on the Views page. Daily's recent list stays ordered by date.
- On the **Views** page, views are grouped: first the standalone views (`placement: page`), then one group per area that has at least one view, in the same order, each with a heading that links to the area. An empty area has no group. Within a group, tabs are respected (Overview, or the position declared in `status.md` `tabs:`, including an explicit Overview, comes where the area page shows it). Every view appears in exactly one group, so every view stays reachable.
- The owner changes it by asking their agent, which merges `area_order` into the existing `dashboard` mapping and preserves the allow-list, preferences, navigation and every other key. The dashboard only reads it.

### Tab addresses (v0.6.0)

The same tab address identifies a label in navigation, page mappings and view order. The existing lowercase ASCII address stays unchanged when normalization retains all letters and digits. When a letter or digit would be lost, or the label consists only of symbols, Lares appends an underscore and eight base-36 digits derived from the normalized label to its ASCII prefix (up to 40 characters, falling back to `tab`). For example, `Идеи` and `Расходы` now have distinct addresses. Use the address shown by the dashboard when creating a link.

### View order (v0.4.7)

An area's `status.md` may list the views of a tab in the order the owner wants, with `view_order`: a mapping from a tab label to a list of view names (the file name without `.view.yaml`):

```yaml
---
type: status
area: car
tabs: [Overview, Costs]
view_order:
  Costs: [cost-by-year, cost-by-month]
---
```

- The key is a tab label and matches like the tab routes do (`Costs` and `costs` are one tab), Overview included. A view is on the tab named by its `placement`.
- Listed views come first, in the listed order. Views not listed follow, alphabetical by file name (the default order). Without `view_order`, nothing changes.
- A name that matches no view, a view placed on another tab or area, a repeat, and a tab the area doesn't have are ignored and reported as warnings by `lares doctor` (`framework.view-order-*`). The list never hides a view.
- The same order applies on the area page and in the area's group on the **Views** page. On Overview, an explicit list puts every view (stat tiles, charts, tables and boards) in one ordered grid after the status text; without a list, the stat tiles stay above the text and the other views follow it.
- The dashboard hides `view_order` from the status note's fields. It only reads it. The owner changes the order by asking their agent. When a view is added to a tab that already has a list, the agent appends its name to that list; it doesn't rename files, reset other lists or create a list nobody asked for.
- The tabs themselves are ordered by `tabs:`; `tabs:` and `view_order` are independent.

## Area pages (v0.5.0; layout v0.6.0)

An area's `status.md` may opt a tab into an approved page with `pages`: a mapping from a tab label to the name of a Markdown file in `areas/<area>/pages/`:

```yaml
---
type: status
area: car
tabs: [Overview, Costs, Budget]
pages:
  Overview: overview.md      # a custom Overview
  Budget: budget.md          # a text-only tab: no view needs to be placed on it
---
```

- **Opt-in.** Without `pages`, nothing changes. A tab without an entry keeps the layout above. Tab labels match as the tab routes do (`Budget` and `budget` are one tab) and are at most 40 characters, as everywhere (a longer label is skipped with a warning). Two entries that cannot both stand are resolved the same way: the first one is used, the other is skipped, and the warning names both tabs. That covers one tab written twice, two labels with one address (for example two labels with no letters or digits in them), and one file named by two tabs (file names compare in any letter case). A label that opens a tab the area already names another way (`tabs:` or a view's placement) uses that tab, with a warning when the labels differ by more than letter case. A label that no view or `tabs:` names still becomes a tab (after the tabs the views name, before Data), so a tab can be text only. **Data is reserved:** it is always the area's tables and takes no page (an entry for it is skipped with a warning).
- **The file** is the name of one file, `[A-Za-z0-9][A-Za-z0-9_-]*.md` (at most 64 characters before `.md`, no folder, no dot other than the extension), in `areas/<area>/pages/`. The status schema reports any other value as an error and the entry is not used. It is regular Markdown, the same as any other note: frontmatter is optional and never shown, and when it has `type:` the note is validated like any typed note. The privacy rules of context and search apply and fail closed (see **Private pages** below). The page's leading `# Title` is not shown (the area page owns the title). The dashboard reads it with the rest of the vault and never writes it.
- **Composing.** The page body is Markdown, shown as written. A fenced block whose info starts with `lares-view` places views of the same tab. Each line is a view name (the file name without `.view.yaml`), one or two per block; an optional `1` or `2` after `lares-view` sets the columns (v0.6.0: see **Width** below):

  ````markdown
  ## Running costs

  Fuel and insurance, month by month.

  ```lares-view
  car-fuel-by-month
  car-insurance
  ```

  ```lares-view 1
  car-costs-table
  ```
  ````

  - **Width.** With no number (the default) the layout is the area page's own: a normal chart takes half a row, so two share a row; a wide chart, table, stat tile or board takes the row. This is how every page before v0.6.0 reads, and it is unchanged. `2` (v0.6.0) puts the two views side by side whatever their kind, so a stat can sit beside a table; before v0.6.0 `2` was the same as no number. One column (`1`) gives every view its own row. Side by side starts at the window's large width on the page itself, and at the column's own width inside `lares-columns`; below it the views stack.
  - **Only existing views of the tab.** A block never adds, moves or hides a view: it can name only a view whose `placement` is this area and this tab (Overview for a view without `tab`). A name that matches no view, a view of another tab, area or page, a repeat, a name that is not a view-name slug, a third name, a column count other than 1 or 2, an empty block and a block that never closes are skipped, and `lares doctor` warns.
  - **No duplicates, nothing lost.** A view shows once, at its first place. The views no block names follow after the page's text, in the tab's order (file name, or `view_order`). A page with no block shows all of the tab's views after its text.
  - **Code is code.** Fenced code of any other kind is text. A `lares-view`, `lares-card` or `lares-columns` written inside it (a longer fence, a tilde fence or another language's fence) is an example, not a block: a fence closes only on a line of the same mark that is at least as long as its opening.
- **Layout (v0.6.0, opt-in).** Two more blocks arrange a page; a page that uses neither reads exactly as before.
  - **`lares-columns`** holds two columns of ordinary Markdown, split by the first line that is only `:::` (up to three spaces before it) outside fenced code. An optional width follows the info word: `1:1` (equal, the default), `1:2` or `2:1`. A column may hold text, `lares-view` blocks and `lares-card` blocks, so the outer fence uses more marks than the blocks inside it:

    `````markdown
    ````lares-columns 1:2
    ## Fuel

    Notes on fuel prices.

    :::

    ```lares-card
    car-fuel-summary
    car-fuel-log
    ```
    ````
    `````

    The columns sit side by side when the page's container is wide enough (a container query, so a narrow window or pane stacks them too) and stack otherwise. The reading order is the page's: the first column, then the second, for a screen reader and the keyboard at every width. Columns do not nest: a `lares-columns` inside a column is text. Nothing else is read from a column: no HTML, style or script is added, and the Markdown is shown as every page's is.
  - **`lares-card`** names one stat view and then one table view, one per line: one card, headed by the stat's title, with its tiles first and the table as a second section under its own title. It may stand on the page or in a column. It follows the rules of `lares-view`: only views of the tab, each once, and a name it cannot place is skipped. A card that names one view, or a table then a stat, or any other kinds, shows the views it could place as plain views at that place, so no view is lost.
  - **Fallbacks.** A `lares-columns` block with no `:::` line shows its content as one column; a second `:::` is text in the second column; an unknown width uses equal columns; options after `lares-card` are ignored; a third name in a card is skipped; a block that never closes is text (inside a column, most likely because the outer fence is no longer than an inner one, and the warning says so). Every view a broken block does not place follows after the page's text, as any unnamed view does.
- **Links in the page (v0.5.2).** A relative link in a page body resolves from the page file's own folder (`areas/<area>/pages/`), so `../status.md` is the area's status note and `report.pdf` is a file beside the page. Before v0.5.2 it resolved from the area's `status.md`. A link to a PDF, PNG, JPEG or WebP file that exists in an allowed place is, on the desktop only, a chip that opens it in the default application after a click ([UI](ui.md#components), [ADR 0024](../docs/decisions/0024-open-linked-local-documents.md)); the status note and other notes keep their own base.
- **Overview.** A page on Overview replaces the status note and the view grid in the layout (the area's fields stay above it). The status note's text stays one click away, in a "Status note" disclosure after the page.
- **Private pages (fail closed).** A page is shown only when it is where a page lives (`areas/<area>/pages/<file>.md`), is not under a hidden folder or named like an agent file (the `visiblePath` rule of context and search), is not marked private, restricted or non-standard by its frontmatter (the `withheld` rule: `private`, `audience`, `processing`), and its frontmatter, if any, is a closed, valid mapping. Frontmatter that cannot be read (invalid YAML, never closed, not a mapping, a repeated key), or a first line that only looks like its edge, withholds the page too, since the keys that would withhold it cannot be read. A page that is not shown is not read for blocks either, and the dashboard looks nothing else up in its place. This changes no rule of notes, context or search.
- **Safe fallback.** When the file is missing or is not shown (see above), the tab shows as it did without `pages`: its own views as usual, and for a text-only tab an empty state that says its page is missing or can't be shown. `lares doctor` warns.
- **Warnings** (all `warning`; the skipped part is skipped, the rest is used): `framework.page-invalid` (Data, a label over 40 characters, or a tab, address or file an earlier entry already uses, in `status.md`), `framework.page-missing` (the file is not in the vault), `framework.page-withheld` (the page is not shown: private or restricted, in a hidden folder, or frontmatter that cannot be read; one generic warning on `status.md` that names the tab and nothing of the page, so no text, field or block name of the page is reported), `framework.page-block-invalid` (a block that cannot be used as written: a `lares-view`, `lares-card` or `lares-columns` block, including a card of other kinds of view), `framework.page-view-unknown`, `framework.page-view-misplaced` and `framework.page-view-duplicate` (a name in a block). The first three are reported on the status note, the others on the page file, at the line in that file.
- **For an index of the page.** Every block of a composed page, and every view of the legacy layout, carries `data-page-block="<label>"` and `data-page-kind="view" | "markdown"`: a view's label is its title, a Markdown section's (the text between two blocks) is its first heading, else `Notes`; a card's is its stat's title (one block); the status note's is `Status note`. The blocks inside `lares-columns` are found in reading order, first column first. The page's container has `data-area-page="<tab slug>"` and `data-page-title="<tab label>"`. Headings inside a section are found by the index itself.
- **Agent prompts.** The page menu offers prompts for the owner's own agent (nothing is sent, and the dashboard writes nothing): pin the tab or a view in the sidebar, promote or group the area, and customize the tab's content (compose its page). The agent edits `status.md` `pages` and the page file only.

## Rules

- **The file name** (`<name>.view.yaml`, lowercase-with-dashes) is the view's name. Views are vault-owned files; agents add them like schemas.
- **The source** is one dataset or registry of the vault, or the typed notes of one type ([Typed notes](#typed-notes)). Its valid rows are the view's data:
  - dataset numbers become JavaScript numbers (display only; exact decimals stay in the data views and `derived/`);
  - absent values are `null`;
  - invalid rows are left out (they are in Data issues).
- **Registry sources (v0.6.0).** A registry view reads the rows doctor accepts, by the same rules:
  - a row that breaks the registry's schema (`registry.row-invalid`) or repeats an id within the schema (`registry.duplicate-id`, the first one stays) is left out, each row once;
  - a file with no value for a required column (`registry.missing-column`) is not read at all: none of its rows are in the view;
  - every file of one registry schema (`loops.md` at the root and one in an area) is one source, with the union of their columns;
  - a column whose every filled cell, over the accepted rows, is a plain number (`-?` digits with no leading zero, an optional fraction, no thousands separator) is a number, so `sum`, `average`, `per-month` and chart axes work on it. A column whose schema declares text (a `string` type, an `enum`, a `format` or a `pattern`) stays text, so an id like `007` or a code is never turned into a number. Other cells stay text;
  - **Health.** A view's header says what its source left out beside the row count: `N invalid rows skipped` and `N files can't be read`, linking to Data issues, once per row however many problems it has. A view with no rows says why: the source can't be read, every row is invalid, or the source is empty. A dataset's invalid rows are counted the same way, and a dataset that can't be read says so. A typed-notes view reports nothing, because a note the privacy rules withhold is never counted. Fix the data (the view stays as it is).
- **The chart** is Vega-Lite. These keys are refused at any depth: `url`, `href`, `loader`, `data` and `datasets`. Lares supplies the data, and a chart never loads anything or links anywhere. For a long series on an area tab, set top-level `size: wide` alongside `chart` to span the row. The default `normal` keeps two charts per row on large screens. Standalone pages ignore this setting. Text marks default to the foreground colour. Both `mark.color` and `encoding.color.value` accept tokens inside nested layers, concatenations, facets and repeats. Colours are palette tokens (`foreground`, `muted`, `primary`, `chart-1` to `chart-6`), never hex; the dashboard's theme does the rest ([`ui.md`](ui.md), Charts). **Tooltips are opt-in** and use Vega-Lite's own forms: `encoding.tooltip` (one field definition or a list, each with an optional `title`, `aggregate`, `timeUnit` and `format`) or `mark.tooltip: true`. The dashboard shows them as described in [`ui.md`](ui.md) (Charts); a spec with none shows nothing on hover.
- **Tables, stats and boards** are closed schemas (no other keys) with no expressions; their rows are computed by core (`core/src/view-kinds.ts`).
- **Doctor issues:**
  - `view.invalid`: not YAML, breaks the schema (including no kind, or two; a notes `path` that is absolute, has `..`, `.` or empty segments, or a backslash; a `badge` over 32 characters, with a line break or a space at either end; more than eight stat tiles), or uses a refused key. A stat view is also `view.invalid`, with the pointer to the tile in the message, when it has two `headline` tiles; when a `per-month` tile has no `field`, has neither `by` nor a stat `period`, has a `since` that is not a calendar date or `first`, or has `compare` or `period: current`; when another aggregate has `since` or `until`; and, for a dataset, when a `per-month` tile's `field` is not a number or integer, or its date field is not a date or datetime;
  - `view.unknown-source`: the dataset or registry doesn't exist, or no note schema `.lares/schemas/types/<type>.schema.json` exists for the notes' type;
  - `view.unknown-field`: a table, stat or board names a field its source doesn't have.

  An invalid view is left out of the dashboard.

## How charts run (security)

- **Frozen intrinsics.** `harden.js` runs before every other script, in the desktop app and in `lares serve`. It freezes the built-in prototypes and constructors, so prototype pollution fails. The "override mistake" is tamed for SES's own enablement list (the "severe" level, from SES 2.3.0) and nothing broader, so libraries can still shadow `toString` and the like on their own objects.
- **Vega-Lite compiles in a worker.** A separate JavaScript realm, because vega-lite patches `Set.prototype` at import.
  - The worker receives only the chart spec, never rows, the token or the read API.
  - Its request APIs are replaced before vega-lite loads (`fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `importScripts`, `Request`, `WebTransport`).
  - It returns JSON. The page accepts it only as plain JSON shaped like a Vega spec (finite numbers; no functions, prototype keys, `url`, `href` or `loader`; bounded size and depth), then attaches the rows to the `lares_rows` data source.
- **Vega renders in the page** with its expression interpreter (`ast: true`), so the CSP keeps refusing `eval`. Its loader refuses every request, and the renderer is SVG.
- **Lazy loading.** Vega, the chart module and the worker are separate chunks, loaded only when a view with a chart opens.
- **Proven by `--self-test`**, desktop and web (`bun run selftest:web`):
  - the intrinsics are frozen and pollution attempts fail;
  - the worker can't make requests and has no `sessionStorage`;
  - charts render with no CSP violation;
  - the Vega chunk is absent until a chart opens.
