# Contract fixtures

Small vaults that pin down how `lares doctor` reports data issues. They contain invented data only.

## How a fixture vault is composed

Each case is **not** a full vault. The test harness builds one in a temporary directory, in this order (later layers overwrite earlier ones):

1. `template/.lares/schemas/`: the core schemas, as a real vault would receive them.
2. `fixtures/base/`: a minimal valid vault (registries, one typed note, a two-dataset module with a foreign key).
3. `fixtures/<valid|invalid>/<case>/`: only the files that differ for this case. `expected.json` is not copied.

## `expected.json`

```json
{ "description": "…", "issues": [{ "code": "registry.row-invalid", "path": "loops.md", "line": 11 }] }
```

The doctor's error-severity issues must match this list **exactly** as a set of `(code, path, line)`. `line` is the 1-based line in the file (for a CSV record, the line where it starts). When `line` is omitted, any line matches.

## Issue codes

| Code | Meaning |
|---|---|
| `frontmatter.invalid-yaml` | Frontmatter is not valid YAML |
| `note.unknown-type` | `type:` names no schema |
| `note.schema-violation` | A typed note fails its JSON Schema |
| `registry.unknown-schema` | `schema:` names no registry schema |
| `registry.no-table` | A registry file has no table |
| `registry.missing-column` | A required column is absent (the rows are then not validated) |
| `registry.row-invalid` | A row fails its schema (type, enum, format, pattern) |
| `csv.malformed` | The CSV cannot be parsed (the dataset is then not validated) |
| `csv.ragged-row` | A record has a different field count than the header (only that record is skipped) |
| `dataset.missing-file` | A declared dataset's CSV file does not exist |
| `dataset.type-mismatch` | A value cannot be read as its field type |
| `dataset.constraint-violation` | A value breaks a constraint (required, enum, pattern, min/max, length, unique) |
| `dataset.duplicate-primary-key` | A primary key repeats (reported on the later row) |
| `dataset.foreign-key-violation` | A foreign key references no row in its target dataset |

LARES-003 moves this catalog into core as the single source of truth and links it from here.
