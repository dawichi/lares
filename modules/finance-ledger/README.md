# finance-ledger module

One ledger for a household: many accounts, each with one or more holders and a type (`personal` or `business`), the transactions, monthly limits on categories and budgets, statement checkpoints, and shared balances between people. Normative spec: `spec/finance-ledger.md` in the Lares repository.

| Installed file | From |
|---|---|
| `.lares/modules/finance-ledger/module.yaml`, `README.md` | this package (framework, tracked in `upstream.lock`) |
| `.lares/schemas/datasets/finance-ledger.<name>.resource.json` | `schemas/datasets/<name>.resource.json` |
| `areas/finance-ledger/AGENTS.md` | `AGENTS.md` (upstream file, merged on upgrade) |
| `areas/finance-ledger/status.md`, `data/*.csv`, `mappings/README.md` | `scaffold/` (created only when missing; then the user's) |

Datasets: `people`, `accounts`, `account-holders`, `categories`, `budgets` and `budget-limits` (both optional), `transactions` (the import target), `checkpoints` and `shared`.

Country-specific tax rules and real bank mappings belong in your vault, never in this package.
