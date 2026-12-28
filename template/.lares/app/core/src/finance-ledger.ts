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
  parseDecimal,
  sumDecimals,
  ZERO,
} from "./decimal.ts";
import { type DataIssue, issue } from "./issues.ts";
import type { DatasetRecord, DatasetRow, VaultSnapshot } from "./snapshot.ts";
import type { CellValue } from "./table-schema.ts";

export const LEDGER_MODULE = "finance-ledger";
const name = (n: string) => `${LEDGER_MODULE}.${n}`;

/**
 * The ledger's datasets whose file may not exist. Named here and not with `lares:optional` in their descriptors: an
 * upgrade is planned by the installed release, and v0.5.4 and earlier refuse a descriptor key they don't know.
 */
export const LEDGER_OPTIONAL_DATASETS: ReadonlySet<string> = new Set([name("budgets"), name("budget-limits")]);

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
  // An account that isn't there (a mistyped reference, or a row too invalid to read) has no currency: the foreign
  // key and the schema report it, and this check goes on without it.
  const currency = (account: string | undefined) => {
    const row = account === undefined ? undefined : accounts.get(account);
    return row === undefined ? undefined : str(row, "currency");
  };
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
  issues.push(...budgetIssues(datasets));
  return issues;
}

/** Budgets that can't be read as written (LARES-114). */
function budgetIssues(datasets: ReadonlyMap<string, DatasetRecord>): DataIssue[] {
  const issues: DataIssue[] = [];
  const budgets = datasets.get(name("budgets"));
  if (budgets === undefined) return issues;
  const byId = new Map((budgets.rows ?? []).map((b) => [str(b, "id"), b]));
  const limits = rowsOf(datasets, "budget-limits");
  for (const b of budgets.rows ?? []) {
    const id = str(b, "id") ?? "";
    const parentId = str(b, "parent");
    const parent = parentId === undefined ? undefined : byId.get(parentId);
    if (parent !== undefined) {
      const kind = str(b, "kind");
      const parentKind = str(parent, "kind") ?? "variable";
      const problem =
        parentId === id
          ? "it is its own parent"
          : str(parent, "parent") !== undefined
            ? `its parent ${parentId} has a parent too; only one level is supported`
            : str(parent, "currency") !== str(b, "currency")
              ? `it is in ${str(b, "currency")} and its parent ${parentId} in ${str(parent, "currency")}`
              : kind !== undefined && kind !== parentKind
                ? `it is ${kind} and its parent ${parentId} is ${parentKind}; leave its kind empty`
                : null;
      if (problem !== null) {
        issues.push(
          issue("ledger.budget-parent", budgets.path, `${id}: ${problem}`, { line: b.line, field: "parent" }),
        );
      }
    }
    const limited = limits.some((l) => str(l, "budget") === id && dec(l, "limit") !== undefined);
    const excluded = budgetKind(b, byId) === "excluded";
    if (limited !== excluded) continue;
    issues.push(
      issue(
        "ledger.budget-limit",
        budgets.path,
        excluded ? `${id} is excluded, so its limit is ignored` : `${id} has no limit in budget-limits.csv`,
        { line: b.line, field: "id" },
        "warning",
      ),
    );
  }
  const categories = datasets.get(name("categories"));
  for (const c of categories?.rows ?? []) {
    if (str(c, "budget") === undefined || str(c, "kind") !== "income") continue;
    issues.push(
      issue(
        "ledger.budget-income",
        categories?.path ?? budgets.path,
        `${str(c, "id")} is an income category; budgets count expenses only`,
        { line: c.line, field: "budget" },
      ),
    );
  }
  return issues;
}

export type BudgetKind = "variable" | "fixed" | "excluded";

/**
 * A budget's parent, one level up. A parent that has a parent itself (doctor reports it) is not followed, so a
 * loop can't make spending disappear: the budget stands on its own.
 */
