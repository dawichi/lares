import { describe, expect, test } from "bun:test";
import { defaultSort, filterableColumns, queryTable, type TableQuery } from "../src/lib/table-query.ts";
import type { Table } from "../src/lib/vault-model.ts";

const table: Table = {
  kind: "dataset",
  name: "t",
  path: "t.csv",
  columns: [
    { name: "date", type: "date" },
    { name: "kind", type: "text" },
    { name: "amount", type: "number" },
  ],
  rows: Array.from({ length: 120 }, (_, i) => ({
    line: i + 2,
    cells: [
      `2026-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`,
      i % 3 === 0 ? "fuel" : "toll",
      String(i * 1.5),
    ],
  })),
  invalid: 0,
  invalidShown: false,
  unreadable: false,
};

const base: TableQuery = { search: "", filters: new Map(), sort: null, page: 1, size: 50 };

describe("raw data tables", () => {
  test("every row is reachable through pages", () => {
    const pages = [1, 2, 3].map((page) => queryTable(table, { ...base, page }));
    expect(pages.map((p) => p.rows.length)).toEqual([50, 50, 20]);
    expect(pages[0]?.pages).toBe(3);
    expect(queryTable(table, { ...base, page: 99 }).page).toBe(3);
  });

  test("newest first by default where a date exists", () => {
    const sort = defaultSort(table);
    expect(sort).toEqual({ column: 0, direction: "desc" });
    const first = queryTable(table, { ...base, sort }).rows[0]?.cells[0] ?? "";
    expect(table.rows.every((r) => (r.cells[0] ?? "") <= first)).toBe(true);
  });

  test("numbers sort as numbers; search and filters combine", () => {
    const sorted = queryTable(table, { ...base, sort: { column: 2, direction: "desc" }, size: 200 }).rows;
    expect(sorted[0]?.cells[2]).toBe("178.5");
    const fuel = queryTable(table, { ...base, filters: new Map([[1, "fuel"]]), size: 200 });
    expect(fuel.matching).toBe(40);
    expect(queryTable(table, { ...base, search: "2026-01-01", filters: new Map([[1, "fuel"]]) }).matching).toBe(
      fuel.rows.filter((r) => r.cells[0] === "2026-01-01").length,
    );
    expect(filterableColumns(table)).toEqual([{ index: 1, values: ["fuel", "toll"] }]);
  });
});
