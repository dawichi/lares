---
name: lares-views
description: Add or change a dashboard view in this Lares brain (a chart, a table, KPI tiles or a board, and area page tabs). Use when the user asks for a chart, a table, numbers or a pipeline on the dashboard, or to fix how a view looks.
---

# Dashboard views

A view is a YAML file in `.lares/views/`; the dashboard draws it from the brain's own rows. Write only view files (and, for tab order, view order and pages, the `tabs:`, `view_order:` and `pages:` keys of an area's `status.md` and the page files under `areas/<area>/pages/`). Never change the dashboard's code. Run `.lares/bin/lares doctor` after every change and fix what it reports.

## Format

View format (one YAML file per view in the views folder, .lares/views/; the file name, lowercase words with dashes, is the view's name):
- title, and an optional description and badge (a short plain-text label beside the title: at most 32 characters, one line, no leading or trailing space, such as `Hatchback`; any kind of view);
- placement: page (its own page under Views), or placement: { area: <area name>, tab: <tab label> } (on that area's page; without tab, on its Overview tab). An area's status.md may list its tabs in order in its frontmatter (tabs: [Overview, Costs, Log]), and may list the views of a tab in order with view_order: { Costs: [cost-by-year, cost-by-month] } (tab labels as keys, view names as values; listed views come first, the rest follow by file name);
- standalone views (placement: page) are listed on the Views page, before the areas' views, so every view stays reachable there; give a view an area and tab only when it belongs to one;
- an area tab may opt into a page with `pages: { Budget: budget.md }` in the area's status.md: the tab label maps to a Markdown file in the area’s `pages` folder (a file name ending in `.md`, no folders; the Data tab is reserved and takes no page). The page is Markdown. A fenced block whose info string is `lares-view` (or `lares-view 1` or `lares-view 2` for the number of columns) lists one or two view names, one per line (the file name without `.view.yaml`). With no number the page uses the area page's own layout (a normal chart shares a row with another; a wide chart, table, stat or board takes the row); `2` puts the two views side by side whatever their kind, so a stat can sit beside a stat; `1` gives each its own row. It places views that are already on that tab of that area: a page never adds, moves or hides a view, shows each view once, and the views it doesn't name follow after the text in the tab's order. `lares doctor` warns about a name it can't place. A relative link in the page resolves from the page file's own folder, the area's pages folder: the area's status note is one folder up and a file beside the page is named alone (before v0.5.2 it resolved from the status note; a note or status page keeps its own base). On the desktop app, a link to an existing PDF, PNG, JPEG or WebP file becomes a chip with the file's real name that opens it in the default application only when the owner clicks it; nothing is read or previewed before. It opens only when the file is in a place the dashboard may show (not in the owner's private folder, the workspaces folder or, unless the owner opted that folder in, the raw sources folder) and is a regular file, not a symbolic link, whose extension and first bytes match; otherwise, and in web mode, the link stays plain text. Link only files that already exist, never to make something open, and never describe a file as safe because it has a chip;
- two more page blocks arrange a page (optional; a page that uses neither reads as before): `lares-columns` (or `lares-columns 1:2` or `2:1`; `1:1` by default) holds two columns of Markdown split by a line that is only `:::`, and each column may hold text, `lares-view` blocks and `lares-card` blocks, so its outer fence needs more backticks than the blocks inside it (four around three). Columns sit side by side on a wide window, stack on a narrow one and don't nest. `lares-card` names one stat view and then one table view, one per line: one card with the tiles first and the table under them (any other combination shows its views as plain views). Both follow the rules of `lares-view`: only views of that tab, each shown once, nothing is lost, and `lares doctor` warns (`framework.page-block-invalid`) about a block it can't use;
- use `~~cancelled~~` for text worth keeping visible after cancellation, and prefix each line of a quotation with `>`. Links can appear inside bold or italic text. In a Markdown registry, link to a source relative to the registry file. Keep CSV values literal and use the actual status field for filtering, even when text is struck through.
- size: normal (default) or wide, optional for charts only. Wide spans an area row on large screens.
- source: { dataset: <name> } or { registry: <name> }, one of the sources listed above, or { notes: { type: <note type>, path?: <folder, such as areas/work/> } }: the typed notes of one type (optionally under a folder), one row per note with its frontmatter fields plus `title` and `path`. Its valid rows are the view's data;
- A registry's valid rows are the data: a row `lares doctor` rejects (it breaks the registry's schema, or repeats an id within the schema) is left out, and a file missing a required column is not read at all. The view says so beside its row count (`3 invalid rows skipped`, `1 file can't be read`, linking to Data issues), and an empty view says why instead of looking empty. Fix the data, never the view. Every file of one registry schema (a `loops.md` at the root and one in an area) is one source. A column whose every filled cell is a plain number (no leading zero, no thousands separator) is read as a number, unless the schema declares it text (a string type, an enum, a format or a pattern): declare an id or code column as a string. A dataset's invalid rows are left out and counted the same way;
- exactly one of:
  - chart: a Vega-Lite spec without data. Never use the keys url, href, loader, data or datasets anywhere in it: Lares supplies the rows, and a chart can't load or link to anything;
  - table: { columns: [{ field, label?, format? (text | number | integer | money | date | percent), currency? }], filter?, sort? [{ field, order: asc | desc }], group?, limit? }. Rows open a detail sheet;
  - stat: { period? { field: <a date field>, unit: month | year, anchor?: today | latest }, tiles: [{ label, aggregate: count | sum | average | min | max | latest | per-month, field?, by?, filter?, format?, currency?, compare?: previous, period?: current | all, since?, until?, tone?, headline? }] } (1 to 8 tiles, at most one with `headline: true`; `since` and `until` belong to `per-month` only; `tone` is chart-1 to chart-6 or muted; see Stat tiles and comparisons);
  - board: { group: <field>, columns? [values in order], title: <field>, subtitle?: <field>, fields? [up to 4 fields], filter?, sort? { field, order } }.
