# Unreleased changes (to fold into the next release guide)

The maintainer moves these notes into `vX.Y.Z.md` before tagging the next release.

## Budget and optional dataset columns (LARES-112)

No manual step is needed.

- **Budget** states what its limits don't count: spending in categories without a limit or in another currency, and money in and out without a category. Before, spending in a category without a limit was not shown anywhere, and money received without a category looked like negative spending. A month's transactions now list only the ones in the category's currency, as its figure does.
- **Dataset files** may lack the column of an optional field. Doctor warns (`dataset.missing-column`) and reads the field as empty. Before, the whole file was rejected. A missing required column or an undeclared column is still an error.
- **`lares import`** refuses to run when the dataset file lacks a column the import fills.
- **Affected paths:** `.lares/app/` (`core/src/`, `cli/src/import.ts`, `desktop/ui/src/`), `.lares/skills/lares-doctor/SKILL.md`. Rebuild the dashboard.

## An accounting period on transactions (LARES-113)

Only for vaults with `finance-ledger`.

- **`transactions.period`** (optional, `YYYY-MM`) is the month a transaction counts for in the Budget page, when it isn't the month of its bank date. Reconciliation, transfers and shared balances keep the bank date.
- **Existing vaults:** every figure stays the same. Doctor shows one `dataset.missing-column` warning until `areas/finance-ledger/data/transactions.csv` has the column. To add it, ask the agent, or append `,period` to the header and a `,` to every row. `lares import` works either way.
- **Doctor** warns (`ledger.period-far`) when a period is more than 12 months from its date.
- **Affected paths:** `.lares/app/` (`core/src/`, `desktop/ui/src/`), `.lares/schemas/datasets/finance-ledger.transactions.resource.json`, `areas/finance-ledger/AGENTS.md` (merged with local edits). Rebuild the dashboard.
