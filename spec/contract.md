# Vault Contract

**Status:** Implemented in core (`template/.lares/app/core/src/`).

The contract makes structured facts in a vault checkable. Schemas live **in the vault** under `.lares/schemas/`, so a user's agent can add a type without touching app code ([ADR 0008](../docs/decisions/0008-vault-contract-shapes.md)). Violations are reported as data issues and never hidden; the codes are listed in [`issues.ts`](../template/.lares/app/core/src/issues.ts).

## Files

| Shape | Data | Schema |
|---|---|---|
| Typed note | Markdown whose frontmatter has `type: <name>` | `.lares/schemas/types/<name>.schema.json` (JSON Schema 2020-12) |
| Registry | Markdown with `type: registry` and `schema: <name>` | `.lares/schemas/registries/<name>.schema.json` (JSON Schema 2020-12, one row) |
| Dataset | CSV at a vault-relative path | `.lares/schemas/datasets/<name>.resource.json` (Tabular Data Resource, Lares subset) |

Markdown without a `type:` key is prose and is not validated. `sources/`, `.lares/`, `derived/` and `node_modules/` are never validated as content.

## Text formats

- **Encoding:** UTF-8. A BOM is ignored, and CRLF/CR line endings are read as LF (repositories enforce LF).
- **Frontmatter:** YAML 1.2 with the core schema, between a first line `---` and a closing `---` (or `...`). Dates stay strings (`2026-01-01`). Keys must be unique, and the frontmatter must be a mapping.
- **Registry table:** the first GFM table outside fenced code blocks. Outer pipes are optional and `\|` escapes a pipe. Following GFM, missing trailing cells are empty and extra cells are ignored. Columns are matched **by header name**, so users may add columns. Empty cells are absent (not `""`).
- **CSV:** strict RFC 4180: comma separator, `"` quoting, `""` for a literal quote, newlines allowed inside quotes. Blank lines are not records. A quote inside an unquoted field, or text after a closing quote, makes the file malformed. The first record is the header.

## Typed notes and registries

- Schemas are JSON Schema **2020-12**, validated by an eval-free validator ([ADR 0016](../docs/decisions/0016-eval-free-validation.md)). `format: "date"` (and other formats) are **asserted**, so `2026-02-30` is invalid.
- For a registry, the schema's top-level `required` list is the set of required columns. If one is missing, `registry.missing-column` is reported on the header line and the rows are not validated. Otherwise each row is validated as an object of the non-empty cells, and each violation is a `registry.row-invalid` on that row's line.
- Extra columns are never an issue unless the schema itself forbids them.

## Datasets: Lares subset of Frictionless Tabular Data Resource

```json
{
  "name": "media-log.games",
  "path": "areas/media-log/data/games.csv",
  "schema": {
    "fields": [{ "name": "id", "type": "string", "constraints": { "required": true } }],
    "missingValues": [""],
    "primaryKey": ["id"],
    "foreignKeys": [{ "fields": ["platform"], "reference": { "resource": "media-log.platforms", "fields": ["id"] } }]
  }
}
```

- **Descriptor keys:** `name` (must equal the file name), `path` (vault-relative `.csv`), optional `title` and `description`, and `schema`. **Unknown keys are rejected** (`schema.invalid`) rather than silently ignored.
- **Names and ownership** (Q-018, 2026-12-07):
  - `<module>.<name>` is a module's dataset ([ADR 0015](../docs/decisions/0015-module-package-format.md)); the prefix is the owning module.
  - A name **without a prefix** is **vault-owned**, like the core registries (`loops`, `reminders`, `decisions`). It is shipped by core or created by the user without a module. A vault-owned dataset belongs to no module, so any dataset may reference it with a foreign key without declaring a dependency.
  - **Reserved names.** Core's un-prefixed schema names are reserved:

    | Kind | Reserved names |
    |---|---|
    | Datasets | `events` |
    | Registries | `loops`, `reminders`, `decisions` |
    | Typed notes | `status` |

    A reserved schema file that is not core's (not listed in `.lares/upstream.lock`) is a `schema.reserved-name` error in `lares doctor`.
  - **A release that adds a reserved name is a breaking change.** `/upgrade` (LARES-060) must detect a vault schema with that name before applying anything, stop, and point to a migration guide for renaming the user's dataset.
