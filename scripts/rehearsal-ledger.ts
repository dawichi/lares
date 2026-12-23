import { parseCsv } from "../template/.lares/app/core/src/csv.ts";
import { parseMapping, parseResourceDescriptor, runMapping } from "../template/.lares/app/core/src/index.ts";
import { csv, placeholderPdf, type RehearsalOutput } from "./rehearsal-output.ts";

const ACCOUNTS = [
  ["ACC-01", "Everyday account", "personal", "Demo Bank"],
  ["ACC-02", "Household account", "personal", "Demo Bank"],
  ["ACC-03", "Freelance account", "business", "Demo Bank"],
  ["ACC-04", "Reserve savings", "personal", "Demo Bank"],
  ["ACC-05", "Credit card", "personal", "Demo Bank"],
  ["ACC-06", "Investment account", "personal", "Demo Bank"],
] as const;

const [[everyday], [household], [freelance], [savings], [card], [investment]] = ACCOUNTS;
type Account = (typeof ACCOUNTS)[number][0];

const DATA = "areas/finance-ledger/data";
const DEMO = new URL("../demo-vault/", import.meta.url);

const money = (cents: number) =>
  `${cents < 0 ? "-" : ""}${Math.trunc(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, "0")}`;
const monthAt = (offset: number) => new Date(Date.UTC(2025, 11 + offset, 1)).toISOString().slice(0, 7);
const monthEnd = (offset: number) => new Date(Date.UTC(2025, 12 + offset, 0)).toISOString().slice(0, 10);
const monthlyExport = (month: string) => `sources/demo-bank/${month}-statement.csv`;
const serial = (prefix: string, index: number, width = 3) => `${prefix}-${String(index).padStart(width, "0")}`;

type Transaction = {
  id: string;
  account: Account;
  date: string;
  amount: number;
  description: string;
  category: string;
  transfer?: Transaction;
  exceptional?: boolean;
  links?: string;
  key?: string;
  source?: string;
  period?: string;
};

const categories = [
  ["groceries", "Groceries", 31000],
  ["eating-out", "Eating out", 30000],
  ["transport", "Local transport", 6500],
  ["rent", "Rent", 0],
  ["utilities", "Utilities and connectivity", 16000],
  ["home", "Home and repairs", 15000],
  ["games", "Games", 0],
  ["hobby-hardware", "Hobby hardware", 0],
  ["fuel", "Fuel", 12500],
  ["car-care", "Car maintenance, insurance and tax", 6500],
  ["subscriptions", "Subscriptions", 0],
  ["wellbeing", "Wellbeing", 8500],
  ["giving", "Gifts and giving", 4500],
  ["business-tools", "Business tools", 8500],
  ["business-tax", "Freelance tax payments", 0],
  ["salary", "Salary", null],
  ["freelance", "Freelance income", null],
  ["interest", "Interest and distributions", null],
] as const;

/** Budgets group categories: a sub-limit inside leisure, and the fixed costs apart. */
const budgets = [
  ["leisure", "Leisure", "", ""],
  ["play", "Games and hardware", "leisure", ""],
  ["housing", "Housing", "", "fixed"],
] as const;
const budgetLimits = [
  ["leisure", "2025-12", 40000],
  ["leisure", "2026-07", 43000],
  ["play", "2025-12", 9500],
  ["housing", "2025-12", 131000],
] as const;
/** Eating out and utilities keep their own limit, as a sub-limit of their budget. */
const categoryBudget: Readonly<Record<string, string>> = {
  "eating-out": "leisure",
  subscriptions: "leisure",
  games: "play",
  "hobby-hardware": "play",
  rent: "housing",
  utilities: "housing",
};

const games = [
  ["G-002", "Tidewright", "2025-12-24", 3999],
  ["G-003", "Orchard, Inc.", "2026-05-03", 3450],
  ["G-004", "Paper Comets", "2026-08-30", 999],
  ["G-005", "The Quiet Signal", "2026-10-11", 2499],
  ["G-001", "Lanterns of Vell", "2026-11-15", 1999],
] as const;

