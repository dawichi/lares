/**
 * finance-ledger's built-in logic (LARES-050, spec/finance-ledger.md "Rules"; a v1 exception in the ADR 0015
 * amendment): doctor checks, shared balances and the budget figures. Pure; active only when the module's
 * datasets exist. All money is exact decimal arithmetic.
 */
import {
  compareDecimal,
  type Decimal,
  divideDecimal,
  formatFixed,
  negateDecimal,
  sumDecimals,
  ZERO,
} from "./decimal.ts";
import { type DataIssue, issue } from "./issues.ts";
import type { DatasetRecord, DatasetRow, VaultSnapshot } from "./snapshot.ts";
import type { CellValue } from "./table-schema.ts";

export const LEDGER_MODULE = "finance-ledger";
const name = (n: string) => `${LEDGER_MODULE}.${n}`;

const str = (row: DatasetRow, field: string): string | undefined => {
  const v = row.values.get(field);
  return v === undefined ? undefined : v.type === "string" || v.type === "date" ? String(v.value) : v.key;
};
const dec = (row: DatasetRow, field: string): Decimal | undefined => {
  const v: CellValue | undefined = row.values.get(field);
  return v !== undefined && (v.type === "number" || v.type === "integer") ? v.value : undefined;
};
const bool = (row: DatasetRow, field: string): boolean => {
  const v = row.values.get(field);
  return v?.type === "boolean" && v.value;
};
const money = (d: Decimal) => formatFixed(d, 2);
const rowsOf = (datasets: ReadonlyMap<string, DatasetRecord>, n: string) => datasets.get(name(n))?.rows ?? [];

