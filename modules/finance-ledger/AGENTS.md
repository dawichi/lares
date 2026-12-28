# finance-ledger area

One household ledger. Data lives in `data/` as CSV and follows `.lares/schemas/datasets/finance-ledger.*`. Money is an exact decimal with a dot (`-12.50`), never rounded or converted.

- **Accounts** (`data/accounts.csv`) are `personal` or `business`, with a currency. Who holds an account is data: `data/account-holders.csv` (a joint account has several holders; the shares of an account add up to 1).
- **Never record a full account or card number**, only a reference such as "ending in 1234". The secret scan blocks full numbers.
- **Transactions** (`data/transactions.csv`): `amount` is negative for money leaving the account and positive for money arriving. Every row has a `source` (a statement line, a receipt, the user).
  - **A transfer between the user's own accounts** is two rows, each with `transfer` set to the other row's id. Transfers are not income or spending.
  - **A refund** keeps the category of what was bought, with a positive amount: it lowers that category's spending. It is not income.
  - **A one-off expense** (a new appliance, a repair) gets `exceptional: true`.
  - **`period`** (`YYYY-MM`) is the month a transaction counts for in the budget, only when it isn't the month of its `date`: rent for October charged on 2 November gets `2026-10`. Leave it empty otherwise, never change `date` for this, and ask the user when the month isn't clear. Imported rows can have it too. If the file has no `period` column yet, add it at the end of the header and an empty value to every row.
  - **`links`** may reference rows of other datasets, `<dataset>:<key>` separated by spaces (for example `media-log.games:G-001`).
- **Checkpoints** (`data/checkpoints.csv`) are statement balances at the end of a day. `lares doctor` checks that the transactions between two checkpoints add up to the difference. When they don't, find the missing or wrong row; never add a balancing row without the user's say-so.
- **Shared balances** (`data/shared.csv`): a `share` row means the debtor owes the creditor that amount; a `settlement` row records a payment back. Balances carry over month to month: never reset or write one off unless the user asks.
- **Categories** (`data/categories.csv`) are `expense` or `income`; `monthly_limit` (with `currency`) is a limit on that category alone, shown in the dashboard's budget page.
- **Budgets** put one limit on several categories. Use them when the user wants detailed categories and few limits; both files are optional.
  - `data/budgets.csv` (`id,name,currency,parent,kind`): `parent` makes it a sub-limit of another budget, one level deep, so its spending counts toward both. `kind` is empty or `variable`, `fixed` (rent, insurance), or `excluded` (not budgeted on purpose).
  - `data/budget-limits.csv` (`budget,from,limit`): **to change a limit, add a row** with the first month it applies to. Don't edit the old one: past months keep the limit they had.
  - `budget` in `data/categories.csv` names the most specific budget of an expense category. If the column isn't there yet, add it at the end of the header and an empty value to every row.
- **Imports.** Raw exports go to `sources/_drop/`, then into `sources/<bank>/` with `lares file sources/_drop/<name> sources/<bank>/<name> --session <key>`, to a path that doesn't exist yet (files in `sources/` are never edited or replaced afterwards). Update any note that named the file in `_drop/`.
  - A regular bank CSV: write a mapping in `mappings/<bank>.mapping.yaml` (see `mappings/README.md`), then run `lares import <mapping> <file>`: it previews first, and `--write` appends. Never edit imported rows by hand to make them fit; fix the mapping.
  - Anything a mapping can't express (PDF, spreadsheet, odd layouts): read it and write the rows yourself, with `source` naming the file and line or page.
  - Either way, run `lares doctor` afterwards.
- **Tax rules of a country** (VAT rates, filing calendars) belong in this vault's own notes, never in the module.
