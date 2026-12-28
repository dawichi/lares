/**
 * Finance-ledger rules on the small original demo ledger, with exact budget and reconciliation assertions.
 * The larger rehearsal ledger is checked separately without replacing its files.
 */

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  type BudgetFilter,
  type BudgetLine,
  budget,
  buildSnapshot,
  limitMonth,
  netSpending,
  sharedBalances,
  type VaultPath,
  type VaultSnapshot,
} from "../template/.lares/app/core/src/index.ts";
import { DEMO_VAULT, FIXTURES, readTree } from "./helpers.ts";

const DATA = "areas/finance-ledger/data/";
const rehearsal = await readTree(DEMO_VAULT);
const demo = await readTree(join(FIXTURES, "finance-baseline"), new Map(rehearsal));
// The small ledger has no budgets, as a vault from before they existed: the two files don't exist.
for (const name of ["budgets.csv", "budget-limits.csv"]) demo.delete(`areas/finance-ledger/data/${name}` as VaultPath);

const categoryMonth = (s: VaultSnapshot, id: string, filter: BudgetFilter) =>
  limitMonth(s, { source: "category", id }, filter);

/** The demo vault with some ledger files edited: `edit(path, text)` returns the new text. */
function edited(changes: Record<string, (text: string) => string>): VaultSnapshot {
  const files = new Map(demo);
  for (const [name, change] of Object.entries(changes)) {
    const path = `${DATA}${name}` as VaultPath;
    files.set(path, change(files.get(path) ?? ""));
  }
  return buildSnapshot(files);
}

const codes = (s: VaultSnapshot) => s.issues.map((i) => `${i.code} ${i.path}:${i.line ?? ""}`);
const demoSnapshot = buildSnapshot(demo);

describe("doctor checks", () => {
  test("the demo ledger is clean: transfers pair up, every checkpoint reconciles", () => {
    expect(codes(demoSnapshot)).toEqual([]);
    expect(codes(buildSnapshot(rehearsal))).toEqual([]);
  });

  test("a transfer whose pair doesn't point back", () => {
    const s = edited({
      "transactions.csv": (t) => t.replace(",To household account,,T-0006,", ",To household account,,T-0007,"),
    });
    expect(codes(s)).toContain(`ledger.transfer-mismatch ${DATA}transactions.csv:6`);
  });

  test("a transfer to an account that doesn't exist is reported, not a crash", () => {
    // One half names an account that isn't there; then both halves do.
    const one = edited({ "transactions.csv": (t) => t.replace("T-0006,ACC-02,", "T-0006,ACC-99,") });
    expect(codes(one)).toContain(`dataset.foreign-key-violation ${DATA}transactions.csv:7`);
    // The unknown account has no currency to compare amounts in, so the pair isn't also called a mismatch.
    expect(codes(one).filter((c) => c.startsWith("ledger.transfer-mismatch"))).toEqual([]);
    const both = edited({
      "transactions.csv": (t) =>
        t.replace("T-0005,ACC-01,", "T-0005,ACC-98,").replace("T-0006,ACC-02,", "T-0006,ACC-99,"),
    });
    expect(codes(both)).toContain(`dataset.foreign-key-violation ${DATA}transactions.csv:6`);
    expect(codes(both)).toContain(`dataset.foreign-key-violation ${DATA}transactions.csv:7`);
  });

  test("an invalid or missing account row doesn't stop the checks on transfers and the budget", () => {
    // The account is invalid (no currency, a type that doesn't exist); then it is gone.
    for (const row of ["ACC-02,Household account,savings,,Demo Bank", ""]) {
      const s = edited({
        "accounts.csv": (t) => t.replace(/^ACC-02,.*$/m, row).replace(/\n\n/, "\n"),
      });
      expect(codes(s).some((c) => c.startsWith("dataset."))).toBe(true);
      expect(() => budget(s, { month: "2026-08" })).not.toThrow();
    }
  });

  test("a transfer with a different amount on each side also breaks reconciliation", () => {
    const s = edited({ "transactions.csv": (t) => t.replace("ACC-02,2026-08-15,300.00", "ACC-02,2026-08-15,290.00") });
    const found = codes(s);
    expect(found).toContain(`ledger.transfer-mismatch ${DATA}transactions.csv:6`);
    // Only the next checkpoint: each checkpoint is checked against the one before it.
    expect(found.filter((c) => c.startsWith("ledger.unreconciled"))).toEqual([
      `ledger.unreconciled ${DATA}checkpoints.csv:7`,
    ]);
    const message = s.issues.find((i) => i.code === "ledger.unreconciled")?.message ?? "";
    expect(message).toContain("difference 10.00");
  });

  test("a missing transaction shows as a reconciliation difference on the next checkpoint", () => {
    const s = edited({
      "transactions.csv": (t) =>
        t
          .split("\n")
          .filter((l) => !l.startsWith("T-0018,"))
          .join("\n"),
    });
    const issue = s.issues.find((i) => i.code === "ledger.unreconciled");
    expect(issue?.message).toBe(
      "ACC-01 on 2026-09-30: the statement says 4045.86, but 1500.00 on 2026-07-31 plus the transactions after it makes 4685.86 (difference -640.00)",
    );
  });

  test("holder shares that don't add up to 1, a person owing themselves, a limit without a currency", () => {
    const s = edited({
      "account-holders.csv": (t) => t.replace("ACC-02,P-02,0.5", "ACC-02,P-02,0.6"),
      "shared.csv": (t) => t.replace("S-001,2026-08-09,P-01,P-02", "S-001,2026-08-09,P-01,P-01"),
      "categories.csv": (t) => t.replace("games,Games,expense,40.00,EUR", "games,Games,expense,40.00,"),
    });
    expect(codes(s)).toEqual(
      expect.arrayContaining([
        `ledger.holder-shares ${DATA}account-holders.csv:3`,
        `ledger.shared-self ${DATA}shared.csv:2`,
        `ledger.limit-currency ${DATA}categories.csv:5`,
      ]),
    );
  });
});

