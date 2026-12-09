# Unreleased changes (to fold into the next release guide)

The maintainer moves these notes into `vX.Y.Z.md` before signing the next release. No manual step is required.

## Views: table, stat and board kinds, and area tabs (LARES-064, ADR 0019)

- **Changes:** `.lares/schemas/framework/view.schema.json` accepts `table`, `stat` and `board` views besides `chart`, and `placement: { area, tab }`. `.lares/schemas/types/status.schema.json` accepts an optional `tabs:` list. Doctor has a new error, `view.unknown-field`, for a table, stat or board view that names a field its source doesn't have. A new skill, `.lares/skills/lares-views/`, holds the view format and the chart guide.
- **Affected paths:** `.lares/schemas/framework/view.schema.json`, `.lares/schemas/types/status.schema.json`, `.lares/skills/lares-views/`, `.lares/app/`.
- **Existing vaults:** every existing view and status note stays valid. Nothing needs editing.
- **Optional:** ask your agent to review your views with the `lares-views` skill (sorting, units in titles, no hex colours), or to add tabs to an area.
- **Verification:** `lares doctor --only contract` reports no `view.*` issue; the dashboard shows the area tabs.

## Dashboard settings

- The dashboard's own settings file (outside the vault) accepts only its listed keys and values; any other entry written by an older version is ignored and replaced on the next change.
