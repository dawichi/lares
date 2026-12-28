/**
 * Table, stat and board views (LARES-064, ADR 0019): the rows a view shows, computed from the source's valid rows.
 * Pure and deterministic (today is passed in). The dashboard formats the values; nothing here reads the vault.
 */
import { isValidDate, isValidDateTime } from "./dates.ts";
import type {
  BoardSpec,
  FilterCondition,
  StatSpec,
  StatTile,
  TableSpec,
  ViewRecordRow,
  ViewRow,
  ViewValue,
} from "./views.ts";

type Value = ViewValue;

const isEmpty = (v: Value | undefined) =>
  v === null || v === undefined || v === "" || (typeof v === "object" && v.length === 0);

/** A list as one text value (for ordering and totals); other values as they are. */
const flat = (v: Value | undefined): string | number | boolean | null | undefined =>
  typeof v === "object" && v !== null ? v.join(", ") : v;

/** The values a row is grouped under: each item of a list, else the value as text; "" when empty. */
const groupKeys = (v: Value | undefined): string[] =>
  isEmpty(v) ? [""] : typeof v === "object" && v !== null ? [...new Set(v)] : [String(v)];

/** Orders two cell values: numbers by value, text (and ISO dates) by text; empty values last. */
export function compareValues(a: Value | undefined, b: Value | undefined): number {
  if (isEmpty(a) || isEmpty(b)) return isEmpty(a) === isEmpty(b) ? 0 : isEmpty(a) ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  const x = String(flat(a));
  const y = String(flat(b));
  return x < y ? -1 : x > y ? 1 : 0;
}

/** Equal to `b`; for a list, when any item is. */
const same = (a: Value | undefined, b: unknown): boolean =>
  !isEmpty(a) && (typeof a === "object" && a !== null ? a.some((x) => x === String(b)) : String(a) === String(b));

export function matches(row: ViewRow, filter: readonly FilterCondition[] | undefined): boolean {
  return (filter ?? []).every((c) => {
    const v = row[c.field];
    if (c.empty !== undefined && isEmpty(v) !== c.empty) return false;
    if (c.equals !== undefined && !same(v, c.equals)) return false;
    if (c.not !== undefined && same(v, c.not)) return false;
    if (c.in !== undefined && !c.in.some((x) => same(v, x))) return false;
    if (c.gte !== undefined && (isEmpty(v) || compareValues(v, c.gte) < 0)) return false;
    if (c.lte !== undefined && (isEmpty(v) || compareValues(v, c.lte) > 0)) return false;
    return true;
  });
}

export interface TableModel {
  /** Rows after filter and sort, cut to the limit. */
  readonly rows: readonly ViewRecordRow[];
  /** Rows that match the filter (before the limit). */
  readonly matching: number;
  /** With `group`: the rows by the group field's value, in the order they first appear. */
  readonly groups: readonly { readonly key: string; readonly rows: readonly ViewRecordRow[] }[] | null;
}

