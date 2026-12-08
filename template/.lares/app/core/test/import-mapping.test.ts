import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  checkMapping,
  type DatasetResource,
  formatRows,
  type ImportMapping,
  parseMapping,
  parseResourceDescriptor,
  runMapping,
} from "../src/index.ts";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

const target = parseResourceDescriptor({
  name: "ledger.transactions",
  path: "areas/ledger/data/transactions.csv",
  "lares:import": { key: "import_key", source: "source" },
  schema: {
    fields: [
      { name: "id", type: "string", constraints: { required: true } },
      { name: "account", type: "string", constraints: { required: true } },
      { name: "date", type: "date", constraints: { required: true } },
      { name: "amount", type: "number", constraints: { required: true } },
      { name: "description", type: "string", constraints: { required: true } },
      { name: "category", type: "string" },
      { name: "import_key", type: "string" },
      { name: "source", type: "string", constraints: { required: true } },
    ],
    primaryKey: "id",
  },
}).resource as DatasetResource;

const MAPPING = `name: demo-bank
target: ledger.transactions
account: ACC-01
input: { encoding: utf-8, delimiter: ";", skip: 1 }
columns:
  date: { column: Date, format: DD/MM/YYYY }
  description: { column: Description }
  amount: { column: Amount, decimal: ",", thousands: "." }
dedupe: [date, amount, description]
`;

const mapping = parseMapping(MAPPING).mapping as ImportMapping;

const run = (text: string, existing: ReadonlySet<string> = new Set(), m: ImportMapping = mapping) =>
  runMapping({ mapping: m, target, text, sourcePath: "sources/bank/s.csv", existingKeys: existing, hash: sha });

const STATEMENT = `Demo Bank statement
Date;Description;Amount
01/12/2026;Salary;2.100,00
05/12/2026;Coffee;-3,20
05/12/2026;Coffee;-3,20
`;

describe("mapping files", () => {
  test("a valid mapping parses and fits its target", () => {
    expect(parseMapping(MAPPING).problems).toEqual([]);
    expect(checkMapping(mapping, target)).toEqual([]);
  });

  test("unknown keys, half a debit/credit pair and equal separators are refused", () => {
    expect(parseMapping(`${MAPPING}script: rm -rf /\n`).problems[0]).toContain("script");
    expect(parseMapping(MAPPING.replace("{ column: Amount,", "{ debit: Out,")).problems).toEqual([
      "columns.amount: debit and credit go together, without column",
    ]);
    expect(parseMapping(MAPPING.replace('thousands: "."', 'thousands: ","')).problems).toEqual([
      "columns.amount: decimal and thousands separators must differ",
    ]);
  });

  test("a mapping that doesn't fit its target is explained", () => {
    const bad = parseMapping(
      MAPPING.replace("description: { column: Description }", "memo: { column: Description }").replace(
        "dedupe: [date, amount, description]",
        "dedupe: [date, amount, memo]",
      ),
    ).mapping as ImportMapping;
    expect(checkMapping(bad, target)).toEqual([
      "columns.memo: ledger.transactions has no such field",
      "ledger.transactions.description is required but the mapping doesn't fill it",
    ]);
    const notTarget = { ...target, importTarget: null };
    expect(checkMapping(mapping, notTarget)).toEqual(["ledger.transactions is not an import target (lares:import)"]);
  });
});

describe("running a mapping", () => {
  test("decimal comma, thousands dot, skipped preamble, provenance and generated ids", () => {
    const result = run(STATEMENT);
    expect(result.errors).toEqual([]);
    expect(result.rows.map((r) => [r.line, r.values["date"], r.values["amount"], r.values["description"]])).toEqual([
      [3, "2026-12-01", "2100.00", "Salary"],
      [4, "2026-12-05", "-3.20", "Coffee"],
      [5, "2026-12-05", "-3.20", "Coffee"],
    ]);
    const first = result.rows[0]?.values ?? {};
    expect(first["account"]).toBe("ACC-01");
    expect(first["source"]).toBe("sources/bank/s.csv:3");
    expect(first["id"]).toBe(`IMP-${(first["import_key"] ?? "").slice(0, 12)}`);
  });

  test("re-importing the same statement adds nothing; two identical purchases stay two rows", () => {
    const once = run(STATEMENT);
    const keys = new Set(once.rows.map((r) => r.values["import_key"] ?? ""));
    expect(keys.size).toBe(3);
    const again = run(STATEMENT, keys);
    expect(again.rows).toEqual([]);
    expect(again.duplicates).toEqual([3, 4, 5]);
    // A longer statement that repeats these lines adds only the new ones.
    const longer = run(`${STATEMENT}06/12/2026;Coffee;-3,20\n`, keys);
    expect(longer.rows.map((r) => r.line)).toEqual([6]);
  });

  test("the dedupe key compares numbers exactly, not as written", () => {
    const keys = new Set(run(STATEMENT).rows.map((r) => r.values["import_key"] ?? ""));
    expect(run(STATEMENT.replaceAll("-3,20", "-3,2").replace("2.100,00", "2100"), keys).rows).toEqual([]);
  });

  test("a row that fails is reported with its line and reason, never skipped", () => {
    const result = run(`${STATEMENT}31/02/2026;Bad date;-1,00\n07/12/2026;Bad amount;12,3,4\n08/12/2026;Short\n`);
    expect(result.errors).toEqual([
      { line: 6, message: 'date: "31/02/2026" is not a DD/MM/YYYY date' },
      { line: 7, message: 'amount: "12,3,4" is not a number' },
      { line: 8, message: "2 fields, the header has 3" },
    ]);
    expect(result.rows).toHaveLength(3);
  });

  test("a missing column is reported on the header line", () => {
    expect(run("preamble\nDate;Text;Amount\n").errors).toEqual([
      { line: 2, message: 'The header has no column "Description"' },
    ]);
  });

  test("debit and credit columns become one signed amount", () => {
    const split = parseMapping(
      MAPPING.replace(
        'amount: { column: Amount, decimal: ",", thousands: "." }',
        'amount: { debit: Out, credit: In, decimal: "," }',
      ),
    ).mapping as ImportMapping;
    const result = run(
      "x\nDate;Description;Out;In\n01/12/2026;Rent;750,00;\n02/12/2026;Refund;;12,50\n03/12/2026;Both;1,00;2,00\n",
      new Set(),
      split,
    );
    expect(result.rows.map((r) => r.values["amount"])).toEqual(["-750.00", "12.50"]);
    expect(result.errors).toEqual([{ line: 5, message: 'amount: needs exactly one of "Out" and "In"' }]);
  });

  test("rows are written in the target file's column order, quoted where needed", () => {
    const result = run('x\nDate;Description;Amount\n01/12/2026;"Shop; ""A"", B";-1,00\n');
    expect(formatRows(["date", "description", "amount"], result.rows)).toBe('2026-12-01,"Shop; ""A"", B",-1.00\n');
  });
});