/** The ledger's doctor checks, added to the snapshot's issues. */
export function ledgerIssues(datasets: ReadonlyMap<string, DatasetRecord>): DataIssue[] {
  const transactions = datasets.get(name("transactions"));
  if (transactions === undefined) return [];
  const issues: DataIssue[] = [];
  const accounts = new Map(rowsOf(datasets, "accounts").map((r) => [str(r, "id"), r]));
  const currency = (account: string | undefined) =>
    account === undefined ? undefined : str(accounts.get(account) as DatasetRow, "currency");
  const tx = transactions.rows ?? [];
  const byId = new Map(tx.map((r) => [str(r, "id"), r]));

  // Transfers between the user's own accounts: the pair points both ways, with opposite signs and, in one
  // currency, the same amount.
  for (const row of tx) {
    const other = str(row, "transfer");
    if (other === undefined) continue;
    const pair = byId.get(other);
    if (pair === undefined) continue; // the foreign key reports it
    const a = dec(row, "amount") ?? ZERO;
    const b = dec(pair, "amount") ?? ZERO;
    const problem =
      str(pair, "transfer") !== str(row, "id")
        ? `its pair ${other} doesn't point back (transfer: ${str(pair, "transfer") ?? "empty"})`
        : a.negative === b.negative
          ? `it and its pair ${other} have the same sign; one leaves an account, the other arrives`
          : currency(str(row, "account")) === currency(str(pair, "account")) &&
              compareDecimal(a, negateDecimal(b)) !== 0
            ? `${money(a)} and its pair's ${money(b)} don't match`
            : null;
    if (problem !== null) {
      issues.push(
        issue("ledger.transfer-mismatch", transactions.path, `Transfer ${str(row, "id")}: ${problem}`, {
          line: row.line,
          field: "transfer",
        }),
      );
    }
  }

  // Reconciliation: consecutive checkpoints of an account differ by exactly the transactions between them.
  const checkpoints = datasets.get(name("checkpoints"));
  const perAccount = new Map<string, DatasetRow[]>();
  for (const cp of checkpoints?.rows ?? []) {
    const acc = str(cp, "account") ?? "";
    perAccount.set(acc, [...(perAccount.get(acc) ?? []), cp]);
  }
  for (const [account, list] of perAccount) {
    const sorted = [...list].sort((x, y) => ((str(x, "date") ?? "") < (str(y, "date") ?? "") ? -1 : 1));
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1] as DatasetRow;
      const cur = sorted[i] as DatasetRow;
      const from = str(prev, "date") ?? "";
      const to = str(cur, "date") ?? "";
      const moved = sumDecimals(
        tx
          .filter((r) => str(r, "account") === account && (str(r, "date") ?? "") > from && (str(r, "date") ?? "") <= to)
          .map((r) => dec(r, "amount") ?? ZERO),
      );
      const expected = sumDecimals([dec(prev, "balance") ?? ZERO, moved]);
      const actual = dec(cur, "balance") ?? ZERO;
      if (compareDecimal(expected, actual) !== 0) {
        issues.push(
          issue(
            "ledger.unreconciled",
            checkpoints?.path ?? transactions.path,
            `${account} on ${to}: the statement says ${money(actual)}, but ${money(dec(prev, "balance") ?? ZERO)} on ${from} plus the transactions after it makes ${money(expected)} (difference ${money(sumDecimals([actual, negateDecimal(expected)]))})`,
            { line: cur.line, field: "balance" },
          ),
        );
      }
    }
  }

  // Holder shares of each account add up to 1.
  const holders = datasets.get(name("account-holders"));
  const shares = new Map<string, { line: number; values: Decimal[] }>();
  for (const h of holders?.rows ?? []) {
    const acc = str(h, "account") ?? "";
    const entry = shares.get(acc) ?? { line: h.line, values: [] };
    entry.values.push(dec(h, "share") ?? ZERO);
    shares.set(acc, entry);
  }
  for (const [acc, { line, values }] of shares) {
    const total = sumDecimals(values);
    if (compareDecimal(total, { negative: false, int: "1", frac: "" }) !== 0) {
      issues.push(
        issue(
          "ledger.holder-shares",
          holders?.path ?? transactions.path,
          `The holder shares of ${acc} add up to ${total.int}${total.frac ? `.${total.frac}` : ""}, not 1`,
          { line, field: "share" },
        ),
      );
    }
  }

  // A period far from the bank date is usually a typo: the money leaves the month it belongs to unseen.
  for (const row of tx) {
    const period = str(row, "period");
    const date = str(row, "date");
    if (period === undefined || date === undefined) continue;
    if (Math.abs(monthNumber(period) - monthNumber(date)) <= PERIOD_MONTHS) continue;
    issues.push(
      issue(
        "ledger.period-far",
        transactions.path,
        `${str(row, "id")}: period ${period} is more than ${PERIOD_MONTHS} months from its date, ${date}`,
        { line: row.line, field: "period" },
        "warning",
      ),
    );
  }

  // Shared balances are between two different people.
  const shared = datasets.get(name("shared"));
  for (const s of shared?.rows ?? []) {
    if (str(s, "creditor") === str(s, "debtor")) {
      issues.push(
        issue(
          "ledger.shared-self",
          shared?.path ?? transactions.path,
          `${str(s, "id")}: the creditor and the debtor are the same person`,
          { line: s.line, field: "debtor" },
        ),
      );
    }
  }

  // A monthly limit needs its currency.
  const categories = datasets.get(name("categories"));
  for (const c of categories?.rows ?? []) {
    if (dec(c, "monthly_limit") !== undefined && str(c, "currency") === undefined) {
      issues.push(
        issue(
          "ledger.limit-currency",
          categories?.path ?? transactions.path,
          `${str(c, "id")}: monthly_limit needs a currency`,
          { line: c.line, field: "currency" },
        ),
      );
    }
  }
  return issues;
}

const month = (date: string | undefined) => (date ?? "").slice(0, 7);

/** Doctor accepts a `period` up to this many months before or after the bank date. */
const PERIOD_MONTHS = 12;

/** A month (or a date's month) as a count of months, to measure distances. */
const monthNumber = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));

/**
 * The month a transaction counts for in the budget (LARES-113): its `period`, else its bank date's month.
 * Reconciliation, transfers and shared balances follow the bank date instead.
 */
