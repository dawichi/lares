/** Calendar validation for ISO 8601 values. Pure string checks; no Date parsing quirks. */

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/;
const YEARMONTH = /^(\d{4})-(\d{2})$/;

function daysInMonth(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

export function isValidDate(text: string): boolean {
  const match = DATE.exec(text);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export function isValidDateTime(text: string): boolean {
  const match = DATETIME.exec(text);
  if (match === null || !isValidDate(match[1] ?? "")) return false;
  const offset = match[6];
  if (offset !== undefined && offset !== "Z") {
    const [h, m] = offset.slice(1).split(":").map(Number);
    if ((h ?? 99) > 23 || (m ?? 99) > 59) return false;
  }
  return Number(match[2]) <= 23 && Number(match[3]) <= 59 && Number(match[4]) <= 59;
}

export function isValidYearMonth(text: string): boolean {
  const match = YEARMONTH.exec(text);
  return match !== null && Number(match[2]) >= 1 && Number(match[2]) <= 12;
}

export function isValidYear(text: string): boolean {
  return /^\d{4}$/.test(text);
}