function budgetParent(b: DatasetRow, byId: ReadonlyMap<string | undefined, DatasetRow>): DatasetRow | undefined {
  const id = str(b, "parent");
  const parent = id === undefined ? undefined : byId.get(id);
  return parent === undefined || str(parent, "parent") !== undefined ? undefined : parent;
}

/** A sub-budget has its parent's kind. */
function budgetKind(b: DatasetRow, byId: ReadonlyMap<string | undefined, DatasetRow>): BudgetKind {
  return (str(budgetParent(b, byId) ?? b, "kind") as BudgetKind | undefined) ?? "variable";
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
  /** The category's name; absent without one. */
  readonly category?: string;
  readonly exceptional: boolean;
  readonly line: number;
}

/**
 * Spending in these transactions, net of refunds: the amounts negated and added, so money back lowers it
 * (`-640.00` and `100.00` make `540.00`). Exact decimal arithmetic; a refund alone is negative.
 */
export function netSpending(items: readonly Pick<BudgetTransaction, "amount">[]): string {
  return money(negateDecimal(sumDecimals(items.map((t) => parseDecimal(t.amount) ?? ZERO))));
}

/** What a limit is set on: a budget (`budgets`), or a single category (`monthly_limit`). */
export interface LimitRef {
  readonly source: "budget" | "category";
  readonly id: string;
}

