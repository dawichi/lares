# Secret-scan fixtures

Case tables for the secret scan. Rules and policy: [`docs/security/secret-scan.md`](../../docs/security/secret-scan.md). All values are invented or published test values.

- `true-positives.json`: each `text` must produce exactly the listed rules.
- `false-positives.json`: each `text` must produce no finding.

`path` defaults to `notes/example.md`. A `%%` inside `text` is removed before scanning. It splits token-shaped values so that they never appear verbatim in the repository, where hosting providers' secret scanners would flag them.