const tripCosts = [
  ["2026-02-20", "maintenance", "Battery replacement", 13840],
  ["2026-03-19", "insurance", "Annual cover from Redspindle Mutual", 38200],
  ["2026-05-22", "tax", "Annual vehicle tax", 12300],
  ["2026-07-24", "maintenance", "Rear brake service", 28670],
  ["2026-10-16", "maintenance", "Winter inspection and wiper blades", 7880],
] as const;

export async function writeLedger(out: RehearsalOutput) {
  const transactions: Transaction[] = [];
  const car: (string | number)[][] = [];
  const hobby: (string | number)[][] = [];
  const shares: { date: string; cents: number; kind: string; transaction: Transaction; description: string }[] = [];
  let owed = 0;
  let seed = 0x6c617265;
  // A fixed 32-bit LCG supplies reproducible day and amount variation.
  const roll = (range: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * range);
  };
  const add = (account: Account, date: string, amount: number, description: string, category = "") => {
    const row: Transaction = {
      id: serial("T", transactions.length + 1, 4),
      account,
      date,
      amount,
      description,
      category,
    };
    transactions.push(row);
    return row;
  };
  const move = (date: string, from: Account, to: Account, cents: number, description: string) => {
    const debit = add(from, date, -cents, description);
    const credit = add(to, date, cents, description);
    debit.transfer = credit;
    credit.transfer = debit;
  };
  const carExpense = (date: string, kind: string, description: string, cents: number, odometer: number) => {
    const id = serial("C", car.length + 1);
    const row = add(card, date, -cents, description, kind === "fuel" ? "fuel" : "car-care");
    row.links = `car-costs:${id}`;
    car.push([id, date, kind, description, odometer, money(cents), row.source ?? "Robin"]);
    return row;
  };
  const hobbyExpense = (date: string, kind: string, description: string, cents: number, game = "") => {
    const id = serial("H", hobby.length + 1);
    const row = add(card, date, -cents, description, kind === "game" ? "games" : "hobby-hardware");
    row.links = `hobby-purchases:${id}${game ? ` media-log.games:${game}` : ""}`;
    hobby.push([id, date, kind, description, money(cents), "Robin"]);
    return row;
  };

  const docs: string[][] = [];
  const document = (slug: string, heading: string, row: Transaction) => {
    const path = `sources/documents/${row.date}-${slug}.pdf`;
    row.source = path;
    out.put(
      path,
      placeholderPdf(heading, [
        `Robin Vale   |   ${row.date}`,
        row.description,
        `Amount: EUR ${money(Math.abs(row.amount))}`,
      ]),
    );
    docs.push([heading, row.date, money(Math.abs(row.amount)), path]);
  };

  let lastCardBill = 0;
  for (let i = 0; i < 12; i++) {
    const month = monthAt(i);
    const lastDay = Number(monthEnd(i).slice(8));
    const day = (n: number) => `${month}-${String(Math.min(lastDay, n)).padStart(2, "0")}`;
    const pay = add(everyday, day(1), 210000, "Rillweft Studio payroll", "salary");
    if (i === 9) document("payslip", "Rillweft Studio payslip", pay);
    move(day(2), everyday, card, lastCardBill || 18640, "Card statement payment");
    const start = transactions.length;
    move(day(3), everyday, household, 99000, "Robin household contribution");
    add(household, day(3), 66000, "Sam household contribution");
    add(household, day(5), -115000, "Flat rent", "rent");
    move(day(6), everyday, savings, 16000, "Reserve contribution");
    move(day(8), savings, investment, 7000, "Investment contribution");
    // August's bill is charged late, in September: `period` keeps it in August's budget.
    const late = i === 8;
    const billed = late ? `${monthAt(i + 1)}-02` : day(10);
    const utility = add(household, billed, -(6200 + roll(7700)), "Mothwire Energy bill", "utilities");
    if (late) utility.period = month;
    if (i === 10) document("energy", "Mothwire Energy bill", utility);
    add(household, day(13), -3400, "Flintcoil home internet", "utilities");
    add(everyday, day(5), -840, "Pencilmere cloud storage", "subscriptions");
    add(card, day(16), -1290, "Fablecoil film club", "subscriptions");
    add(card, day(17), -4500, "Transit pass", "transport");
    add(card, day(24), -3100, "Stretch class pass", "wellbeing");
    add(freelance, day(4), -2900, "Inkspindle layout subscription", "business-tools");
    add(freelance, day(18), -(620 + roll(2700)), "Quillfen ink and proofs", "business-tools");
    if (i % 4 !== 2) add(freelance, day(20), 42000 + roll(91500), "Editorial illustration invoice", "freelance");
    if (i % 3 === 1) {
      move(day(22), freelance, everyday, 50000, "Freelance owner draw");
      add(freelance, day(26), -18500, "Freelance estimated tax", "business-tax");
      add(investment, day(27), 1350 + roll(900), "Index basket cash distribution", "interest");
    }
    add(savings, day(27), 280 + roll(180), "Reserve interest", "interest");

    for (let week = 0; week < 4; week++) {
      const d = 2 + week * 7;
      add(household, day(d), -(2650 + roll(2300)), "Mallowgear Market weekly shop", "groceries");
      add(card, day(d + 1), -(1250 + roll(2400)), "Vetchwheel Grocer", "groceries");
      add(card, day(d + 4), -(360 + roll(900)), "Vetchwheel produce and bread", "groceries");
      for (let stop = 0; stop < 2 + (week % 2); stop++) {
        const vendors = ["Tansyspindle Coffee", "Fennelglass Bakery", "Thimblewick Noodles"] as const;
        add(card, day(d + stop), -(280 + roll(690)), vendors[roll(vendors.length)] ?? vendors[0], "eating-out");
      }
      add(card, day(d + 2), -(1100 + roll(3500)), "Saltspool Kitchen", "eating-out");
      add(card, day(d + 1), -(210 + roll(800)), "Local transit and parking", "transport");
      add(everyday, day(d + 3), -(330 + roll(780)), "Mallowgear pantry top-up", "groceries");
      add(
        i % 3 === 0 ? freelance : card,
        day(d + 5),
        -(340 + roll(1350)),
        "Quillfen paper and supplies",
        i % 3 === 0 ? "business-tools" : "home",
      );
      add(card, day(d + 6), -(220 + roll(1200)), "Evening meal at Wickfen Counter", "eating-out");
      add(card, day(d + roll(6)), -(250 + roll(650)), "Breakfast at Ploverwick Counter", "eating-out");
      add(card, day(d + roll(6)), -(440 + roll(1750)), "Hushfen pharmacy and toiletries", "wellbeing");
      add(household, day(d + roll(6)), -(310 + roll(1020)), "Weftspindle household supplies", "home");
      if (week % 2 === 0) {
        const fuel = carExpense(
          day(d + 4),
          "fuel",
          "Fill-up at Brindlecoil Fuel",
          4600 + roll(1800),
          38600 + i * 720 + week * 175,
        );
        if (i === 11 && week === 2) {
          document("fuel", "Brindlecoil Fuel receipt", fuel);
          const last = car.at(-1);
          if (last !== undefined) last[6] = fuel.source ?? "Robin";
        }
      }
    }

    const dinner = add(card, day(12), -(3860 + roll(2800)), "Dinner with Sam at Saltspool", "eating-out");
    const half = Math.floor(-dinner.amount / 2);
    shares.push({
      date: dinner.date,
      cents: half,
      kind: "share",
      transaction: dinner,
      description: "Sam's part of dinner Robin paid for",
    });
    owed += half;
    if (i % 3 === 2) {
      const paid = i === 11 ? owed - 2680 : owed;
      const settlement = add(everyday, day(26), paid, "Sam: dinner reimbursements");
      shares.push({
        date: settlement.date,
        cents: paid,
        kind: "settlement",
        transaction: settlement,
        description: "Sam repaid Robin",
      });
      owed -= paid;
    }
    for (const [id, name, date, cost] of games) {
      if (date.startsWith(month)) hobbyExpense(date, "game", name, cost, id);
    }
    for (const [date, kind, name, cost] of tripCosts) {
      if (!date.startsWith(month)) continue;
      const row = carExpense(date, kind, name, cost, 38600 + i * 720 + (Number(date.slice(8)) - 6) * 25);
      if (cost > 15000) row.exceptional = true;
      if (kind === "insurance") document("motor-cover", "Redspindle Mutual motor cover", row);
    }
    if (i === 4) {
      const row = hobbyExpense(day(21), "hardware", "Ternspindle wireless controller", 6490);
      document("controller", "Ternspindle controller receipt", row);
      const last = hobby.at(-1);
      if (last !== undefined) last[5] = row.source ?? "Robin";
    }
    if (i === 6) {
      hobbyExpense(day(12), "hardware", "Farskein handheld carrying case", 2890);
      hobbyExpense(day(19), "hardware", "Returned Farskein carrying case", -2890);
    }
    if (i === 8) hobbyExpense(day(9), "hardware", "Lowwick mechanical keypad", 5290);
    if (i === 9) {
      const row = add(card, day(26), -64000, "Replacement washing machine", "home");
      row.exceptional = true;
      document("washer", "Bramblecoil appliance receipt", row);
    }
    if (i === 10) {
      add(card, day(11), -5990, "Willowspool shelf brackets", "home");
      add(card, day(19), 2490, "Willowspool partial refund", "home");
    }
    lastCardBill = -transactions
      .slice(start)
      .filter((row) => row.account === card)
      .reduce((sum, row) => sum + row.amount, 0);
  }

  // Preserve the original immutable partial December statement and its published running balance.
  // Choose the synthetic opening cash balance so the November close meets that December statement.
  const balances = new Map<Account, number>([
    [everyday, 718652 - transactions.filter((r) => r.account === everyday).reduce((sum, r) => sum + r.amount, 0)],
    [household, 37500],
    [freelance, 98000],
    [savings, 360000],
    [card, -18640],
    [investment, 495000],
  ]);
  const checkpoints: string[][] = ACCOUNTS.map(([id]) => [
    id,
    "2025-11-30",
    money(balances.get(id) ?? 0),
    "Demo Bank opening balance",
  ]);
  const reconcile = (row: Transaction) => {
    const balance = (balances.get(row.account) ?? 0) + row.amount;
    balances.set(row.account, balance);
    return balance;
  };

  const descriptor = await Bun.file(
    new URL(".lares/schemas/datasets/finance-ledger.transactions.resource.json", DEMO),
  ).json();
  const { resource: target } = parseResourceDescriptor(descriptor);
  const { mapping } = parseMapping(
    await Bun.file(new URL(".lares/modules/finance-ledger/importers/demo-bank.mapping.yaml", DEMO)).text(),
  );
  if (mapping === null || target === null) throw new Error("Cannot load Demo Bank import mapping");
  const existingKeys = new Set<string>();
  const importRows = (sourcePath: string, text: string) => {
    const result = runMapping({
      mapping,
      target,
      text,
      sourcePath,
      existingKeys,
      hash: (text) => Bun.SHA256.hash(text, "hex"),
    });
    if (result.errors.length || result.duplicates.length) throw new Error(`Invalid rehearsal import: ${sourcePath}`);
    for (const { values } of result.rows) existingKeys.add(values["import_key"] ?? "");
    return result.rows;
  };

  for (let i = 0; i < 12; i++) {
    const month = monthAt(i);
    const rows = transactions.filter((row) => row.date.startsWith(month)).sort(byDate);
    const imported = i >= 10;
    const statementPath = monthlyExport(month);
    const entries: { transaction: Transaction; line: string }[] = [];
    for (const row of rows) {
      const balance = reconcile(row);
      if (imported && row.account === everyday) {
        const date = row.date.split("-").reverse().join("/");
        entries.push({
          transaction: row,
          line: [date, row.description, money(row.amount), money(balance)]
            .join(";")
            .replace(/\.(\d{2})(?=;|$)/g, ",$1"),
        });
      }
    }
    if (imported) {
      const text = `Demo Bank - account statement (fictional)\nEveryday account / ${month}\nDate;Description;Amount;Balance\n${entries.map((entry) => entry.line).join("\n")}\n`;
      out.put(statementPath, text);
      const mapped = importRows(statementPath, text);
      if (mapped.length !== entries.length) throw new Error(`Incomplete import: ${statementPath}`);
      for (const [index, { transaction }] of entries.entries()) {
        const v = mapped[index]?.values;
        if (
          v === undefined ||
          v["date"] !== transaction.date ||
          v["account"] !== transaction.account ||
          v["description"] !== transaction.description ||
          v["amount"] !== money(transaction.amount)
        ) {
          throw new Error(`Import changed a statement value: ${statementPath} line ${index + 4}`);
        }
        transaction.id = v["id"] ?? "";
        transaction.key = v["import_key"] ?? "";
        transaction.source = v["source"] ?? "";
      }
    }
    for (const [account] of ACCOUNTS) {
      const source = imported && account === everyday ? statementPath : `Demo Bank statement ${month}`;
      checkpoints.push([account, monthEnd(i), money(balances.get(account) ?? 0), source]);
    }
  }

  const december = "sources/demo-bank/2026-12-07.csv";
  const decemberText = await Bun.file(new URL(december, DEMO)).text();
  const decemberCategories = ["salary", "groceries", "transport", "eating-out", "eating-out", "eating-out"];
  const decemberRaw = parseCsv(decemberText.split("\n").slice(2).join("\n"), ";");
  if (!decemberRaw.ok) throw new Error("Invalid original December statement");
  for (const [i, { values }] of importRows(december, decemberText).entries()) {
    const amount = Number(values["amount"]?.replace(".", ""));
    const row = add(everyday, values["date"] ?? "", amount, values["description"] ?? "", decemberCategories[i]);
    row.id = values["id"] ?? "";
    row.key = values["import_key"] ?? "";
    row.source = values["source"] ?? "";
    const expected = decemberRaw.records[i + 1]?.fields[3]?.replaceAll(".", "").replace(",", ".");
    if (money(reconcile(row)) !== expected) throw new Error(`Original December statement failed at ${row.source}`);
  }
  checkpoints.push([everyday, "2026-12-07", money(balances.get(everyday) ?? 0), december]);

  out.put(
    `${DATA}/accounts.csv`,
    csv([
      ["id", "name", "type", "currency", "institution"],
      ...ACCOUNTS.map(([id, name, type, bank]) => [id, name, type, "EUR", bank]),
    ]),
  );
  out.put(
    `${DATA}/account-holders.csv`,
    csv([
      ["account", "person", "share"],
      ...ACCOUNTS.flatMap(([id]) =>
        id === household
          ? [
              [id, "P-01", "0.5"],
              [id, "P-02", "0.5"],
            ]
          : [[id, "P-01", "1"]],
      ),
    ]),
  );
  out.put(
    `${DATA}/people.csv`,
    csv([
      ["id", "name"],
      ["P-01", "Robin Vale"],
      ["P-02", "Sam"],
    ]),
  );
  out.put(
    `${DATA}/categories.csv`,
    csv([
      ["id", "name", "kind", "monthly_limit", "currency", "budget"],
      ...categories.map(([id, name, limit]) => [
        id,
        name,
        limit === null ? "income" : "expense",
        limit ? money(limit) : "",
        limit ? "EUR" : "",
        categoryBudget[id] ?? "",
      ]),
    ]),
  );
  out.put(
    `${DATA}/budgets.csv`,
    csv([
      ["id", "name", "currency", "parent", "kind"],
      ...budgets.map(([id, name, parent, kind]) => [id, name, "EUR", parent, kind]),
    ]),
  );
  out.put(
    `${DATA}/budget-limits.csv`,
    csv([["budget", "from", "limit"], ...budgetLimits.map(([id, from, limit]) => [id, from, money(limit)])]),
  );
  out.put(`${DATA}/checkpoints.csv`, csv([["account", "date", "balance", "source"], ...checkpoints]));
  out.put(
    `${DATA}/shared.csv`,
    csv([
      ["id", "date", "creditor", "debtor", "amount", "kind", "transaction", "description"],
      ...shares.map(({ date, cents, kind, transaction, description }, i) => [
        serial("S", i + 1),
        date,
        "P-01",
        "P-02",
        money(cents),
        kind,
        transaction.id,
        description,
      ]),
    ]),
  );
  out.put(
    `${DATA}/transactions.csv`,
    csv([
      [
        "id",
        "account",
        "date",
        "amount",
        "description",
        "category",
        "transfer",
        "exceptional",
        "links",
        "import_key",
        "source",
        "period",
      ],
      ...transactions
        .sort(byDate)
        .map((r) => [
          r.id,
          r.account,
          r.date,
          money(r.amount),
          r.description,
          r.category,
          r.transfer?.id ?? "",
          r.exceptional ? "true" : "",
          r.links ?? "",
          r.key ?? "",
          r.source ?? "Robin",
          r.period ?? "",
        ]),
    ]),
  );

  out.dataset(
    "car",
    "costs",
    [
      ["id", "string"],
      ["date", "date"],
      ["kind", "string"],
      ["description", "string"],
      ["odometer_km", "integer"],
      ["amount_eur", "number"],
      ["source", "string"],
    ],
    car,
  );
  out.dataset(
    "hobby",
    "purchases",
    [
      ["id", "string"],
      ["date", "date"],
      ["kind", "string"],
      ["description", "string"],
      ["amount_eur", "number"],
      ["source", "string"],
    ],
    hobby,
  );
  out.status(
    "documents",
    "2026-11-20",
    "Selected bills, receipts and a payslip for the rehearsal.",
    `# Document index\n\nFictional proof documents kept with the immutable sources. Amounts correspond to the linked ledger source entries.\n\n${docs
      .sort((a, b) => String(a[1]).localeCompare(String(b[1])))
      .map(([name, date, amount, path]) => `- ${date} · [${name}](../../${path}) · EUR ${amount}`)
      .join("\n")}\n`,
  );
  out.put(
    "areas/finance-ledger/status.md",
    `---\ntype: status\narea: finance-ledger\nupdated: 2026-12-07\nsummary: Six accounts reconciled through November. Everyday account also checked through December 7.\n---\n\n# Finance\n\n- Check the last complete month in Budget. November includes the final full statement for each account. October and November everyday rows carry Demo Bank import keys and source line references.\n- Sam owes Robin EUR ${money(owed)} after the November settlement. Shared account ownership is equal. Household contributions follow the separate 60/40 agreement.\n- Card and investment accounts use the personal account type. The card's running balance reflects debt. The investment account records cash flows at cost.\n- See [Car costs](../car/status.md), [Hobby purchases](../hobby/status.md), and the [Document index](../documents/status.md) for supporting records.\n`,
  );
}

const byDate = (a: Transaction, b: Transaction) => a.date.localeCompare(b.date);
