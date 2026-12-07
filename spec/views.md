# Dashboard Views

**Status:** Implemented in LARES-042. Format schema: [`template/.lares/schemas/framework/view.schema.json`](../template/.lares/schemas/framework/view.schema.json). Rendering follows [`ui.md`](ui.md).

A view is a file, not code. "Show games by status" is `.lares/views/games-by-status.view.yaml`:

```yaml
title: Games by status
description: Count of games in the media log, by status.   # optional
placement: page                # its own page under Views; or  placement: { area: media-log }
source:
  dataset: media-log.games     # or  registry: loops
chart:                         # a Vega-Lite spec without data
  mark: bar
  encoding:
    x: { field: status, type: nominal, sort: "-y" }
    y: { aggregate: count, type: quantitative }
```

## Rules

- **The file name** (`<name>.view.yaml`, lowercase-with-dashes) is the view's name. Views are vault-owned files; agents add them like schemas.
- **The source** is one dataset or registry of the vault. Its valid rows are the chart's data:
  - dataset numbers become JavaScript numbers (display only; exact decimals stay in the data views and `derived/`);
  - absent values are `null`;
  - invalid rows are left out (they are in Data issues).
- **The chart** is Vega-Lite. These keys are refused at any depth: `url`, `href`, `loader`, `data` and `datasets`. Lares supplies the data, and a chart never loads anything or links anywhere.
- **Doctor issues:**
  - `view.invalid`: not YAML, breaks the schema, or uses a refused key;
  - `view.unknown-source`: the dataset or registry doesn't exist.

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
