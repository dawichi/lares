# Dashboard Views

**Status:** Implemented in LARES-042 (charts) and LARES-064 (tables, stat tiles, boards and area tabs, [ADR 0019](../docs/decisions/0019-declarative-view-kinds-and-area-tabs.md)). Format schema: [`template/.lares/schemas/framework/view.schema.json`](../template/.lares/schemas/framework/view.schema.json). Rendering follows [`ui.md`](ui.md). Agents follow the `lares-views` skill (`.lares/skills/lares-views/SKILL.md`), whose format and chart guide come from core (`core/src/view-guide.ts`) and are included in every view prompt.

A view is a file, not code. "Show games by status" is `.lares/views/games-by-status.view.yaml`:

```yaml
title: Games by status
description: Count of games in the media log, by status.   # optional
placement: page                # its own page under Views; or  placement: { area: media-log, tab: Backlog }
source:
  dataset: media-log.games     # or  registry: loops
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

## Rules

- **The file name** (`<name>.view.yaml`, lowercase-with-dashes) is the view's name. Views are vault-owned files; agents add them like schemas.
- **The source** is one dataset or registry of the vault. Its valid rows are the view's data:
  - dataset numbers become JavaScript numbers (display only; exact decimals stay in the data views and `derived/`);
  - absent values are `null`;
  - invalid rows are left out (they are in Data issues).
- **The chart** is Vega-Lite. These keys are refused at any depth: `url`, `href`, `loader`, `data` and `datasets`. Lares supplies the data, and a chart never loads anything or links anywhere. Colours are palette tokens (`primary`, `chart-1` to `chart-6`), never hex; the dashboard's theme does the rest ([`ui.md`](ui.md), Charts).
- **Tables, stats and boards** are closed schemas (no other keys) with no expressions; their rows are computed by core (`core/src/view-kinds.ts`).
- **Doctor issues:**
  - `view.invalid`: not YAML, breaks the schema (including no kind, or two), or uses a refused key;
  - `view.unknown-source`: the dataset or registry doesn't exist;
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