/** A limit in the selected month and the spending it counts. */
export interface BudgetLine extends LimitRef {
  readonly name: string;
  readonly kind: Exclude<BudgetKind, "excluded">;
  readonly currency: string;
  /** The selected month's limit. */
  readonly limit: string;
  /** Spending in the selected month: outflows minus refunds. Includes the lines inside. */
  readonly spent: string;
  readonly spentWithoutExceptional: string;
  readonly over: boolean;
  readonly exceptional: readonly BudgetTransaction[];
  /** Monthly averages over the last 3 and 6 months and all months, up to the selected one. */
  readonly average3: string;
  readonly average6: string;
  readonly averageAll: string;
  /**
   * Every month from the ledger's first bank date up to the selected one, oldest first, each with the limit it had
   * (`null`: none).
   */
  readonly months: readonly { readonly month: string; readonly spent: string; readonly limit: string | null }[];
  /** Sub-limits: their spending is already part of this line's, so they never add to a total. */
  readonly inside: readonly BudgetLine[];
  /** The month's spending that no line inside counts. */
  readonly rest: string;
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
  /** The limits that aren't inside another, budgets first. Only these add up to the month's totals. */
  readonly lines: readonly BudgetLine[];
  /**
   * Spending in the selected month that has a category but no limit counting it: neither the category nor its
   * budget has one, or it is in another currency. Largest first; income categories are left out. With `lines`,
   * `excluded` and `uncategorized`, every expense of the month is accounted for.
   */
  readonly unlimited: readonly UnlimitedSpending[];
  /** The same for categories whose budget is `excluded`: not budgeted on purpose. */
  readonly excluded: readonly UnlimitedSpending[];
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

/** A limit before its figures: which categories it counts, in which currency, and how much each month allows. */
interface Limit extends LimitRef {
  readonly name: string;
  readonly kind: BudgetKind;
  readonly currency: string;
  readonly categories: ReadonlySet<string>;
  /** The budgets it is part of, the nearest first. */
  readonly above: readonly Limit[];
  readonly at: (month: string) => Decimal | undefined;
}

/**
 * Every limit of the vault, and for each expense category the ones that count it, the most specific first: its own
 * `monthly_limit`, its budget, that budget's parent.
 */
function readLimits(snapshot: VaultSnapshot): { limits: Limit[]; chains: Map<string, Limit[]>; excluded: Set<string> } {
  const budgets = rowsOf(snapshot.datasets, "budgets");
  const byId = new Map(budgets.map((b) => [str(b, "id"), b]));
  const history = new Map<string, { from: string; limit: Decimal | undefined }[]>();
  for (const l of rowsOf(snapshot.datasets, "budget-limits")) {
    const id = str(l, "budget") ?? "";
    const list = history.get(id) ?? [];
    list.push({ from: str(l, "from") ?? "", limit: dec(l, "limit") });
    history.set(id, list);
  }
  const ofBudget = new Map<string | undefined, Limit & { categories: Set<string> }>();
  const readBudget = (b: DatasetRow) => {
    const id = str(b, "id") ?? "";
    const known = ofBudget.get(id);
    if (known !== undefined) return known;
    const steps = (history.get(id) ?? []).sort((x, y) => (x.from < y.from ? -1 : 1));
    const parent = budgetParent(b, byId);
    const limit: Limit & { categories: Set<string> } = {
      source: "budget",
      id,
      name: str(b, "name") ?? id,
      kind: budgetKind(b, byId),
      currency: str(b, "currency") ?? "",
      categories: new Set(),
      above: parent === undefined ? [] : [readBudget(parent)],
      // A limit holds from its month until the next row; an empty one ends it.
      at: (m) => steps.findLast((s) => s.from <= m)?.limit,
    };
    ofBudget.set(id, limit);
    return limit;
  };
  const limits: Limit[] = budgets.map(readBudget);
  const chains = new Map<string, Limit[]>();
  const excluded = new Set<string>();
  for (const c of rowsOf(snapshot.datasets, "categories")) {
    if (str(c, "kind") !== "expense") continue;
    const id = str(c, "id") ?? "";
    const own = ofBudget.get(str(c, "budget"));
    const chain: Limit[] = own === undefined ? [] : [own, ...own.above];
    for (const l of chain) ofBudget.get(l.id)?.categories.add(id);
    const isExcluded = chain[0]?.kind === "excluded";
    if (isExcluded) excluded.add(id);
    const limit = dec(c, "monthly_limit");
    const currency = str(c, "currency");
    // Not budgeted on purpose: the category's own limit is ignored too, whether its budget or the budget's parent
    // is the excluded one.
    if (!isExcluded && limit !== undefined && currency !== undefined) {
      const kind = chain[0]?.kind === "fixed" ? "fixed" : "variable";
      const single: Limit = {
        source: "category",
        id,
        name: str(c, "name") ?? id,
        kind,
        currency,
        categories: new Set([id]),
        above: [...chain],
        at: () => limit,
      };
      limits.push(single);
      chain.unshift(single);
    }
    chains.set(id, chain);
  }
  return { limits, chains, excluded };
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
  const names = categoryNames(snapshot);
  const { limits, chains, excluded } = readLimits(snapshot);

  const inForce = (l: Limit) => l.kind !== "excluded" && l.at(filter.month) !== undefined;
  const isCounted = (category: string, cur: string) =>
    (chains.get(category) ?? []).some((l) => l.currency === cur && inForce(l));
  // A limit goes inside the nearest budget above it that has one this month, in the same currency.
  const active = limits.filter(inForce);
  const parentOf = (l: Limit) => l.above.find((up) => up.currency === l.currency && inForce(up));
  const line = (l: Limit): BudgetLine => {
    const limit = l.at(filter.month) ?? ZERO;
    const byMonth = new Map<string, DatasetRow[]>();
    for (const r of rows) {
      if (!l.categories.has(str(r, "category") ?? "") || currency.get(str(r, "account") ?? "") !== l.currency) continue;
      const m = countedMonth(r);
      const list = byMonth.get(m) ?? [];
      list.push(r);
      byMonth.set(m, list);
    }
    const perMonth = span.map((m) => ({ month: m, spent: spentIn(byMonth.get(m) ?? []), limit: l.at(m) }));
    const selected = byMonth.get(filter.month) ?? [];
    const spent = spentIn(selected);
    const average = (n: number) => {
      const last = perMonth.slice(-n);
      return last.length === 0 ? "0.00" : money(divideDecimal(sumDecimals(last.map((m) => m.spent)), last.length));
    };
    const inside = active.filter((x) => parentOf(x) === l);
    const counted = new Set(inside.flatMap((x) => [...x.categories]));
    return {
      source: l.source,
      id: l.id,
      name: l.name,
      kind: l.kind === "fixed" ? "fixed" : "variable",
      currency: l.currency,
      limit: money(limit),
      spent: money(spent),
      spentWithoutExceptional: money(spentIn(selected.filter((r) => !bool(r, "exceptional")))),
      over: compareDecimal(spent, limit) > 0,
      exceptional: selected.filter((r) => bool(r, "exceptional")).map((r) => transaction(r, names)),
      average3: average(3),
      average6: average(6),
      averageAll: average(perMonth.length),
      months: perMonth.map((m) => ({
        month: m.month,
        spent: money(m.spent),
        limit: m.limit === undefined ? null : money(m.limit),
      })),
      inside: inside.map(line),
      rest: money(spentIn(selected.filter((r) => !counted.has(str(r, "category") ?? "")))),
    };
  };

  const income = new Set(
    rowsOf(snapshot.datasets, "categories")
      .filter((c) => str(c, "kind") === "income")
      .map((c) => str(c, "id")),
  );
  const uncategorized = new Map<string, { out: DatasetRow[]; in: DatasetRow[] }>();
  const outside = new Map<string, { id: string; cur: string; rows: DatasetRow[] }>();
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
    if (income.has(id) || isCounted(id, cur)) continue;
    const key = JSON.stringify([id, cur]);
    const entry = outside.get(key) ?? { id, cur, rows: [] };
    entry.rows.push(r);
    outside.set(key, entry);
  }
  const listed = (onPurpose: boolean): UnlimitedSpending[] =>
    [...outside.values()]
      .filter((u) => excluded.has(u.id) === onPurpose)
      .map((u) => ({ ...u, spent: spentIn(u.rows) }))
      .filter((u) => compareDecimal(u.spent, ZERO) !== 0)
      .sort((a, b) => compareDecimal(b.spent, a.spent) || (a.id < b.id ? -1 : 1))
      .map((u) => ({ id: u.id, name: names.get(u.id) ?? u.id, currency: u.cur, spent: money(u.spent) }));
  return {
    month: filter.month,
    lines: active.filter((l) => parentOf(l) === undefined).map(line),
    unlimited: listed(false),
    excluded: listed(true),
    uncategorized: [...uncategorized].map(([cur, list]) => ({
      currency: cur,
      spent: money(spentIn(list.out)),
      received: money(sumDecimals(list.in.map((r) => dec(r, "amount") ?? ZERO))),
    })),
    availableMonths,
    jointAccounts,
  };
}