- **Field types:** `string`, `integer`, `number`, `boolean`, `date`, `datetime`, `year`, `yearmonth`.
  - `number` is an exact decimal: optional sign, digits, optional fraction. **No exponent, `NaN` or infinity, and no thousands or decimal-comma variants** (importers normalize those). Values are compared digit by digit, never as binary floats.
  - `integer` is an optional sign followed by digits.
  - `boolean` accepts `true True TRUE 1` and `false False FALSE 0`.
  - `date` is a real calendar date `YYYY-MM-DD`. `datetime` is `YYYY-MM-DDTHH:MM:SS[.fff][Z|±HH:MM]`. `year` is `YYYY` and `yearmonth` is `YYYY-MM`.
- **Constraints:** `required`, `unique`, `enum` (compared after casting), `pattern` (implicitly anchored, Unicode), `minimum`/`maximum` (numbers and temporal types), `minLength`/`maxLength` (counted in code points).
- **`missingValues`:** defaults to `[""]`. Missing values are absent.
- **`primaryKey`:** a single field or a composite. Primary-key fields are implicitly required, and a repeat is reported on the later row.
- **`foreignKeys`:** single or composite. The target is another dataset in the same vault (by name) or the dataset itself (`"resource": ""`). Rows with an absent foreign-key value are not checked.
  - **Cross-module foreign keys** are allowed only when the referencing module lists the target module in the `depends` list of its manifest, `.lares/modules/<module>/module.yaml`. Otherwise `schema.undeclared-dependency` is reported on the descriptor (an error). The rows are still checked against the target.
  - A `module.yaml` that is not valid YAML, breaks `.lares/schemas/framework/module.schema.json`, or whose `name` differs from its folder is reported as `framework.module-invalid` and ignored.
- **Field keys:** `name`, `type`, `title`, `description`, `constraints`, `lares:agenda` and `lares:links` (below). Any other key is rejected, so any other `lares:*` key is an error too.
- **Descriptor keys:** `name`, `path`, `title`, `description`, `schema`, `lares:import` and `lares:optional` (below).
- **Links (`lares:links`, LARES-050):** a `string` field with `"lares:links": true` holds space-separated references `<dataset>:<key>` to rows of other datasets (or its own), for example `media-log.games:G-003`. `<key>` is the target row's primary-key value as written; the target needs a single-field primary key. Doctor reports `link.invalid` (not `<dataset>:<key>`, or no single-field primary key), `link.unknown-dataset` and `link.unknown-row`, on the row. Links go one way: the target dataset knows nothing about them, and no `depends` entry is needed. A link to an unreadable dataset is not checked.
- **Import targets (`lares:import`, LARES-050):** `"lares:import": { "key": "<field>", "source": "<field>" }` marks a dataset that `lares import` may append to, naming the string fields that store each row's dedupe key and its provenance ([finance-ledger](finance-ledger.md), Imports). A name that isn't a declared string field makes the descriptor `schema.invalid`.
- **Optional datasets (`lares:optional`, LARES-114):** `"lares:optional": true` says the dataset's file may not exist: no file means no rows. Without it, a missing file is a `dataset.missing-file` error, so a deleted file is noticed. Use it for a dataset a feature can do without, so a release can add one without breaking existing vaults. A foreign key into it is still checked.
  - **New descriptor keys and upgrades:** the installed release plans an upgrade, and it refuses a module descriptor with a key it doesn't know. An upstream module can use a new key only once every release that can upgrade to it knows the key. v0.5.4 and earlier don't know `lares:optional`, so finance-ledger's two optional files are named in core instead. `bun run e2e:upgrade` checks this.
- **Header:** the declared fields, in any order.
  - A missing column of a required or primary-key field, or an undeclared column, is a `dataset.header-mismatch` and the rows are not validated. A misspelled column is an undeclared one, so it is always an error.
  - A missing column of an optional field is a `dataset.missing-column` **warning** that names it, and the field is absent in every row (LARES-112). A module can so add an optional field without breaking the files vaults already have, and a column lost by accident is still reported. Making a field required, renaming it or removing it still needs a migration.
- **Failure isolation:**
  - A malformed CSV is not validated further, and foreign keys pointing at it are not checked.
  - A ragged record is skipped with `csv.ragged-row`.
  - A row with any error is excluded from the foreign-key targets.

