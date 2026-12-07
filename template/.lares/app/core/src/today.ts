/**
 * `today` (LARES-011, journey J4): the "today" slice of the agenda (Q-018). Overdue, due today, and upcoming
 * open items within a horizon, from every `lares:agenda` source (loops, reminders, events and module fields).
 * Pure and deterministic: the date is always passed in (the CLI derives it from the vault's timezone or `--date`).
 */
import { type AgendaItem, agenda, daysBetween, type IsoDate } from "./agenda.ts";
import { isValidDate } from "./dates.ts";
import type { VaultSnapshot } from "./snapshot.ts";

export { daysBetween, type IsoDate };

export interface TodayItem {
  /** `loop`, `reminder` and `event` for the core sources; otherwise the dataset, registry or note type name. */
  readonly kind: string;
  readonly id: string;
  readonly title: string;
  readonly date: IsoDate;
  readonly time?: string;
  /** Empty when the source has no status. */
  readonly status: string;
  readonly area: string;
  /** Source file and 1-based line of the record. */
  readonly path: string;
  readonly line: number;
  /** Days from `today` to `date`: negative when overdue. */
  readonly days: number;
  readonly recurring: boolean;
}

export interface TodayReport {
  readonly date: IsoDate;
  readonly horizonDays: number;
  readonly overdue: readonly TodayItem[];
  readonly dueToday: readonly TodayItem[];
  readonly upcoming: readonly TodayItem[];
  readonly dataIssues: { readonly errors: number; readonly warnings: number };
}

const CORE_KINDS: Readonly<Record<string, string>> = { loops: "loop", reminders: "reminder", events: "event" };

function toItem(item: AgendaItem, date: IsoDate): TodayItem {
  return {
    kind: CORE_KINDS[item.source.name] ?? item.source.name,
    id: item.id,
    title: item.title,
    date: item.date,
    ...(item.time !== undefined ? { time: item.time } : {}),
    status: item.status ?? "",
    area: item.area ?? "",
    path: item.path,
    line: item.line,
    days: daysBetween(date, item.date),
    recurring: item.recurrence !== undefined,
  };
}

export function today(snapshot: VaultSnapshot, date: IsoDate, horizonDays = 14): TodayReport {
  if (!isValidDate(date)) throw new Error(`today: "${date}" is not a calendar date (YYYY-MM-DD)`);
  const to = new Date(
    Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)) + horizonDays),
  )
    .toISOString()
    .slice(0, 10);
  const slice = agenda(snapshot, { today: date, from: date, to });
  // Only open items need attention: a done loop or a dismissed reminder is left out.
  const open = slice.items.filter((i) => i.open);
  const errors = snapshot.issues.filter((i) => i.severity === "error").length;
  return {
    date,
    horizonDays,
    overdue: slice.overdue.map((i) => toItem(i, date)),
    dueToday: open.filter((i) => i.date === date).map((i) => toItem(i, date)),
    upcoming: open.filter((i) => i.date > date).map((i) => toItem(i, date)),
    dataIssues: { errors, warnings: snapshot.issues.length - errors },
  };
}
