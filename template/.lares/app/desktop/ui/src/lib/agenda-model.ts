/**
 * Agenda presentation over core's one agenda query (Q-018): source types, the time-based board and the month
 * grid. Pure, so it is unit-tested (test/agenda-model.test.ts); the items themselves always come from core.
 */
import type { Agenda, AgendaItem } from "@lares/core";
import { addDays, daysFrom, weekdayIndex } from "../dates.ts";

export type SourceKind = "loop" | "reminder" | "event" | "other";

export function sourceKind(item: AgendaItem): SourceKind {
  switch (item.source.name) {
    case "loops":
      return "loop";
    case "reminders":
      return "reminder";
    case "events":
      return "event";
    default:
      return item.source.kind === "dataset" && item.source.name.endsWith("events") ? "event" : "other";
  }
}

const SOURCE_LABELS: Readonly<Record<string, string>> = { loops: "Loop", reminders: "Reminder", events: "Event" };

/** The source's name for people: Loop, Reminder, Event, or the dataset, registry or type name. */
export function sourceLabel(item: AgendaItem): string {
  return SOURCE_LABELS[item.source.name] ?? item.source.name;
}

export type ColumnId = "overdue" | "today" | "week" | "later";

export interface BoardColumn {
  readonly id: ColumnId;
  readonly title: string;
  readonly items: readonly AgendaItem[];
}

/**
 * The board: open items in time columns. Overdue (open and late), Today, This week (the next six days) and Later
 * (the rest of the range). A recurring item shows only its next occurrence. Closed items are counted when hidden.
 */
export function boardColumns(
  result: Agenda,
  today: string,
  showClosed = false,
): { columns: BoardColumn[]; done: number } {
  const seen = new Set<string>();
  const buckets: Record<ColumnId, AgendaItem[]> = { overdue: [...result.overdue], today: [], week: [], later: [] };
  let done = 0;
  for (const item of result.items) {
    if (!item.open && !showClosed) {
      done++;
      continue;
    }
    if (item.recurrence !== undefined) {
      const base = item.key.replace(/@[^@]*$/, "");
      if (seen.has(base)) continue;
      seen.add(base);
    }
    const days = daysFrom(today, item.date);
    if (days < 0) continue;
    buckets[days === 0 ? "today" : days <= 6 ? "week" : "later"].push(item);
  }
  return {
    columns: [
      { id: "overdue", title: "Needs attention", items: buckets.overdue },
      { id: "today", title: "Today", items: buckets.today },
      { id: "week", title: "This week", items: buckets.week },
      { id: "later", title: "Later", items: buckets.later },
    ],
    done,
  };
}

/** The weeks shown for a month (YYYY-MM): whole weeks from the week start, five or six rows. */
export function monthGrid(month: string, weekStart: "monday" | "sunday"): string[][] {
  const first = `${month}-01`;
  const offset = (weekdayIndex(first) - (weekStart === "monday" ? 1 : 0) + 7) % 7;
  let day = addDays(first, -offset);
  const weeks: string[][] = [];
  do {
    const week: string[] = [];
    for (let i = 0; i < 7; i++) {
      week.push(day);
      day = addDays(day, 1);
    }
    weeks.push(week);
  } while (day.slice(0, 7) === month);
  return weeks;
}

/** Items by date. */
export function byDate(items: readonly AgendaItem[]): Map<string, AgendaItem[]> {
  const days = new Map<string, AgendaItem[]>();
  for (const item of items) days.set(item.date, [...(days.get(item.date) ?? []), item]);
  return days;
}

export function visibleItems(items: readonly AgendaItem[], showClosed: boolean): readonly AgendaItem[] {
  return showClosed ? items : items.filter((item) => item.open);
}