describe("shared balances", () => {
  test("carried month to month, lowered only by a settlement, never reset", () => {
    const [pair] = sharedBalances(demoSnapshot, "2027-02");
    expect(pair?.owedTo).toBe("P-01");
    expect(pair?.owedBy).toBe("P-02");
    expect(pair?.months.map((m) => [m.month, m.opening, m.change, m.closing])).toEqual([
      ["2026-08", "0.00", "19.25", "19.25"],
      ["2026-09", "19.25", "-19.25", "0.00"],
      ["2026-10", "0.00", "30.00", "30.00"],
      ["2026-11", "30.00", "30.85", "60.85"],
      ["2026-12", "60.85", "0.00", "60.85"],
      ["2027-01", "60.85", "0.00", "60.85"],
      ["2027-02", "60.85", "0.00", "60.85"],
    ]);
  });

  test("a share the other way round counts against the first person", () => {
    const s = edited({
      "shared.csv": (t) => `${t}S-006,2026-12-02,P-02,P-01,80.00,share,,Robin's half of the electricity bill\n`,
    });
    expect(sharedBalances(s, "2026-12")[0]?.months.at(-1)?.closing).toBe("-19.15");
  });
});

describe("budget figures", () => {
  const category = (s: VaultSnapshot, month: string, id: string, filter: object = {}) =>
    budget(s, { month, ...filter }).lines.find((c) => c.id === id);

  test("spending vs limit with 3-month, 6-month and all-time averages; transfers are not spending", () => {
    const groceries = category(demoSnapshot, "2026-11", "groceries");
    expect(groceries).toMatchObject({ spent: "230.00", limit: "320.00", over: false });
    // Aug 278.35, Sep 244.50, Oct 206.15, Nov 230.00.
    expect([groceries?.average3, groceries?.average6, groceries?.averageAll]).toEqual(["226.88", "239.75", "239.75"]);
    expect(groceries?.months.map((m) => m.month)).toEqual(["2026-08", "2026-09", "2026-10", "2026-11"]);
  });

  test("a refund nets against its category, and is not income", () => {
    expect(category(demoSnapshot, "2026-10", "home")?.spent).toBe("35.00");
  });

  test("an exceptional expense is flagged, with the month's figure without it", () => {
    const home = category(demoSnapshot, "2026-09", "home");
    expect(home).toMatchObject({ spent: "640.00", spentWithoutExceptional: "0.00", over: true });
    expect(home?.exceptional.map((t) => [t.id, t.amount, t.description])).toEqual([
      ["T-0018", "-640.00", "Washing machine"],
    ]);
  });

  test("an exceptional refund nets against the exceptional spending, as every other refund does", () => {
    const refunded = edited({
      "transactions.csv": (t) => `${t.trimEnd()}\nT-9001,ACC-01,2026-09-20,100.00,Part refund,home,,true,,,Robin,\n`,
    });
    const home = category(refunded, "2026-09", "home");
    expect(home).toMatchObject({ spent: "540.00", spentWithoutExceptional: "0.00" });
    expect(home?.exceptional.map((t) => t.amount)).toEqual(["-640.00", "100.00"]);
    // 640 spent, 100 back: 540, so the month without it is the month's spending less 540, not less 740.
    expect(netSpending(home?.exceptional ?? [])).toBe("540.00");
    expect(netSpending([])).toBe("0.00");
    // A refund alone is negative spending.
    expect(netSpending(home?.exceptional.slice(1) ?? [])).toBe("-100.00");
  });

  test("filters by holder and account type", () => {
    // The housemate holds only the household account.
    expect(category(demoSnapshot, "2026-11", "groceries", { holder: "P-02" })?.spent).toBe("148.60");
    expect(category(demoSnapshot, "2026-11", "eating-out", { holder: "P-02" })?.spent).toBe("0.00");
    expect(
      budget(demoSnapshot, { month: "2026-11", accountType: "business" }).lines.every((c) => c.spent === "0.00"),
    ).toBe(true);
  });

  test("a holder filter names the joint accounts it counts at full amount", () => {
    expect(budget(demoSnapshot, { month: "2026-11", holder: "P-01" }).jointAccounts).toEqual(["ACC-02"]);
    expect(budget(demoSnapshot, { month: "2026-11", holder: "P-01", accountType: "business" }).jointAccounts).toEqual(
      [],
    );
    expect(budget(demoSnapshot, { month: "2026-11" }).jointAccounts).toEqual([]);
  });

  test("a month's transactions for a category, for the click-through", () => {
    expect(
      categoryMonth(demoSnapshot, "eating-out", { month: "2026-12" }).map((t) => [t.date, t.amount, t.description]),
    ).toEqual([
      ["2026-12-05", "-44.10", "Noodle Bar"],
      ["2026-12-05", "-3.20", "Coffee Cart"],
      ["2026-12-05", "-3.20", "Coffee Cart"],
    ]);
  });

  test("spending no limit counts is listed, not hidden", () => {
    // The limit on groceries is removed: the category leaves the list, its spending doesn't.
    const s = edited({
      "categories.csv": (t) => t.replace("groceries,Groceries,expense,320.00,EUR", "groceries,Groceries,expense,,"),
    });
    const b = budget(s, { month: "2026-11" });
    expect(b.lines.map((c) => c.id)).not.toContain("groceries");
    expect(b.unlimited).toContainEqual({ id: "groceries", name: "Groceries", currency: "EUR", spent: "230.00" });
    // Income is not spending, and a category with a limit is counted by it.
    expect(b.unlimited.map((u) => u.id)).not.toContain("salary");
    expect(budget(demoSnapshot, { month: "2026-11" }).unlimited.map((u) => u.id)).not.toContain("groceries");
    // The same filters apply.
    expect(budget(s, { month: "2026-11", holder: "P-02" }).unlimited).toEqual([
      { id: "groceries", name: "Groceries", currency: "EUR", spent: "148.60" },
    ]);
  });

  test("another currency is outside a category's limit: not in its figure or its transactions, but listed", () => {
    const s = edited({
      "accounts.csv": (t) => `${t.trimEnd()}\nACC-90,Travel card,personal,USD,Demo Bank\n`,
      "account-holders.csv": (t) => `${t.trimEnd()}\nACC-90,P-01,1\n`,
      "transactions.csv": (t) => `${t.trimEnd()}\nT-9001,ACC-90,2026-11-20,-99.00,Airport shop,groceries,,,,,Robin,\n`,
    });
    expect(codes(s)).toEqual([]);
    const listed = categoryMonth(s, "groceries", { month: "2026-11" });
    expect(listed.map((t) => t.id)).not.toContain("T-9001");
    expect(listed).toEqual(categoryMonth(demoSnapshot, "groceries", { month: "2026-11" }));
    expect(category(s, "2026-11", "groceries")?.spent).toBe("230.00");
    expect(budget(s, { month: "2026-11" }).unlimited).toContainEqual({
      id: "groceries",
      name: "Groceries",
      currency: "USD",
      spent: "99.00",
    });
  });

  test("without a category, money in is not shown as negative spending", () => {
    const s = edited({
      "transactions.csv": (t) =>
        `${t.trimEnd()}\nT-9001,ACC-01,2026-11-20,500.00,Money in,,,,,,Robin,\nT-9002,ACC-01,2026-11-21,-12.50,Money out,,,,,,Robin,\n`,
    });
    expect(budget(s, { month: "2026-11" }).uncategorized).toEqual([
      { currency: "EUR", spent: "12.50", received: "500.00" },
    ]);
  });

  test("a ledger file without an optional column still counts every row, with a warning", () => {
    const s = edited({
      "transactions.csv": (t) =>
        t
          // links, the fourth column from the end (an earlier field may hold a quoted comma).
          .split("\n")
          .map((l) => l.replace(/,[^,]*(,[^,]*,[^,]*,[^,]*)$/, "$1"))
          .join("\n"),
    });
    expect(s.issues.map((i) => [i.code, i.severity, i.line])).toEqual([["dataset.missing-column", "warning", 1]]);
    expect(budget(s, { month: "2026-11" })).toEqual(budget(demoSnapshot, { month: "2026-11" }));
  });

  test("a charge with a period counts for that month in the figures, the averages and the transactions", () => {
    // October's design software, charged on 2 November; November's keeps its date.
    const late = (period: string) =>
      edited({
        "categories.csv": (t) => t.replace(/^(business-tools,.*,expense),.*$/m, "$1,40.00,EUR,"),
        "transactions.csv": (t) =>
          t.replace(
            /T-0029,ACC-03,2026-10-30,(.*),\n/,
            (_, rest: string) => `T-0029,ACC-03,2026-11-02,${rest},${period}\n`,
          ),
      });
    const spent = (s: VaultSnapshot) => category(s, "2026-11", "business-tools")?.months.map((m) => m.spent);
    expect(spent(late(""))).toEqual(["0.00", "0.00", "0.00", "58.00"]);
    const s = late("2026-10");
    expect(spent(s)).toEqual(["0.00", "0.00", "29.00", "29.00"]);
    expect(category(s, "2026-10", "business-tools")).toMatchObject({ spent: "29.00", average3: "9.67" });
    expect(category(late(""), "2026-10", "business-tools")?.average3).toBe("0.00");
    // The bank date stays visible next to the month it counts for.
    expect(
      categoryMonth(s, "business-tools", { month: "2026-10" }).map((t) => [t.id, t.date, t.month, t.amount]),
    ).toEqual([["T-0029", "2026-11-02", "2026-10", "-29.00"]]);
    expect(categoryMonth(s, "business-tools", { month: "2026-11" }).map((t) => t.id)).toEqual(["T-0039"]);
  });

  test("a period also moves spending no limit counts and rows without a category", () => {
    const s = edited({
      "categories.csv": (t) => t.replace("groceries,Groceries,expense,320.00,EUR", "groceries,Groceries,expense,,"),
      "transactions.csv": (t) =>
        `${t.trimEnd()}\nT-9001,ACC-01,2027-01-02,-10.00,Late shop,groceries,,,,,Robin,2026-12\nT-9002,ACC-01,2027-01-03,-5.00,Late charge,,,,,,Robin,2026-12\n`,
    });
    const december = budget(s, { month: "2026-12" });
    expect(december.unlimited.find((u) => u.id === "groceries")?.spent).toBe("68.30");
    expect(december.uncategorized).toEqual([{ currency: "EUR", spent: "5.00", received: "0.00" }]);
    expect(december.availableMonths.at(-1)).toBe("2026-12");
    expect(budget(s, { month: "2027-01" })).toMatchObject({ unlimited: [], uncategorized: [] });
  });

  test("a period before the ledger starts can be selected, and leaves every other month's averages alone", () => {
    const s = edited({
      "transactions.csv": (t) =>
        `${t.trimEnd()}\nT-9001,ACC-01,2026-08-02,-50.00,July shop,groceries,,,,,Robin,2026-07\n`,
    });
    expect(budget(s, { month: "2026-07" }).availableMonths[0]).toBe("2026-07");
    expect(category(s, "2026-07", "groceries")).toMatchObject({ spent: "50.00", averageAll: "50.00" });
    expect(category(s, "2026-11", "groceries")).toEqual(category(demoSnapshot, "2026-11", "groceries"));
  });

  test("reconciliation, transfers and shared balances keep the bank date", () => {
    const withPeriods = edited({
      "transactions.csv": (t) => t.replace(/^(T-00(?:0[5-9]|1\d),.*),$/gm, "$1,2026-10"),
    });
    expect(
      withPeriods.datasets.get("finance-ledger.transactions")?.rows?.filter((r) => r.values.has("period")),
    ).toHaveLength(15);
    expect(codes(withPeriods)).toEqual([]);
    expect(sharedBalances(withPeriods, "2026-12")).toEqual(sharedBalances(demoSnapshot, "2026-12"));
    // A transfer is not spending in any month, so its period opens none.
    const transfer = edited({
      "transactions.csv": (t) => t.replace(/^(T-000[56],.*),$/gm, "$1,2027-03"),
    });
    expect(budget(transfer, { month: "2026-11" })).toEqual(budget(demoSnapshot, { month: "2026-11" }));
  });

  test("a period more than 12 months from the date is a warning, in either direction", () => {
    const at = (period: string) =>
      edited({ "transactions.csv": (t) => t.replace(/^(T-0021,.*),$/m, `$1,${period}`) }).issues.map((i) => [
        i.code,
        i.severity,
        i.line,
        i.field,
      ]);
    // T-0021 is dated 2026-10-05.
    const far = [["ledger.period-far", "warning", 22, "period"]];
    expect(at("2025-10")).toEqual([]);
    expect(at("2027-10")).toEqual([]);
    expect(at("2025-09")).toEqual(far);
    expect(at("2027-11")).toEqual(far);
  });

  test("a ledger from before the period column has the same figures", () => {
    const s = edited({ "transactions.csv": (t) => t.replace(/,(period)?$/gm, "") });
    expect(s.issues.map((i) => [i.code, i.severity])).toEqual([["dataset.missing-column", "warning"]]);
    for (const month of ["2026-08", "2026-10", "2026-12"]) {
      expect(budget(s, { month })).toEqual(budget(demoSnapshot, { month }));
    }
  });

  test("nothing is hard-coded: a vault without the module has no budget categories", () => {
    const files = new Map([...demo].filter(([p]) => !p.includes("finance-ledger")));
    const s = buildSnapshot(files);
    expect(budget(s, { month: "2026-11" }).lines).toEqual([]);
    expect(sharedBalances(s, "2026-11")).toEqual([]);
  });
});