export function tableModel(spec: TableSpec, records: readonly ViewRecordRow[]): TableModel {
  const kept = records.filter((r) => matches(r.values, spec.filter));
  const sorted = [...kept].sort((a, b) => {
    for (const s of spec.sort ?? []) {
      const order = compareValues(a.values[s.field], b.values[s.field]);
      // Empty values stay last in both directions.
      const empty = isEmpty(a.values[s.field]) || isEmpty(b.values[s.field]);
      if (order !== 0) return s.order === "desc" && !empty ? -order : order;
    }
    return a.line - b.line || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  });
  const rows = spec.limit !== undefined ? sorted.slice(0, spec.limit) : sorted;
  if (spec.group === undefined) return { rows, matching: kept.length, groups: null };
  const groups = new Map<string, ViewRecordRow[]>();
  // A row with a list in the group field is under each of its items.
  for (const row of rows) {
    for (const key of groupKeys(row.values[spec.group])) groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return { rows, matching: kept.length, groups: [...groups].map(([key, list]) => ({ key, rows: list })) };
}

export interface StatValue {
  readonly label: string;
  readonly value: number | string | null;
  /** With `compare: previous`: the previous period's value. */
  readonly previous?: number | string | null;
  readonly tile: StatTile;
  /** The current period's key (`2026-12`, `2026`), when the view has a period (never for `per-month`). */
  readonly period?: string;
  /** `per-month` only: the months averaged over, or null when there is no usable range (the value is then null). */
  readonly range?: PerMonthRange | null;
}

/** The range a `per-month` tile averages over: whole calendar months, both ends included. */
export interface PerMonthRange {
  /** The first day counted: the tile's `since`, or the first eligible row's date (YYYY-MM-DD). */
  readonly from: string;
  /** The last day counted: today, or with `until: latest` the latest eligible row's date (YYYY-MM-DD). */
  readonly to: string;
  /** The months of `from` and `to` (YYYY-MM); the count includes both, and every empty or partial month between. */
  readonly firstMonth: string;
  readonly lastMonth: string;
  readonly months: number;
  /** The rows added up, and their total (refunds and other negative amounts included), rounded to cents. */
  readonly rows: number;
  readonly total: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The calendar date of a date or datetime value (YYYY-MM-DD), else null. */
function dayOf(value: Value | undefined): string | null {
  if (typeof value !== "string") return null;
  if (isValidDate(value)) return value;
  return isValidDateTime(value) ? value.slice(0, 10) : null;
}

const monthIndex = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;

/**
 * A `per-month` tile: the total of `field` over the eligible rows, divided by the calendar months from `since` (or
 * the first eligible row) to today (or the latest eligible row), both ends included, empty and partial months
 * counted. Eligible: the rows the tile's filter keeps, with a number in `field` and a date in `by` (or the period
 * field) between `since` and today; a row after today is never counted. Null with no usable range: no eligible row to
 * start or end at, a `since` after today, or an invalid today.
 */
export function perMonth(
  tile: StatTile,
  rows: readonly ViewRow[],
  today: string,
  periodField?: string,
): { readonly value: number | null; readonly range: PerMonthRange | null } {
  const none = { value: null, range: null };
  const field = tile.field;
  const by = tile.by ?? periodField;
  if (field === undefined || by === undefined || !isValidDate(today)) return none;
  const since = tile.since !== undefined && tile.since !== "first" ? tile.since : null;
  if (since !== null && (!isValidDate(since) || since > today)) return none;
  const eligible = rows.flatMap((r) => {
    const day = dayOf(r[by]);
    const amount = r[field];
    if (day === null || typeof amount !== "number" || !Number.isFinite(amount)) return [];
    if (day > today || (since !== null && day < since)) return [];
    return matches(r, tile.filter) ? [{ day, amount }] : [];
  });
  const days = eligible.map((e) => e.day).sort();
  const from = since ?? days[0];
  const to = tile.until === "latest" ? days.at(-1) : today;
  if (from === undefined || to === undefined) return none;
  const months = monthIndex(to) - monthIndex(from) + 1;
  const total = round2(eligible.reduce((sum, e) => sum + e.amount, 0));
  const range = {
    from,
    to,
    firstMonth: from.slice(0, 7),
    lastMonth: to.slice(0, 7),
    months,
    rows: eligible.length,
    total,
  };
  return { value: round2(total / months), range };
}

function periodKey(value: Value | undefined, unit: "month" | "year"): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}/.test(value)) return null;
  return unit === "month" ? value.slice(0, 7) : value.slice(0, 4);
}