Not supported in v1: other field types (`object`, `array`, `geopoint`, `duration`, …), field `format`, `trueValues`/`falseValues`, `decimalChar`/`groupChar`, `bareNumber`, `jsonSchema` constraints, inline `data`, remote paths, and dialects other than RFC 4180 comma CSV.

## Agenda annotation (`lares:agenda`, Q-018)

A date field joins the agenda (the dashboard's agenda and `lares today`) when its schema carries a `lares:agenda` object. The annotation lives in the schema, not in `module.yaml`, so vault-owned datasets without a module can feed the agenda too. The core registries and the core `events` dataset use the same annotation.

| Where | How |
|---|---|
| Dataset field (Table Schema) | A field key: `{ "name": "due", "type": "date", "lares:agenda": { … } }` |
| Typed note or registry (JSON Schema) | A keyword on a top-level property: `"properties": { "review": { "type": "string", "format": "date", "lares:agenda": { … } } }` |

The object:

| Key | Required | Meaning |
|---|---|---|
| `label` | yes | The field whose value titles the item (a string field) |
| `status` | no | A status field (a string with an `enum`). Items with a status can be shown on a kanban |
| `open` | with `status` | The status values that still need attention, for example `["open", "waiting"]`. Only open items are overdue or due. Every other value is done |
| `recurrence` | no | A field holding `yearly`, `monthly` or `weekly` (or empty). No other rule (no RRULE) |
| `time` | no | A field holding a local time `HH:MM` (24-hour) |

**Validation.** `lares doctor` reports `schema.invalid` on the schema file when:

- an annotated field is not a `date` or `datetime` field (`format: "date"` or `"date-time"` in JSON Schema);
- a referenced field does not exist, or has the wrong type or constraint:
  - `label` must be a string;
  - `status` a string with an `enum`;
  - `recurrence` a string whose `enum` lists only `yearly`, `monthly` and `weekly` (all or a subset);
  - `time` a string with the pattern `([01][0-9]|2[0-3]):[0-5][0-9]` (`^…$` anchors optional in JSON Schema).

  These constraints are mandatory, so every bad value is reported by doctor instead of vanishing from the agenda;
- an `open` value is not in the status `enum`;
- the object has unknown keys;
- any **unknown `lares:*` keyword** appears anywhere in a JSON Schema. JSON Schema would otherwise ignore a typo silently.

The agenda skips a record whose date, `time` or `recurrence` value is invalid. Because the schema must constrain those fields, doctor always reports that value too: on the row, and in the dashboard's Data issues.

**Core sources.** Core annotates its own schemas the same way:

- `loops.review`: status open while `open` or `waiting`;
- `reminders.date`: open while `pending`;
- `events.date`: with `time` and `recurrence` (`repeat`).

`events.csv` lives at the vault root. A vault without it simply has no events: it is not a `dataset.missing-file` error, unlike a module's or a user's dataset.

**Dates and times.**

- Dates are required and times optional, in local time with **no time zone**. A `datetime` field contributes its date and time as written; any offset is ignored.
- **Recurrence** repeats from the item's date:
  - `weekly`: every 7 days;
  - `monthly`: the same day of the month, or the month's last day when it is shorter;
  - `yearly`: the same month and day, with 29 February falling on 28 February in common years.

  A recurring item is never overdue; its next occurrence is shown.
- **Presentation:** a chronological list by default, a board of open items in time columns (Overdue, Today, This week, Later), and a month calendar (LARES-062, reversing the earlier "month grid after v1"). The default view is a dashboard setting ([`ui.md`](ui.md)).


## Registry integrity

Each installed core registry schema requires the matching root Markdown file with the correct registry frontmatter and table. Missing or untyped files produce `registry.missing-core`. Existing specific parse errors take precedence. Nonempty IDs must be unique within a registry schema, including across files (`registry.duplicate-id`). For tables with an id column, a detached core ID or another record with the same column count after the table ends triggers `registry.orphan-row` outside fenced examples. Repair the boundary before relying on the agenda. A header and delimiter with no records remain valid.

## Local discovery conventions

Knowledge and `lares context` search eligible notes and structured rows. Daily uses the same eligibility for tickets and inbox notes. Lookup skips path segments named `private`, `restricted` or `local-only`, plus `AGENTS.md` and `CLAUDE.md`, ignoring case.

Optional frontmatter keys and registry or dataset columns have reserved meanings for discovery. A present `audience` must be `shareable` and a present `processing` must be `standard`. A `private` value other than false, no, null or empty excludes the record. String comparisons ignore case and surrounding whitespace. If a parsed row in the first Markdown table of an ordinary note is withheld, discovery omits the whole note because snippets can quote its body.

Notes can declare `aliases: [Harbor, Port]` in frontmatter to associate alternative names with the title. A first table with `Name` and `Aliases` columns can also declare name groups. These hints expand keyword matches without changing any record or establishing identity.

These filters do not redact prose, subsequent tables, Agenda, raw data views or exports. Put owner-only content under the vault's root `private/` directory, which the dashboard excludes from file access and Git patches. Filesystem readers, agents, Git history and backups can still retain or expose the content.

## v0.3.0 optional fields and reserved folders

- A reminder can carry a local `time` in 24-hour HH:MM form. A blank time is undated within its day. The action retains its status. No notification is scheduled.
- Area status accepts `goal`, `milestone_title` and `milestone_date`. A date requires a nonempty title. These are top-level fields so the existing `lares:agenda` rule applies. A legacy nested object is not automatically scheduled.
- Root `workspaces/` is outside the vault's content, history, dashboard and managed backups. Use this exact lowercase spelling. Root `mirrors/` contains versioned, replaceable reference files outside discovery and contract validation. Neither root may be a view source.
- A [typed-note view](views.md#typed-notes) may use frontmatter fields directly. The data remains in the note.

## Optional closure history (v0.4.5)

The core loops and reminders registries accept an optional `closed` date (YYYY-MM-DD). Blank means unknown. Clear it on reopening. Only done or dropped loops and done or dismissed reminders with an explicit closure date at least 90 calendar days ago qualify for reviewed archival. Yearly siblings `loops.year-YYYY.md` and `reminders.year-YYYY.md` use the same schema and columns and retain full rows. They share the original ID namespace. Search includes history. Routine work starts with the original files. See [maintenance and recovery](../migrations/v0.4.5.md).

## Status and history (v0.5.3)

`areas/<area>/status.md` is the typed note for the current state of an area. Its schema is unchanged: no field is added or required, and no existing note needs a migration.

- **Convention.** The status note is rewritten in place when the state changes. Dated changes worth keeping go in the optional sibling `areas/<area>/history.md`, an ordinary untyped note that is append-only by convention. A "decisions in force" table (Topic, Now, Since, Replaced) is recommended, and cites the ID of the `decisions.md` row that holds the reason. A fact is recorded once and linked, and `updated` is the date the current state was last written or confirmed. The date, source, link, audience and `private/` rules apply to `history.md` exactly as to any note. See [area status and history](../docs/operations/status-history.md).
- **`status.accumulated-history`** (warning). `lares doctor` reports an `areas/<area>/status.md` that reads like a log: at least 20 dated entries, or at least 4 together with 200 non-empty lines or 3 lines struck through or marked superseded. Lines are counted outside the frontmatter, fenced code, HTML comments and tables. A dated entry is a list item, line or heading that starts with an ISO date, or a heading that contains one. The finding is a warning: exit code 0, never blocks a commit, cites a count and the first dated line, and never quotes the note. Nothing is moved or rewritten, and a note whose frontmatter cannot be read is left to the contract check.
- **Search.** `history.md` directly under an area is a note like any other for discovery. Ranking gives it 6 points less unless the query includes `history` and `status.md` 2 more, so the current state leads a tie. A hit is never removed.

## Sources (v0.6.1)

No file format changes and no existing vault needs a migration: this section states a rule that already holds and the one way a new document enters it.

- **`sources/_drop/`** is the inbox. Any file there may be added, changed or removed.
- **`sources/<area>/…`** holds raw material that is immutable once committed: it MUST NOT be modified, deleted, renamed, replaced or changed in type. `lares doctor` reports a violation as `safety.source-modified`, and the pre-commit floor rejects it.
- **A new file** enters `sources/<area>/…` by moving one regular document from `sources/_drop/` to a path that doesn't exist yet, with `lares file <from> <to>` ([design](../docs/architecture/core-cli-hooks.md#filing-a-document-into-sources-v061)). The command refuses an existing destination, a link, a folder or a path outside `sources/_drop/` and `sources/<area>/`, and edits no note or link.
- Agent hooks refuse `mv`, `git mv`, `cp`, redirects and file-tool writes into `sources/<area>/…` so that this is the one route. The owner is not limited in their own terminal.