function categoryNames(snapshot: VaultSnapshot): Map<string, string> {
  return new Map(
    rowsOf(snapshot.datasets, "categories").map((c) => [str(c, "id") ?? "", str(c, "name") ?? str(c, "id") ?? ""]),
  );
}

function transaction(r: DatasetRow, names: ReadonlyMap<string, string>): BudgetTransaction {
  const category = str(r, "category");
  return {
    id: str(r, "id") ?? "",
    date: str(r, "date") ?? "",
    month: countedMonth(r),
    account: str(r, "account") ?? "",
    amount: money(dec(r, "amount") ?? ZERO),
    description: str(r, "description") ?? "",
    ...(category !== undefined ? { category: names.get(category) ?? category } : {}),
    exceptional: bool(r, "exceptional"),
    line: r.line,
  };
}

/**
 * A limit's transactions in one month, for the budget page's click-through: the ones its figure counts (same
 * filter, no transfers, only the limit's currency).
 */
export function limitMonth(snapshot: VaultSnapshot, ref: LimitRef, filter: BudgetFilter): BudgetTransaction[] {
  const limit = readLimits(snapshot).limits.find((l) => l.source === ref.source && l.id === ref.id);
  if (limit === undefined) return [];
  const { rows, currency } = filteredTransactions(snapshot, filter);
  const names = categoryNames(snapshot);
  return rows
    .filter((r) => limit.categories.has(str(r, "category") ?? "") && countedMonth(r) === filter.month)
    .filter((r) => currency.get(str(r, "account") ?? "") === limit.currency)
    .map((r) => transaction(r, names))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.line - b.line));
}