function previousKey(key: string, unit: "month" | "year"): string {
  if (unit === "year") return String(Number(key) - 1);
  const [y, m] = key.split("-").map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

function aggregate(tile: StatTile, rows: readonly ViewRow[], orderField: string | undefined): number | string | null {
  if (tile.aggregate === "count")
    return tile.field === undefined ? rows.length : rows.filter((r) => !isEmpty(r[tile.field ?? ""])).length;
  const field = tile.field;
  if (field === undefined) return null;
  if (tile.aggregate === "latest") {
    const by = tile.by ?? orderField;
    const ordered =
      by === undefined
        ? [...rows].reverse()
        : [...rows].sort((a, b) =>
            isEmpty(a[by]) || isEmpty(b[by]) ? compareValues(a[by], b[by]) : -compareValues(a[by], b[by]),
          );
    const found = ordered.find((r) => !isEmpty(r[field]));
    return found === undefined ? null : (flat(found[field]) as number | string);
  }
  const numbers = rows.map((r) => r[field]).filter((v): v is number => typeof v === "number");
  if (numbers.length === 0) return tile.aggregate === "sum" ? 0 : null;
  switch (tile.aggregate) {
    case "sum":
      return Math.round(numbers.reduce((a, b) => a + b, 0) * 100) / 100;
    case "average":
      return Math.round((numbers.reduce((a, b) => a + b, 0) / numbers.length) * 100) / 100;
    case "min":
      return Math.min(...numbers);
    case "max":
      return Math.max(...numbers);
    case "per-month":
      return null; // Needs today; statModel computes it with perMonth.
  }
}

/**
 * The tiles' values. With a period, a tile counts the period holding `today` unless it says `period: all`; a
 * `per-month` tile always counts its own range (`perMonth`).
 */
export function statModel(spec: StatSpec, rows: readonly ViewRow[], today: string): StatValue[] {
  const period = spec.period;
  return spec.tiles.map((tile) => {
    // A per-month tile has its own range of months: never cut to the current period.
    if (tile.aggregate === "per-month") {
      const { value, range } = perMonth(tile, rows, today, period?.field);
      return { label: tile.label, value, tile, range };
    }
    const kept = rows.filter((r) => matches(r, tile.filter));
    if (period === undefined || tile.period === "all") {
      return { label: tile.label, value: aggregate(tile, kept, period?.field), tile };
    }
    const now = periodKey(today, period.unit) ?? "";
    const latest = rows
      .map((r) => periodKey(r[period.field], period.unit))
      .filter((k): k is string => k !== null && k <= now)
      .sort()
      .at(-1);
    const current = period.anchor === "latest" ? (latest ?? now) : now;
    const inPeriod = (key: string) => kept.filter((r) => periodKey(r[period.field], period.unit) === key);
    return {
      label: tile.label,
      value: aggregate(tile, inPeriod(current), period.field),
      ...(tile.compare === "previous"
        ? { previous: aggregate(tile, inPeriod(previousKey(current, period.unit)), period.field) }
        : {}),
      tile,
      period: current,
    };
  });
}

export interface BoardModel {
  readonly columns: readonly { readonly value: string; readonly rows: readonly ViewRecordRow[] }[];
}

/**
 * Cards by the group field's value. Column order: the view's `columns`, else the field's allowed values (`order`),
 * else alphabetical; values not listed come after, and a listed value with no card still shows as an empty column.
 */
export function boardModel(
  spec: BoardSpec,
  records: readonly ViewRecordRow[],
  order: readonly string[] = [],
): BoardModel {
  const kept = records.filter((r) => matches(r.values, spec.filter));
  const sort = spec.sort;
  const sorted =
    sort === undefined
      ? kept
      : [...kept].sort((a, b) => {
          const o = compareValues(a.values[sort.field], b.values[sort.field]);
          return sort.order === "desc" ? -o : o;
        });
  const byValue = new Map<string, ViewRecordRow[]>();
  // A card with a list in the group field is in each of its items' columns.
  for (const row of sorted) {
    for (const key of groupKeys(row.values[spec.group])) byValue.set(key, [...(byValue.get(key) ?? []), row]);
  }
  const listed = spec.columns ?? (order.length > 0 ? order : []);
  const rest = [...byValue.keys()].filter((k) => !listed.includes(k)).sort();
  return { columns: [...listed, ...rest].map((value) => ({ value, rows: byValue.get(value) ?? [] })) };
}
