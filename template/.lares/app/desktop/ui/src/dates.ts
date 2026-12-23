/**
 * Date display (spec/ui.md, Typography): the format follows the Date format setting. Dates are calendar dates
 * (YYYY-MM-DD) as stored; nothing here converts time zones. English names, so every format is deterministic.
 */
export type DateFormat = "iso" | "day-month" | "month-day";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const utc = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
const short = (name: string | undefined) => (name ?? "").slice(0, 3);

export function weekdayIndex(date: string): number {
  return new Date(utc(date)).getUTCDay();
}

export function weekday(date: string): string {
  return short(WEEKDAYS[weekdayIndex(date)]);
}

export function daysFrom(today: string, date: string): number {
  return Math.round((utc(date) - utc(today)) / 86_400_000);
}

export function relative(today: string, date: string): string {
  const days = daysFrom(today, date);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

export function addDays(date: string, days: number): string {
  return new Date(utc(date) + days * 86_400_000).toISOString().slice(0, 10);
}

/** YYYY-MM plus or minus whole months. */
export function addMonths(month: string, months: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

export interface DateOptions {
  /** Show the weekday (default true). */
  readonly weekday?: boolean;
  /** Show the year (default true). */
  readonly year?: boolean;
}

/** One date in the chosen format: `Tue 2026-12-08`, `Tue 8 Dec 2026` or `Tue, Dec 8, 2026`. */
export function formatDate(date: string, format: DateFormat, options: DateOptions = {}): string {
  const withDay = options.weekday ?? true;
  const withYear = options.year ?? true;
  const day = withDay ? weekday(date) : "";
  const [y, m, d] = [date.slice(0, 4), Number(date.slice(5, 7)), Number(date.slice(8, 10))];
  const month = short(MONTHS[m - 1]);
  switch (format) {
    case "iso":
      return [day, withYear ? date : date.slice(5)].filter(Boolean).join(" ");
    case "day-month":
      return [day, String(d), month, withYear ? y : ""].filter(Boolean).join(" ");
    case "month-day":
      return `${day ? `${day}, ` : ""}${month} ${d}${withYear ? `, ${y}` : ""}`;
  }
}

/** A long form for page headers: `Tuesday 2026-12-08`, `Tuesday 8 December 2026`, `Tuesday, December 8, 2026`. */
export function formatLongDate(date: string, format: DateFormat): string {
  const day = WEEKDAYS[weekdayIndex(date)] ?? "";
  const [y, m, d] = [date.slice(0, 4), Number(date.slice(5, 7)), Number(date.slice(8, 10))];
  const month = MONTHS[m - 1] ?? "";
  switch (format) {
    case "iso":
      return `${day} ${date}`;
    case "day-month":
      return `${day} ${d} ${month} ${y}`;
    case "month-day":
      return `${day}, ${month} ${d}, ${y}`;
  }
}

/** A month: `2026-12` (ISO) or `Dec 2026`; `long` gives `December 2026` in every format. */
export function formatMonth(month: string, format: DateFormat, long = false): string {
  const name = MONTHS[Number(month.slice(5, 7)) - 1] ?? "";
  if (long) return `${name} ${month.slice(0, 4)}`;
  return format === "iso" ? month : `${short(name)} ${month.slice(0, 4)}`;
}

/** The short name of a month (`Dec`), for chart axes. */
export function monthInitial(month: string): string {
  return short(MONTHS[Number(month.slice(5, 7)) - 1]);
}

export const WEEKDAY_NAMES = WEEKDAYS;

/**
 * The month the Budget page opens on: the one before today's, when it has data; otherwise the latest one with data that isn't in the future (a
 * payment made ahead can count for a month to come).
 */
export function defaultMonth(available: readonly string[], today: string): string | undefined {
  const [y, m] = today.slice(0, 7).split("-").map(Number) as [number, number];
  const previous = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  if (available.includes(previous)) return previous;
  return available.filter((month) => month <= today.slice(0, 7)).at(-1) ?? available.at(-1);
}
