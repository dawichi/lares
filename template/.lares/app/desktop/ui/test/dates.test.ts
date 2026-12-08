import { describe, expect, test } from "bun:test";
import { addMonths, formatDate, formatLongDate, formatMonth, relative } from "../src/dates.ts";

describe("date display follows the setting", () => {
  test("formats", () => {
    expect(formatDate("2026-12-08", "iso")).toBe("Tue 2026-12-08");
    expect(formatDate("2026-12-08", "day-month")).toBe("Tue 8 Dec 2026");
    expect(formatDate("2026-12-08", "month-day")).toBe("Tue, Dec 8, 2026");
    expect(formatDate("2026-12-08", "day-month", { year: false })).toBe("Tue 8 Dec");
    expect(formatDate("2026-12-08", "iso", { weekday: false, year: false })).toBe("12-08");
    expect(formatDate("2026-12-08", "month-day", { weekday: false })).toBe("Dec 8, 2026");
    expect(formatLongDate("2026-12-08", "day-month")).toBe("Tuesday 8 December 2026");
    expect(formatMonth("2026-11", "iso")).toBe("2026-11");
    expect(formatMonth("2026-11", "day-month")).toBe("Nov 2026");
    expect(formatMonth("2026-11", "iso", true)).toBe("November 2026");
  });

  test("relative days and months", () => {
    expect(relative("2026-12-08", "2026-12-16")).toBe("in 8 days");
    expect(relative("2026-12-08", "2026-11-30")).toBe("8 days ago");
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
  });
});
