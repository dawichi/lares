# finance-ledger

**Status:** Normative for the module `modules/finance-ledger/`, its import mappings and its built-in logic.

One ledger for a whole household: many accounts, each with one or more holders, each typed `personal` or `business`. Views filter by holder and type, so the household view and a freelancer's business view come from the same data. **Country-specific tax rules stay in user vaults**; upstream ships generic fields and an invented example bank. Business extras (clients, invoices, VAT lines) are a v1.x item.

## Datasets

All in `areas/finance-ledger/data/`, declared as `finance-ledger.<name>`. Money is an exact decimal string (`-12.50`); never a float.

| Dataset | Fields | Notes |
|---|---|---|
| `people` | id, name | Holders and the people in shared balances |
| `accounts` | id, name, type (`personal` \| `business`), currency (ISO 4217), institution? | A joint account is one with several holders |
| `account-holders` | account → accounts, person → people, share | Primary key (account, person). Shares of an account sum to 1 |
| `categories` | id, name, kind (`expense` \| `income`), monthly_limit?, currency? | `monthly_limit` drives the budget view; it needs `currency` |
| `transactions` | id, account → accounts, date, amount, description, category? → categories, transfer? → transactions, exceptional?, links?, import_key?, source, period? | The import target (below). `period` (`YYYY-MM`) is the month the row counts for in the budget, when it isn't the month of `date` |
| `checkpoints` | account → accounts, date, balance, source | Statement balances, end of day |
| `shared` | id, date, creditor → people, debtor → people, amount, kind (`share` \| `settlement`), transaction? → transactions, description | Who owes whom |

## Rules (built-in logic, `core/src/finance-ledger/`)

- **Sign:** `amount` is negative for money leaving the account, positive for money arriving.
- **Transfers between the user's own accounts:** both rows set `transfer` to the other row's id. Doctor checks the pair exists, points back, has opposite signs and, in the same currency, the same absolute amount. Transfers are excluded from income and spending totals.
- **Refunds net against their category:** spending in an expense category is the negated sum of its amounts, so a positive amount (a refund) lowers it. Income is counted only in `income` categories.
- **Exceptional expenses:** `exceptional: true` marks a one-off. The budget view shows totals with and without them.
- **Reconciliation:** for each account, consecutive checkpoints must satisfy `previous balance + sum(amounts after the previous date, up to and including this date) = this balance`. A difference is a doctor error naming the account, the dates and the difference. The first checkpoint is the opening balance.
- **Shared balances:** a running balance per pair of people, carried month to month. `share` rows add to what the debtor owes the creditor; `settlement` rows record a payment from debtor to creditor and reduce it. Nothing is ever reset or written off automatically. Derived monthly (`derived/finance-ledger/shared-balances.json`): opening, change and closing per pair and month.
- **Accounting period (LARES-113):** a transaction counts for its `period`, else for the month of its `date`. Rent for October charged on 2 November carries `2026-10`.
  - Every budget figure, average, month list and click-through uses it. Reconciliation, transfers and shared balances keep the bank date, because they follow the money.
  - Averages start at the ledger's first **bank** month. A late charge for the month before it doesn't add an almost empty month to every average; that month can still be selected.
  - Doctor warns (`ledger.period-far`) when `period` is more than 12 months from `date`.
  - An import leaves it empty, and setting it afterwards doesn't change the dedupe key.
- **Currencies:** totals are per currency; there is no exchange-rate conversion in v1.
- **Doctor issues** (on the row; errors, except the `ledger.period-far` warning): `ledger.transfer-mismatch`, `ledger.unreconciled` (with the difference), `ledger.holder-shares`, `ledger.shared-self` and `ledger.limit-currency`. Each checkpoint is checked against the one before it, so a mistake shows once, at the next statement.

## Links (`lares:links`, core contract)

