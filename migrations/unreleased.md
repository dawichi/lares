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

## Budgets that group categories (LARES-114)

Only for vaults with `finance-ledger`.

- **Two optional datasets:** `budgets` (one limit for several categories, with sub-limits) and `budget-limits` (each budget's limit and the month it starts). `categories.budget` says which budget a category counts toward.
- **Existing vaults:** nothing changes without them, and `monthly_limit` keeps working. The two files don't have to exist. Doctor shows one `dataset.missing-column` warning until `areas/finance-ledger/data/categories.csv` has the `budget` column: append `,budget` to the header and a `,` to every row, or ask the agent.
- **To start using them,** ask the agent which categories to group. It creates the two files as `areas/finance-ledger/AGENTS.md` describes.
- **Contract:** a dataset descriptor can carry `"lares:optional": true`, which lets its file be absent. A dataset without it must still have its file.
- **Affected paths:** `.lares/app/` (`core/src/`, `desktop/ui/src/`), `.lares/modules/finance-ledger/`, `.lares/schemas/datasets/finance-ledger.*` (`categories`, and the new `budgets` and `budget-limits`), `areas/finance-ledger/AGENTS.md` (merged with local edits). Rebuild the dashboard.

## `lares import --session` (LARES-116)

No manual step is needed.

- **`lares import`** accepts `--session <id>`, as its help and its error message already said. Before, with several agent sessions active, only the `LARES_SESSION` variable worked.
- **Affected paths:** `.lares/app/cli/src/import.ts`.

## Agent guard rails: `sed` on macOS and folders outside the vault (issue #3)

No manual step is needed.

- **`sed -i ''`** (the macOS way to edit in place without a backup file) works again on ordinary files. The hook took the empty argument for the vault root and refused the edit as a change to `sources/`. Edits to committed sources are still refused.
- **`sed -I`** (macOS) also edits in place, and is now refused on committed sources like `sed -i`.
- **Line breaks after a backslash** are read as the shell reads them, also inside double quotes. Before, a protected path split that way inside quotes was not recognised.
- **A write outside the vault** is refused with the next step: ask the owner, then `lares workspace add "<folder>"`. For paths with a `.git`, `.lares`, `.ssh` or `.gnupg` folder, it says approval doesn't help. What is allowed has not changed.
- **Affected paths:** `.lares/app/` (`core/src/bash-policy.ts`, `cli/src/hook.ts`, `cli/src/workspaces.ts`).
