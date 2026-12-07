/**
 * `today` (LARES-011, journey J4): overdue, due and upcoming loops and reminders. Pure and deterministic:
 * the date is always passed in (the CLI derives it from the vault's timezone or `--date`); core never
 * reads the clock (TEST-003).
 */
import { isValidDate } from "./dates.ts";
import type { VaultSnapshot } from "./snapshot.ts";

export type IsoDate = string;

export interface TodayItem {
  readonly kind: "loop" | "reminder";
  readonly id: string;
  readonly title: string;
  /** Loops: the review date. Reminders: the reminder date. */
  readonly date: IsoDate;
  readonly status: string;
  readonly area: string;
  /** Registry file and 1-based line of the row. */
  readonly path: string;
  readonly line: number;
  /** Days from `today` to `date`: negative when overdue. */
  readonly days: number;
}

export interface TodayReport {
  readonly date: IsoDate;
  readonly horizonDays: number;
  readonly overdue: readonly TodayItem[];
  readonly dueToday: readonly TodayItem[];
  readonly upcoming: readonly TodayItem[];
  readonly dataIssues: { readonly errors: number; readonly warnings: number };
}

/** Which registry rows `today` reads, and which statuses still need attention. */
const SOURCES = [
  { schema: "loops", kind: "loop", dateColumn: "review", active: new Set(["open", "waiting"]) },
  { schema: "reminders", kind: "reminder", dateColumn: "date", active: new Set(["pending"]) },
] as const;

/** Whole days from `a` to `b` (calendar dates, no time zone involved). */
export function daysBetween(a: IsoDate, b: IsoDate): number {
  const utc = (d: IsoDate) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
  return Math.round((utc(b) - utc(a)) / 86_400_000);
}

export function today(snapshot: VaultSnapshot, date: IsoDate, horizonDays = 14): TodayReport {
  if (!isValidDate(date)) throw new Error(`today: "${date}" is not a calendar date (YYYY-MM-DD)`);
  const overdue: TodayItem[] = [];
  const dueToday: TodayItem[] = [];
  const upcoming: TodayItem[] = [];
  // Rows with an invalid date or status are skipped here; doctor already reports them as data issues.
  const invalidRows = new Set(
    snapshot.issues.filter((i) => i.code === "registry.row-invalid").map((i) => `${i.path}:${i.line}`),
  );

  for (const registry of snapshot.registries) {
    const source = SOURCES.find((s) => s.schema === registry.schema);
    if (source === undefined) continue;
    for (const row of registry.rows) {
      if (invalidRows.has(`${registry.path}:${row.line}`)) continue;
      const { id, title, status, area } = row.cells;
      const itemDate = row.cells[source.dateColumn];
      if (id === undefined || status === undefined || itemDate === undefined || !isValidDate(itemDate)) continue;
      if (!(source.active as ReadonlySet<string>).has(status)) continue;
      const days = daysBetween(date, itemDate);
      const item: TodayItem = {
        kind: source.kind,
        id,
        title: title ?? "",
        date: itemDate,
        status,
        area: area ?? "",
        path: registry.path,
        line: row.line,
        days,
      };
      if (days < 0) overdue.push(item);
      else if (days === 0) dueToday.push(item);
      else if (days <= horizonDays) upcoming.push(item);
    }
  }
  const byDate = (a: TodayItem, b: TodayItem) =>
    a.date === b.date ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.date < b.date ? -1 : 1;
  const errors = snapshot.issues.filter((i) => i.severity === "error").length;
  return {
    date,
    horizonDays,
    overdue: overdue.sort(byDate),
    dueToday: dueToday.sort(byDate),
    upcoming: upcoming.sort(byDate),
    dataIssues: { errors, warnings: snapshot.issues.length - errors },
  };
}