describe("budgets that group categories", () => {
  interface Groups {
    readonly budgets: readonly string[];
    readonly limits: readonly string[];
    /** Category id → its budget. */
    readonly members?: Readonly<Record<string, string>>;
    /** Categories whose own `monthly_limit` is removed. */
    readonly unlimited?: readonly string[];
    readonly transactions?: readonly string[];
    readonly accounts?: readonly string[];
  }
  function grouped(g: Groups): VaultSnapshot {
    const files = new Map(demo);
    const at = (name: string) => `${DATA}${name}` as VaultPath;
    files.set(at("budgets.csv"), `${["id,name,currency,parent,kind", ...g.budgets].join("\n")}\n`);
    files.set(at("budget-limits.csv"), `${["budget,from,limit", ...g.limits].join("\n")}\n`);
    const categories = (files.get(at("categories.csv")) ?? "").trimEnd().split("\n");
    files.set(
      at("categories.csv"),
      `${categories
        .map((line, i) => {
          const [id = "", name, kind, limit, currency] = line.split(",");
          if (i === 0) return line;
          const own = g.unlimited?.includes(id) ? ["", ""] : [limit, currency];
          return [id, name, kind, ...own, g.members?.[id] ?? ""].join(",");
        })
        .join("\n")}\n`,
    );
    for (const [name, extra] of [
      ["transactions.csv", g.transactions],
      ["accounts.csv", g.accounts],
    ] as const) {
      if (extra) files.set(at(name), `${(files.get(at(name)) ?? "").trimEnd()}\n${extra.join("\n")}\n`);
    }
    return buildSnapshot(files);
  }
  const leisure: Groups = {
    budgets: ["leisure,Leisure,EUR,,", "play,Play,EUR,leisure,"],
    limits: ["leisure,2026-08,300", "leisure,2026-11,100", "play,2026-08,25"],
    // Eating out keeps its own limit; transport has none, and counts only toward leisure.
    members: { "eating-out": "leisure", transport: "leisure", games: "play" },
    unlimited: ["transport", "games"],
  };
  const NOVEMBER = { month: "2026-11" };
  const shape = (lines: readonly BudgetLine[]): unknown[] =>
    lines.map((l) => [`${l.source}:${l.id}`, l.spent, l.limit, ...(l.inside.length > 0 ? [shape(l.inside)] : [])]);
  const cents = (value: string) => Math.round(Number(value) * 100);

  test("sub-limits are inside their budget: spending counts toward both, and once in the total", () => {
    const s = grouped(leisure);
    expect(codes(s)).toEqual([]);
    const b = budget(s, NOVEMBER);
    expect(shape(b.lines)).toEqual([
      [
        "budget:leisure",
        "126.74",
        "100.00",
        [
          ["budget:play", "19.99", "25.00"],
          ["category:eating-out", "61.75", "120.00"],
        ],
      ],
      ["category:groceries", "230.00", "320.00"],
      ["category:home", "0.00", "150.00"],
    ]);
    expect(b.lines[0]).toMatchObject({ over: true, rest: "45.00", kind: "variable" });
    // Every expense of the month is in exactly one place.
    const spent = [...b.lines, ...b.unlimited].reduce((total, l) => total + cents(l.spent), 0);
    const all = [...demo].find(([p]) => p.endsWith("transactions.csv"))?.[1].split("\n") ?? [];
    const november = all
      .filter((l) => l.includes(",2026-11-") && !/T-003[045],|T-0038,/.test(l))
      .reduce((total, l) => total - cents(/,(-?\d+\.\d\d),/.exec(l)?.[1] ?? "0"), 0);
    expect(spent).toBe(november);
  });

  test("a month of a budget lists the transactions of all its categories, naming each", () => {
    const s = grouped(leisure);
    expect(
      limitMonth(s, { source: "budget", id: "leisure" }, NOVEMBER).map((t) => [t.id, t.category, t.amount]),
    ).toEqual([
      ["T-0032", "Transport", "-45.00"],
      ["T-0033", "Eating out", "-61.75"],
      ["T-0036", "Games", "-19.99"],
    ]);
    expect(limitMonth(s, { source: "budget", id: "play" }, NOVEMBER).map((t) => t.id)).toEqual(["T-0036"]);
    expect(limitMonth(s, { source: "budget", id: "nothing" }, NOVEMBER)).toEqual([]);
  });

  test("a new limit leaves past months alone", () => {
    const s = grouped(leisure);
    const months = budget(s, NOVEMBER).lines[0]?.months.map((m) => m.limit);
    expect(months).toEqual(["300.00", "300.00", "300.00", "100.00"]);
    expect(budget(s, { month: "2026-10" }).lines[0]).toMatchObject({ id: "leisure", limit: "300.00", over: false });
  });

  test("without a limit that month, a budget counts nothing and its sub-limits stand on their own", () => {
    for (const limits of [
      ["leisure,2026-12,300", "play,2026-08,25"],
      ["leisure,2026-08,300", "leisure,2026-11,", "play,2026-08,25"],
    ]) {
      const s = grouped({ ...leisure, limits });
      expect(codes(s)).toEqual([]);
      const b = budget(s, NOVEMBER);
      expect(b.lines.map((l) => l.id)).toEqual(["play", "groceries", "eating-out", "home"]);
      expect(b.unlimited.map((u) => [u.id, u.spent])).toEqual([
        ["transport", "45.00"],
        ["business-tools", "29.00"],
      ]);
    }
  });

  test("a sub-budget without categories yet is still inside its parent, so its limit isn't added to the total", () => {
    const s = grouped({ ...leisure, members: { "eating-out": "leisure", transport: "leisure" } });
    const b = budget(s, NOVEMBER);
    expect(b.lines.map((l) => l.id)).not.toContain("play");
    expect(b.lines[0]?.inside.map((l) => l.id)).toContain("play");
  });

  test("an excluded budget is named apart: not a limit, and not spending someone forgot to limit", () => {
    const s = grouped({
      budgets: ["work,Work,EUR,,excluded", "tools,Tools,EUR,work,"],
      limits: [],
      members: { "business-tools": "tools", transport: "work" },
      unlimited: ["transport"],
    });
    expect(codes(s)).toEqual([]);
    const b = budget(s, NOVEMBER);
    expect(b.excluded.map((u) => [u.id, u.spent])).toEqual([
      ["transport", "45.00"],
      ["business-tools", "29.00"],
    ]);
    expect(b.unlimited).toEqual([]);
    expect(b.lines.map((l) => l.source)).not.toContain("budget");
  });

  test("a category's own monthly_limit is ignored in an excluded budget, directly or through its parent", () => {
    // Transport keeps its limit of 60 in the file; its spending is 45 in November.
    const own = budget(demoSnapshot, NOVEMBER).lines.find((l) => l.id === "transport");
    expect(own).toMatchObject({ source: "category", spent: "45.00", limit: "60.00" });
    for (const members of [{ transport: "work" }, { transport: "tools" }]) {
      const s = grouped({ budgets: ["work,Work,EUR,,excluded", "tools,Tools,EUR,work,"], limits: [], members });
      expect(codes(s)).toEqual([]);
      const b = budget(s, NOVEMBER);
      const everyLine = (lines: readonly BudgetLine[]): BudgetLine[] =>
        lines.flatMap((l) => [l, ...everyLine(l.inside)]);
      expect(everyLine(b.lines).map((l) => `${l.source}:${l.id}`)).not.toContain("category:transport");
      expect(b.excluded.map((u) => [u.id, u.spent])).toEqual([["transport", "45.00"]]);
      expect(b.unlimited.map((u) => u.id)).not.toContain("transport");
      // It adds to no total, and has no click-through of its own.
      expect(b.lines.reduce((total, l) => total + cents(l.limit), 0)).toBe(
        budget(demoSnapshot, NOVEMBER).lines.reduce((total, l) => total + cents(l.limit), 0) - cents("60.00"),
      );
      expect(categoryMonth(s, "transport", NOVEMBER)).toEqual([]);
    }
  });

  test("fixed and variable only sort the lines; a sub-limit has its budget's kind", () => {
    const s = grouped({ ...leisure, budgets: ["leisure,Leisure,EUR,,fixed", "play,Play,EUR,leisure,"] });
    const line = budget(s, NOVEMBER).lines[0];
    expect([line, ...(line?.inside ?? [])].map((l) => l?.kind)).toEqual(["fixed", "fixed", "fixed"]);
    expect(shape(budget(s, NOVEMBER).lines)).toEqual(shape(budget(grouped(leisure), NOVEMBER).lines));
  });

  test("spending in another currency is outside the budget, and listed", () => {
    const s = grouped({
      ...leisure,
      accounts: ["ACC-90,Travel card,personal,USD,Demo Bank"],
      transactions: ["T-9001,ACC-90,2026-11-20,-99.00,Airport bus,transport,,,,,Robin,"],
    });
    const b = budget(s, NOVEMBER);
    expect(b.lines[0]?.spent).toBe("126.74");
    expect(b.unlimited).toContainEqual({ id: "transport", name: "Transport", currency: "USD", spent: "99.00" });
  });

  test("doctor reports budgets that can't be read as written, and no spending disappears", () => {
    const s = grouped({
      budgets: [
        "leisure,Leisure,EUR,play,",
        "play,Play,EUR,leisure,",
        "self,Self,EUR,self,",
        "top,Top,EUR,,fixed",
        "dollars,Dollars,USD,top,",
        "odd,Odd,EUR,top,variable",
        "off,Off,EUR,,excluded",
        "empty,Empty,EUR,,",
      ],
      limits: ["leisure", "play", "self", "top", "dollars", "odd", "off"].map((id) => `${id},2026-08,50`),
      members: { transport: "leisure", games: "play", salary: "top" },
      unlimited: ["transport", "games"],
    });
    expect(s.issues.map((i) => [i.code, i.severity, i.path as string, i.line])).toEqual([
      ...[2, 3, 4, 6, 7].map((line) => ["ledger.budget-parent", "error", `${DATA}budgets.csv`, line]),
      ...[8, 9].map((line) => ["ledger.budget-limit", "warning", `${DATA}budgets.csv`, line]),
      ["ledger.budget-income", "error", `${DATA}categories.csv`, 8],
    ]);
    const b = budget(s, NOVEMBER);
    // A loop leaves both budgets on their own instead of hiding them inside each other.
    expect(b.lines.filter((l) => cents(l.spent) > 0).map((l) => [l.id, l.spent])).toEqual([
      ["leisure", "45.00"],
      ["play", "19.99"],
      ["groceries", "230.00"],
      ["eating-out", "61.75"],
    ]);
  });

  test("the two files are optional, but a category can't name a budget that isn't there", () => {
    expect(codes(demoSnapshot)).toEqual([]);
    const s = edited({ "categories.csv": (t) => t.replace(/^(games,.*),$/m, "$1,leisure") });
    expect(codes(s)).toEqual([`dataset.foreign-key-violation ${DATA}categories.csv:5`]);
    expect(budget(s, NOVEMBER)).toEqual(budget(demoSnapshot, NOVEMBER));
  });
});
