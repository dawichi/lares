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

## Secret-scan fixtures

`secrets/` holds true- and false-positive case tables for the secret scan; see [`secrets/README.md`](secrets/README.md).

## Adapter fixtures

`adapters/<agent>.json` maps native hook payloads to normalized `lares hook` events and normalized decisions back to native output. Payload shapes follow the agent's official documentation as of the date in the file.

## Platform fixtures

`platform/*.json` are case tables of recorded probe output (macOS, Linux and Windows) for the safety classifiers in core. The rules they pin down are in [`docs/security/platform-checks.md`](../docs/security/platform-checks.md). They are not vaults and are not composed.

## Issue codes

The catalog of codes and their meanings lives in core: [`template/.lares/app/core/src/issues.ts`](../template/.lares/app/core/src/issues.ts). A test checks that every code used here exists there.
