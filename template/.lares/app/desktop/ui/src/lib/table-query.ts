/**
 * Raw data tables (spec/ui.md, Views 3): search, column filters, sorting and paging over a table's rows. Pure,
 * so it is unit-tested (test/table-query.test.ts). Every row stays reachable: nothing is capped.
 */
import type { Table } from "./vault-model.ts";

export interface Sort {
  readonly column: number;
  readonly direction: "asc" | "desc";
}

export interface TableQuery {
  readonly search: string;
  /** Column index → the exact value to keep. */
  readonly filters: ReadonlyMap<number, string>;
  readonly sort: Sort | null;
  readonly page: number;
  readonly size: number;
}

/** Columns worth a value filter: a few distinct values, repeated (status, kind, account). */
export function filterableColumns(table: Table, max = 12): { index: number; values: string[] }[] {
  return table.columns.flatMap((column, index) => {
    if (column.type !== "text") return [];
    const values = new Set<string>();
    for (const row of table.rows) {
      const cell = row.cells[index] ?? "";
      if (cell !== "") values.add(cell);
      if (values.size > max) return [];
    }
    return values.size >= 2 && values.size < table.rows.length ? [{ index, values: [...values].sort() }] : [];
  });
}

/** Newest first by the first date column, when there is one; otherwise the file's order. */
export function defaultSort(table: Table): Sort | null {
  const index = table.columns.findIndex((c) => c.type === "date");
  return index < 0 ? null : { column: index, direction: "desc" };
}

function compare(a: string, b: string, type: "text" | "number" | "date"): number {
  if (a === b) return 0;
  // Empty cells last in either direction is handled by the caller.
  if (type === "number") return (Number.parseFloat(a) || 0) - (Number.parseFloat(b) || 0);
  return a < b ? -1 : 1;
}

export function queryTable(
  table: Table,
  query: TableQuery,
): { rows: Table["rows"]; matching: number; pages: number; page: number } {
  const needle = query.search.trim().toLowerCase();
  let rows = table.rows.filter(
    (r) =>
      (needle === "" || r.cells.some((c) => c.toLowerCase().includes(needle))) &&
      [...query.filters].every(([index, value]) => (r.cells[index] ?? "") === value),
  );
  const sort = query.sort;
  if (sort !== null) {
    const type = table.columns[sort.column]?.type ?? "text";
    const sign = sort.direction === "asc" ? 1 : -1;
    rows = [...rows].sort((x, y) => {
      const a = x.cells[sort.column] ?? "";
      const b = y.cells[sort.column] ?? "";
      if (a === "" || b === "") return a === b ? x.line - y.line : a === "" ? 1 : -1;
      return sign * compare(a, b, type) || x.line - y.line;
    });
  }
  const pages = Math.max(1, Math.ceil(rows.length / query.size));
  const page = Math.min(Math.max(1, query.page), pages);
  return { rows: rows.slice((page - 1) * query.size, page * query.size), matching: rows.length, pages, page };
}