- A filter is a list of conditions on fields, all of which must hold: { field, equals? | not? | in? [values] | gte? | lte? | empty? true/false }.
- Every field a table, stat or board names must exist in its source; `lares doctor` reports `view.unknown-field` otherwise.

## Choosing a view

- One or a few numbers that matter (a total, a count, this month against last month): a `stat` view, not a chart.
- An average over time (what a vehicle costs per month, spend per month since a date): a `per-month` tile of a `stat` view, not a chart and not a sum divided by hand.
- A few entities side by side (two vehicles, a few accounts or subscriptions): see Stat tiles and comparisons.
- Rows to read, search or check one by one (a backlog, a log, a list of purchases): a `table` view.
- Items moving through stages (a job pipeline, a reading list by status): a `board` view grouped by the status field.
- Records that live as typed notes (tickets, clients, projects): a `notes` source over the note type, not a copy of them in a dataset. A table or board of notes gives each row an Open note link; a list field (labels, tags) shows as chips and a board groups a card under each of its items.
- A comparison between categories (spend by kind, games by status): a bar chart, horizontal when the labels are long.
- A change over time (spend by month): a bar chart by month, or a line for many periods; time always on the x axis.
- A share of a whole with two or three parts: a stacked bar. Avoid pie charts and anything 3D.
- Several views of one tab that need a few words around them or a reading order (a budget with notes): a page for that tab, only when the owner asks. Keep the text to explanations and headings, never to figures that change (totals, balances, counts, dates): the views carry those, so nothing goes stale. Don't move or delete a view to fit a page. You write the page file and `pages:`; the dashboard only reads them.

## Making a chart read well

- The dashboard themes every chart: fonts, colours, gridlines, number formats and bar widths. Never write hex codes or colour names. A bar chart with a category axis gets one palette colour per category; to show a single colour on purpose, use a palette token: `encoding: { color: { value: primary } }` (tokens: `foreground`, `muted`, `primary`, `chart-1` to `chart-6`). For a long series on an area tab, set top-level `size: wide` alongside `chart` to span the row. The default `normal` keeps two charts per row on large screens. Standalone pages ignore this setting. Text marks default to foreground. Tokens work in `mark.color` and `encoding.color.value` inside layers too. Use `color: { field: … }` only to encode a field.
- Hover details are opt-in: a chart shows nothing on hover unless the spec asks. Set `encoding.tooltip` to one field definition or a list, such as `tooltip: [{ field: platform, type: nominal, title: Platform }, { field: price_eur, aggregate: sum, type: quantitative, title: Spent (EUR) }]`, or use `mark: { type: bar, tooltip: true }` to list the encoded fields. The dashboard draws each title and value as plain text in a small box coloured for light or dark: no markup or links, and none on thumbnails. List only the few fields that help (a tooltip shows at most 12 rows, cuts a title after 40 characters and a value after 120), and never keep information a task needs only there: Escape, scrolling or leaving the window hides it.
- Sort categories by value (`sort: "-x"` or `"-y"`) unless their order means something (months, stages, ratings).
- Put the unit in the value axis title: `title: Spent (EUR)`, `title: Games`. Leave the category axis without a title when the labels say what they are (no `kind`, `status` or `name` titles).
- Keep a chart under about 8 categories. Group the rest as `Other` (with a `calculate` and `aggregate` transform) or show the top ones (`window` with `rank`, then `filter`).
- Count with `aggregate: count`; sum money with `aggregate: sum` on the amount field. Don't round in the spec: the dashboard formats numbers.
- One idea per chart. Two charts are clearer than one chart with two scales.
- To put the views of a tab in an order, an area's `status.md` may set `view_order: { <tab label>: [<view name>, …] }` (the view name is the file name without `.view.yaml`; the Overview tab's key is `Overview`). Listed views come first, in that order; the rest follow by file name. A name that isn't on that tab is ignored and `lares doctor` warns. When you add a view to a tab whose `view_order` list already exists, append the new view's name to that list and change nothing else in it. Otherwise leave the default order alone: don't create a list unless the owner asks for an order, and never rename a view's file or reset or reorder other lists.

