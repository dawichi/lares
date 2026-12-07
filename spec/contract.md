# Vault Contract

**Status:** Implemented in core (`template/.lares/app/core/src/`). The Table Schema subset below was approved by the maintainer ([Q-004](../docs/questions.md), 2026-12-07).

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

- **Descriptor keys:** `name` (must equal the file name and be namespaced `<module>.<name>`; the prefix is the owning module), `path` (vault-relative `.csv`), optional `title` and `description`, and `schema`. **Unknown keys are rejected** (`schema.invalid`) rather than silently ignored.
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
- **Header:** must contain exactly the declared fields, in any order. Missing or undeclared columns are a `dataset.header-mismatch` and the rows are not validated.
- **Failure isolation:**
  - A malformed CSV is not validated further, and foreign keys pointing at it are not checked.
  - A ragged record is skipped with `csv.ragged-row`.
  - A row with any error is excluded from the foreign-key targets.

Not supported in v1: other field types (`object`, `array`, `geopoint`, `duration`, …), field `format`, `trueValues`/`falseValues`, `decimalChar`/`groupChar`, `bareNumber`, `jsonSchema` constraints, inline `data`, remote paths, and dialects other than RFC 4180 comma CSV.