const countedMonth = (r: DatasetRow): string => str(r, "period") ?? month(str(r, "date"));

function nextMonth(m: string): string {
  const [y, mm] = m.split("-").map(Number) as [number, number];
  return mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, "0")}`;
}

function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from; m <= to && out.length < 1200; m = nextMonth(m)) out.push(m);
  return out;
}

export interface SharedMonth {
  readonly month: string;
  readonly opening: string;
  readonly change: string;
  readonly closing: string;
}

export interface SharedPair {
  /** `owedTo` is owed the closing balance by `owedBy`; a negative balance means the reverse. */
  readonly owedTo: string;
  readonly owedBy: string;
  readonly months: readonly SharedMonth[];
}

/**
 * Running balances between people, month by month from each pair's first entry through `through` (a month,
 * `YYYY-MM`). Carried over every month, never reset: a settlement is the only thing that lowers a balance.
 */
export function sharedBalances(snapshot: VaultSnapshot, through: string): SharedPair[] {
  const byPair = new Map<string, DatasetRow[]>();
  for (const s of rowsOf(snapshot.datasets, "shared")) {
    const [a, b] = [str(s, "creditor") ?? "", str(s, "debtor") ?? ""].sort() as [string, string];
    if (a === b) continue;
    const key = `${a}\u0000${b}`;
    byPair.set(key, [...(byPair.get(key) ?? []), s]);
  }
  const pairs: SharedPair[] = [];
  for (const [key, rows] of [...byPair].sort(([x], [y]) => (x < y ? -1 : 1))) {
    const [owedTo, owedBy] = key.split("\u0000") as [string, string];
    // Positive: owedBy owes owedTo.
    const signed = (s: DatasetRow): Decimal => {
      const amount = dec(s, "amount") ?? ZERO;
      const towardOwedTo = str(s, "creditor") === owedTo;
      const share = str(s, "kind") === "share";
      return share === towardOwedTo ? amount : negateDecimal(amount);
    };
    const first = rows.map((r) => month(str(r, "date"))).sort()[0] ?? through;
    let balance = ZERO;
    const months: SharedMonth[] = [];
    for (const m of monthsBetween(first, through > first ? through : first)) {
      const change = sumDecimals(rows.filter((r) => month(str(r, "date")) === m).map(signed));
      const closing = sumDecimals([balance, change]);
      months.push({ month: m, opening: money(balance), change: money(change), closing: money(closing) });
      balance = closing;
    }
    pairs.push({ owedTo, owedBy, months });
  }
  return pairs;
}

export interface BudgetFilter {
  /** `YYYY-MM`. */
  readonly month: string;
  /** Only accounts this person holds. */
  readonly holder?: string;
  readonly accountType?: "personal" | "business";
}

export interface BudgetTransaction {
  readonly id: string;
  /** The bank date. */
  readonly date: string;
  /** The month it counts for, `YYYY-MM`: the bank date's, unless the row has a `period`. */
  readonly month: string;
  readonly account: string;
  readonly amount: string;
  readonly description: string;
  readonly exceptional: boolean;
  readonly line: number;
}

export interface BudgetCategory {
  readonly id: string;
  readonly name: string;
  readonly currency: string;
  readonly limit: string;
  /** Spending in the selected month: outflows minus refunds. */
  readonly spent: string;
  readonly spentWithoutExceptional: string;
  readonly over: boolean;
  readonly exceptional: readonly BudgetTransaction[];
  /** Monthly averages over the last 3 and 6 months and all months, up to the selected one. */
  readonly average3: string;
  readonly average6: string;
  readonly averageAll: string;
  /** Every month from the ledger's first bank date up to the selected one, oldest first. */
  readonly months: readonly { readonly month: string; readonly spent: string }[];
}

/** Spending in one category and currency that no limit counts. */
export interface UnlimitedSpending {
  readonly id: string;
  readonly name: string;
  readonly currency: string;
  readonly spent: string;
}

export interface Budget {
  readonly month: string;
  readonly categories: readonly BudgetCategory[];
  /**
   * Spending in the selected month that has a category but no limit counting it: the category has none, or its
   * limit is in another currency. Largest first; income categories are left out. With `categories` and
   * `uncategorized`, every expense of the month is accounted for.
   */
  readonly unlimited: readonly UnlimitedSpending[];
  /** The selected month's rows without a category, money out and money in kept apart. */
  readonly uncategorized: readonly { readonly currency: string; readonly spent: string; readonly received: string }[];
  /** The months that transactions count for, for the month picker. */
  readonly availableMonths: readonly string[];
  /**
   * With a holder filter: the included accounts that have more than one holder. v1 counts them at their full
   * amount, not the holder's share, and the page says so (share-weighted view: LARES-095).
   */
  readonly jointAccounts: readonly string[];
}

function filteredTransactions(
  snapshot: VaultSnapshot,
  filter: Omit<BudgetFilter, "month">,
): { rows: DatasetRow[]; currency: Map<string, string>; jointAccounts: string[] } {
  const accounts = rowsOf(snapshot.datasets, "accounts");
  const holders = rowsOf(snapshot.datasets, "account-holders");
  const allowed = new Set(
    accounts
      .filter((a) => filter.accountType === undefined || str(a, "type") === filter.accountType)
      .filter(
        (a) =>
          filter.holder === undefined ||
          holders.some((h) => str(h, "account") === str(a, "id") && str(h, "person") === filter.holder),
      )
      .map((a) => str(a, "id") ?? ""),
  );
  const currency = new Map(accounts.map((a) => [str(a, "id") ?? "", str(a, "currency") ?? ""]));
  // Transfers between the user's own accounts are neither income nor spending.
  const rows = rowsOf(snapshot.datasets, "transactions").filter(
    (r) => allowed.has(str(r, "account") ?? "") && str(r, "transfer") === undefined,
  );
  const holderCount = (id: string) => holders.filter((h) => str(h, "account") === id).length;
  const jointAccounts = filter.holder === undefined ? [] : [...allowed].filter((id) => holderCount(id) > 1).sort();
  return { rows, currency, jointAccounts };
}

/** The budget page's figures (spec/finance-ledger.md, Budget view). */
export function budget(snapshot: VaultSnapshot, filter: BudgetFilter): Budget {
  const { rows, currency, jointAccounts } = filteredTransactions(snapshot, filter);
  const all = rowsOf(snapshot.datasets, "transactions");
  // A transfer counts for no month, so its `period` opens none.
  const availableMonths = [
    ...new Set(all.map((r) => (str(r, "transfer") === undefined ? countedMonth(r) : month(str(r, "date"))))),
  ].sort();
  // Averages start at the first bank month. A late charge for the month before the ledger starts would otherwise
  // add an almost empty month to every category's average; that month is still shown when it is selected.
  const firstBank = [filter.month, ...all.map((r) => month(str(r, "date")))].sort()[0] ?? filter.month;
  const span = monthsBetween(firstBank, filter.month);
  const spentIn = (list: readonly DatasetRow[]) =>
    negateDecimal(sumDecimals(list.map((r) => dec(r, "amount") ?? ZERO)));
  const categories: BudgetCategory[] = [];
  const limited = new Set<string>();
  const categoryAndCurrency = (category: string, cur: string) => JSON.stringify([category, cur]);
  for (const c of rowsOf(snapshot.datasets, "categories")) {
    const limit = dec(c, "monthly_limit");
    const cur = str(c, "currency");
    if (str(c, "kind") !== "expense" || limit === undefined || cur === undefined) continue;
    const id = str(c, "id") ?? "";
    limited.add(categoryAndCurrency(id, cur));
    const mine = rows.filter((r) => str(r, "category") === id && currency.get(str(r, "account") ?? "") === cur);
    const perMonth = span.map((m) => ({ month: m, spent: spentIn(mine.filter((r) => countedMonth(r) === m)) }));
    const selected = mine.filter((r) => countedMonth(r) === filter.month);
    const spent = spentIn(selected);
    const exceptional = selected.filter((r) => bool(r, "exceptional"));
    const average = (n: number) => {
      const last = perMonth.slice(-n);
      return last.length === 0 ? "0.00" : money(divideDecimal(sumDecimals(last.map((m) => m.spent)), last.length));
    };
    categories.push({
      id,
      name: str(c, "name") ?? id,
      currency: cur,
      limit: money(limit),
      spent: money(spent),
      spentWithoutExceptional: money(spentIn(selected.filter((r) => !bool(r, "exceptional")))),
      over: compareDecimal(spent, limit) > 0,
      exceptional: exceptional.map((r) => transaction(r)),
      average3: average(3),
      average6: average(6),
      averageAll: average(perMonth.length),
      months: perMonth.map((m) => ({ month: m.month, spent: money(m.spent) })),
    });
  }
  const byId = new Map(rowsOf(snapshot.datasets, "categories").map((c) => [str(c, "id"), c]));
  const uncategorized = new Map<string, { out: DatasetRow[]; in: DatasetRow[] }>();
  const unlimited = new Map<string, { id: string; cur: string; rows: DatasetRow[] }>();
  for (const r of rows) {
    if (countedMonth(r) !== filter.month) continue;
    const cur = currency.get(str(r, "account") ?? "") ?? "";
    const id = str(r, "category");
    if (id === undefined) {
      const entry = uncategorized.get(cur) ?? { out: [], in: [] };
      (dec(r, "amount")?.negative === true ? entry.out : entry.in).push(r);
      uncategorized.set(cur, entry);
      continue;
    }
    const key = categoryAndCurrency(id, cur);
    const category = byId.get(id);
    if (limited.has(key) || (category !== undefined && str(category, "kind") === "income")) continue;
    const entry = unlimited.get(key) ?? { id, cur, rows: [] };
    entry.rows.push(r);
    unlimited.set(key, entry);
  }
  return {
    month: filter.month,
    categories,
    unlimited: [...unlimited.values()]
      .map((u) => ({ ...u, spent: spentIn(u.rows) }))
      .filter((u) => compareDecimal(u.spent, ZERO) !== 0)
      .sort((a, b) => compareDecimal(b.spent, a.spent) || (a.id < b.id ? -1 : 1))
      .map((u) => {
        const category = byId.get(u.id);
        return {
          id: u.id,
          name: (category && str(category, "name")) ?? u.id,
          currency: u.cur,
          spent: money(u.spent),
        };
      }),
    uncategorized: [...uncategorized].map(([cur, list]) => ({
      currency: cur,
      spent: money(spentIn(list.out)),
      received: money(sumDecimals(list.in.map((r) => dec(r, "amount") ?? ZERO))),
    })),
    availableMonths,
    jointAccounts,
  };
}

function transaction(r: DatasetRow): BudgetTransaction {
  return {
    id: str(r, "id") ?? "",
    date: str(r, "date") ?? "",
    month: countedMonth(r),
    account: str(r, "account") ?? "",
    amount: money(dec(r, "amount") ?? ZERO),
    description: str(r, "description") ?? "",
    exceptional: bool(r, "exceptional"),
    line: r.line,
  };
}

/**
 * A category's transactions in one month, for the budget page's click-through: the ones its figure counts (same
 * filter, no transfers, and only the category's currency when it has one).
 */
export function categoryMonth(snapshot: VaultSnapshot, category: string, filter: BudgetFilter): BudgetTransaction[] {
  const { rows, currency } = filteredTransactions(snapshot, filter);
  const row = rowsOf(snapshot.datasets, "categories").find((c) => str(c, "id") === category);
  const cur = row === undefined ? undefined : str(row, "currency");
  return rows
    .filter((r) => str(r, "category") === category && countedMonth(r) === filter.month)
    .filter((r) => cur === undefined || currency.get(str(r, "account") ?? "") === cur)
    .map(transaction)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.line - b.line));
}