## Stat tiles and comparisons

- A stat view has 1 to 8 tiles; three to five read best. More than 8, or two tiles with `headline: true`, is a `view.invalid` error and the view is left out.
- `aggregate: per-month` adds up `field` over the calendar months from `since` to `until`, then divides by the number of those months. Both end months count, so a partial month and an empty month in between count as whole months. Refunds and other negative amounts are in the total. `since` is `first` (the default: the date of the first row with a number in `field`) or an ISO date such as `2026-01-01`, which counts from that day even before the first row. `until` is `today` (the default: up to the month holding today; a row dated after today is never counted) or `latest` (up to the month of the latest row). The tile needs a number `field` and a date field, `by` or else the view's `period` field. It is never cut to the current period, and it has no previous period: leave out `compare`, and use `period: all` or nothing. With no usable rows, or a `since` after today, it shows no value. `lares doctor` reports a mistake as `view.invalid`: a missing field or date field, a `since` that isn't a calendar date, a `since` or `until` on another aggregate, a field of the wrong type in a dataset. Give the tile a `filter` to average one kind of row, and `format: money` with `currency` for money.
- `headline: true` on one tile shows it larger beside the view's title: use it for the one number the view exists for. `tone` is an accent for a tile, `chart-1` to `chart-6` or `muted`, a palette token and never a hex code. A tone is decoration, not a status: the label must say what the number is. Use the same tone for the same measure in every view of a comparison, and never to rank (no good and bad colours).
- `badge` is a short label beside the view's title, such as `Hatchback` or `Since 2025`: a name or a scope, never a sentence or a figure that changes. At most 32 characters on one line, no space at either end; anything else is a `view.invalid` error.
- Compare two entities with one stat view each, built the same way: the same tiles with the same labels, order, formats and tones, a `filter` on the entity field in every tile, the entity in the title and in the badge, and at most four tiles. Place the two with `lares-view 2` on the area tab's page so they sit side by side, or, to give each its latest rows too, a table view of that entity (filter on it, sort by date descending, a `limit`) and one `lares-card` per entity inside `lares-columns`. A page holds two columns, so compare two entities at a time. For one measure across three or more entities use a bar chart sorted by value, and for several measures a table with one row per entity when the source has one; don't stack many stat views.
- If a view looks short, its row count says why when the source has invalid rows or an unreadable file (`2 invalid rows skipped`, `1 file can't be read`, linking to Data issues). Fix the data and run `lares doctor`; don't loosen a filter, or copy rows into another file, to make a number look right.

## Examples

Good: spend by platform, sorted, with the unit in the title.

```yaml
chart:
  mark: bar
  encoding:
    y: { field: platform, type: nominal, sort: "-x", title: null }
    x: { aggregate: sum, field: price_eur, type: quantitative, title: Spent (EUR) }
```

Good: KPI tiles instead of a chart of two numbers.

```yaml
stat:
  period: { field: date, unit: month }
  tiles:
    - { label: Spent this month, aggregate: sum, field: amount_eur, format: money, currency: EUR, compare: previous }
    - { label: Fill-ups, aggregate: count, filter: [{ field: kind, equals: fuel }] }
```

Good: two vehicles compared with the same tiles in the same order (a `fleet-costs` dataset with `date`, `vehicle`, `kind` and `amount_eur`). This is the hatchback's view, `fleet-hatchback-costs`; the van's, `fleet-van-costs`, is the same with `equals: van`, its own title and badge `Van`.

```yaml
title: Hatchback running costs
badge: Hatchback
placement: { area: fleet, tab: Costs }
source: { dataset: fleet-costs }
stat:
  period: { field: date, unit: month }
  tiles:
    - { label: Average per month, aggregate: per-month, field: amount_eur, filter: [{ field: vehicle, equals: hatchback }], format: money, currency: EUR, headline: true, tone: chart-1 }
    - { label: This month, aggregate: sum, field: amount_eur, filter: [{ field: vehicle, equals: hatchback }], format: money, currency: EUR, compare: previous }
    - { label: Fuel stops, aggregate: count, filter: [{ field: vehicle, equals: hatchback }, { field: kind, equals: fuel }], period: all }
```

The Costs tab's page (a Markdown file in the area's `pages` folder, named by `pages: { Costs: costs.md }` in the area's `status.md`) puts them side by side:

````markdown
Same tiles for both vehicles.

```lares-view 2
fleet-hatchback-costs
fleet-van-costs
```
````

Bad: a hex colour, an unsorted nominal axis, a redundant axis title and no unit.

```yaml
chart:
  mark: { type: bar, color: "#ff0000" }
  encoding:
    x: { field: kind, type: nominal, title: kind }
    y: { aggregate: sum, field: amount_eur, type: quantitative }
```
