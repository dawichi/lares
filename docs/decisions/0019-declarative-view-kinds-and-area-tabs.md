# ADR 0019: Declarative view kinds and area page tabs

- **Status:** Accepted by the maintainer for LARES-064 (pre-approved 2026-12-08)
- **Date:** 2026-12-08
- **Extends:** the view format of LARES-042 ([`spec/views.md`](../../spec/views.md)) and the status note type

## Context

Heavy personal dashboards organise each area into sections (Graphs · Insights · Reviews · Backlog · Table; Overview · Budget · Transactions · Accounts; Pipeline · Timeline · Companies · Contacts), and most of those sections are not charts: they are tables of records, a few key numbers, or cards grouped by stage. Lares must express them declaratively, without dashboard code, because agents may write view files but never the app (ADR 0018, Q-019).

## Decision

1. **A view has one of four kinds**, exactly one key among `chart`, `table`, `stat` and `board`, over one dataset or registry:
   - `chart`: a Vega-Lite spec without data (unchanged);
   - `table`: chosen columns with labels and formats (text, number, integer, money, date, percent), a filter, a sort, an optional grouping and limit; rows open a detail sheet;
   - `stat`: up to six tiles (count, sum, average, min, max, latest) with optional filters, over an optional period (month or year, anchored on today or on the latest period with rows) compared with the previous one;
   - `board`: cards grouped by a field's values, with a title, a subtitle and up to four fields, columns in a declared or schema order.

   Table, stat and board views are closed schemas: no free-form keys, so nothing can load data or link anywhere, and no expression language. Filters are lists of conditions (`equals`, `not`, `in`, `gte`, `lte`, `empty`), never code. Every field a view names must exist in its source: doctor reports `view.unknown-field` (an error) and the view is left out. The rows are computed by core (`view-kinds.ts`), from the same snapshot the allow-listed read API served.
2. **Area pages have tabs.** `placement: { area, tab }` puts a view on a named tab; without `tab`, the view is on Overview. Tabs derive from what the area has: Overview (its status note and untabbed views), one tab per tab label its views name, and Data when the area folder holds datasets or registries. An area's `status.md` may declare `tabs: [Overview, Costs, Table]` for order and labels; a declared tab with no views stays (empty state). The tab is part of the route (`#/areas/<area>/<tab>`), and tabs are in-page, not sidebar entries.
3. **The format is additive.** Existing view files and status notes stay valid; `chart` is no longer required, but a view still needs exactly one kind.

## Consequences

- Agents get one guide for views (the `lares-views` skill and every view prompt): which kind for which question, and how to make charts read well under the dashboard's theme.
- A dashboard older than this format reports the new view files as `view.invalid` and leaves them out; it never runs anything from them. Vaults upgrading pick up the new schemas through `/upgrade` (see `migrations/unreleased.md`).
- New kinds later (a timeline, a calendar of a dataset) follow the same rule: a closed schema, rows computed in core, no code in the vault.
