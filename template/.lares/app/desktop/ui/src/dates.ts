/** Date display helpers (spec/ui.md, Typography): ISO dates with a weekday, relative text as secondary. */
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const utc = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));

export function weekday(date: string): string {
  return WEEKDAYS[new Date(utc(date)).getUTCDay()] ?? "";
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
