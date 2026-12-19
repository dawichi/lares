# Dashboard Views

**Status:** Implemented in LARES-042 (charts), LARES-064 (tables, stat tiles, boards and area tabs, [ADR 0019](../docs/decisions/0019-declarative-view-kinds-and-area-tabs.md)) and v0.3.0 (typed notes as a source). Format schema: [`template/.lares/schemas/framework/view.schema.json`](../template/.lares/schemas/framework/view.schema.json). Rendering follows [`ui.md`](ui.md). Agents follow the `lares-views` skill (`.lares/skills/lares-views/SKILL.md`), whose format and chart guide come from core (`core/src/view-guide.ts`) and are included in every view prompt.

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

**Stat:** up to six KPI tiles.

```yaml
stat:
  period: { field: date, unit: month, anchor: latest }   # optional; anchor: today (default) or latest
  tiles:
    - { label: Spent, aggregate: sum, field: amount_eur, format: money, currency: EUR, compare: previous }
    - { label: Fill-ups, aggregate: count, filter: [{ field: kind, equals: fuel }] }
    - { label: Odometer, aggregate: latest, field: odometer_km, by: date, period: all }
```

Aggregates: `count` (rows, or rows with a value when `field` is given), `sum`, `average`, `min`, `max`, `latest` (the value of the latest row by `by`, or by the period field). With a `period`, a tile counts the current period (the one holding today, or with `anchor: latest` the latest one with rows up to today) unless it says `period: all`; `compare: previous` adds the change against the period before.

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

## Rules

- **The file name** (`<name>.view.yaml`, lowercase-with-dashes) is the view's name. Views are vault-owned files; agents add them like schemas.
- **The source** is one dataset or registry of the vault, or the typed notes of one type ([Typed notes](#typed-notes)). Its valid rows are the view's data:
  - dataset numbers become JavaScript numbers (display only; exact decimals stay in the data views and `derived/`);
  - absent values are `null`;
  - invalid rows are left out (they are in Data issues).
- **The chart** is Vega-Lite. These keys are refused at any depth: `url`, `href`, `loader`, `data` and `datasets`. Lares supplies the data, and a chart never loads anything or links anywhere. For a long series on an area tab, set top-level `size: wide` alongside `chart` to span the row. The default `normal` keeps two charts per row on large screens. Standalone pages ignore this setting. Text marks default to the foreground colour. Both `mark.color` and `encoding.color.value` accept tokens inside nested layers, concatenations, facets and repeats. Colours are palette tokens (`foreground`, `muted`, `primary`, `chart-1` to `chart-6`), never hex; the dashboard's theme does the rest ([`ui.md`](ui.md), Charts). **Tooltips are opt-in** and use Vega-Lite's own forms: `encoding.tooltip` (one field definition or a list, each with an optional `title`, `aggregate`, `timeUnit` and `format`) or `mark.tooltip: true`. The dashboard shows them as described in [`ui.md`](ui.md) (Charts); a spec with none shows nothing on hover.
- **Tables, stats and boards** are closed schemas (no other keys) with no expressions; their rows are computed by core (`core/src/view-kinds.ts`).
- **Doctor issues:**
  - `view.invalid`: not YAML, breaks the schema (including no kind, or two; a notes `path` that is absolute, has `..`, `.` or empty segments, or a backslash), or uses a refused key;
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