A dataset field annotated `"lares:links": true` holds space-separated references `<dataset>:<key>` to rows of other datasets (for example `media-log.games:G-003`, or a user's own `car-costs:C-12`). Doctor checks each one: the dataset exists, has a single-field primary key, and has that row (`link.unknown-dataset`, `link.unknown-row`, `link.invalid`). One direction only: the linked dataset knows nothing about the ledger. `transactions.links` uses it.

## Imports

Two documented paths, both ending in the same schema validation and `lares doctor`:

1. **Mappings** for regular bank CSV exports, run by `lares import`.
   The target file must have a column for every field the import fills, optional ones included (the dedupe key is one): otherwise the import is refused.
2. **The user's agent** for anything a mapping can't express (PDF, XLS, odd layouts): it writes rows directly, through the pre-write hook like any other write.

### Mapping files (`*.mapping.yaml`)

Data, never code. Upstream ships one, for an invented bank: `.lares/modules/finance-ledger/importers/demo-bank.mapping.yaml`. Real bank mappings live in the user's vault, in `areas/finance-ledger/mappings/`. Two mappings with the same name are an error.

```yaml
name: demo-bank
target: finance-ledger.transactions     # must be a dataset marked as an import target
account: ACC-01                         # the account every row belongs to
input:
  encoding: utf-8                       # utf-8 | windows-1252
  delimiter: ";"
  skip: 0                               # lines before the header row
columns:
  date: { column: Date, format: DD/MM/YYYY }      # DD/MM/YYYY | MM/DD/YYYY | YYYY-MM-DD | DD.MM.YYYY
  description: { column: Description }
  amount: { column: Amount, decimal: ",", thousands: "." }
  # or: amount: { debit: Debit, credit: Credit, decimal: ",", thousands: "." }
dedupe: [date, amount, description]
```

- **Import targets:** a dataset descriptor marks itself with `"lares:import": { "key": "import_key", "source": "source" }`, naming the field that stores the dedupe key and the one that stores provenance. Only `finance-ledger.transactions` is marked upstream.
- **Dedupe key:** SHA-256 over the account, the `dedupe` fields' normalized values, and the row's occurrence number among identical rows of the same file. Re-importing a statement adds nothing; two identical purchases on one day stay two rows.
- **Errors are never skipped silently:** a row that fails to parse is reported with its file line and reason, and nothing is written while any row fails.

### `lares import <mapping> <file>`

- `<file>` must be inside the vault's `sources/`.
- Always shows a **dry-run preview** first: new rows, duplicates skipped, rows that failed to parse. `--write` appends.
- It appends **only** rows produced by the mapping engine, **only** to the mapping's target dataset, which must be a module dataset marked as an import target. There is no other write path.
- Before writing, it runs the **same functions** as `lares hook pre-write` (the path rules, the secret scan and contract validation), not copies.
- The write is atomic (temporary file, then rename).
- It records the written path for the turn-end commit, which carries a `Lares-Import: <mapping> <sha256 of the source file>` trailer, shown in the Changes view.

## Budget view (built into the dashboard)

A v1 exception (ADR 0015 amendment): the page is framework code in `desktop/ui`, registered only when finance-ledger is installed, and it reads only through the same read API and allow-list as every other view. Nothing vault-specific is hard-coded.

- Per expense category with a `monthly_limit`, for the selected month: spent vs the limit; the 3-month, 6-month and all-time monthly averages; exceptional expenses flagged, with "this month without them".
- The page opens on the last complete month, or without data for it on the latest one that isn't in the future.
- Clicking a month shows that month's transactions for the category: the ones its figure counts, so only those in the category's currency. A row shows its bank date and, when it counts for another month, which one.
- **Nothing is hidden (LARES-112).** Under the list, the page states the month's spending that no limit counts, by category (the category has no limit, or its limit is in another currency), and the rows without a category, money spent and money received apart. Neither is part of the totals. Income categories are not spending.
- Filters by holder and account type; totals per currency; transfers excluded; refunds netted.
- With a holder filter, a joint account counts at its full amount, not the holder's share, and the page says so, naming the joint accounts it includes. A share-weighted view is LARES-095 (v1.x).
