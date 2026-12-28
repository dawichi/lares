/**
 * The rules behind a stat view's tiles (lib/stat-tiles.ts, spec/views.md v0.6.0): the format a tile gets, the
 * headline, the tone, the badge and how a long value steps down. Pure: no DOM, no vault. Fictional data only.
 */
import { describe, expect, test } from "bun:test";
import { MAX_VIEW_BADGE, type PerMonthRange, type StatTile, type StatTone } from "@lares/core";
import {
  badgeOf,
  headlineIndex,
  rangeText,
  STAT_TONES,
  tileFormat,
  toneOf,
  valueScale,
} from "../src/lib/stat-tiles.ts";

const tile = (extra: Partial<StatTile> = {}): StatTile => ({ label: "T", aggregate: "sum", ...extra });
const INTEGER = { format: "integer" as const };
const MONEY = { format: "money" as const, currency: "USD" };

describe("tileFormat", () => {
  test("an average of an integer field is not rounded to an integer: 4.5 stays 4.5", () => {
    expect(tileFormat(tile({ aggregate: "average", field: "units" }), INTEGER).format).toBe("number");
  });

  test("a per-month figure is a number, with a field or without one", () => {
    expect(tileFormat(tile({ aggregate: "per-month", field: "units" }), INTEGER).format).toBe("number");
    expect(tileFormat(tile({ aggregate: "per-month" }), INTEGER).format).toBe("number");
  });

  test("an explicit format wins over every inference", () => {
    expect(tileFormat(tile({ aggregate: "average", field: "units", format: "integer" }), INTEGER).format).toBe(
      "integer",
    );
    expect(tileFormat(tile({ aggregate: "per-month", field: "units", format: "integer" }), INTEGER).format).toBe(
      "integer",
    );
    expect(tileFormat(tile({ aggregate: "sum", field: "total", format: "percent" }), MONEY).format).toBe("percent");
  });

  test("money stays money for an average, and a count, a sum and a latest value of an integer stay integers", () => {
    expect(tileFormat(tile({ aggregate: "average", field: "spent" }), MONEY)).toEqual({
      format: "money",
      currency: "USD",
    });
    for (const aggregate of ["sum", "min", "max", "latest"])
      expect(tileFormat(tile({ aggregate, field: "units" }), INTEGER).format).toBe("integer");
    expect(tileFormat(tile({ aggregate: "count" }), INTEGER).format).toBe("integer");
    expect(tileFormat(tile({ aggregate: "count", field: "title" }), { format: "text" }).format).toBe("integer");
  });

  test("the currency is the tile's, else the field's, else euros", () => {
    expect(tileFormat(tile({ currency: "GBP" }), MONEY).currency).toBe("GBP");
    expect(tileFormat(tile({}), MONEY).currency).toBe("USD");
    expect(tileFormat(tile({}), INTEGER).currency).toBe("EUR");
  });
});

describe("tone, headline and badge", () => {
  test("a tone is one of the six chart colours or muted; anything else is ignored", () => {
    expect(STAT_TONES).toEqual(["chart-1", "chart-2", "chart-3", "chart-4", "chart-5", "chart-6", "muted"]);
    for (const tone of STAT_TONES) expect(toneOf(tile({ tone }))).toBe(tone);
    // A tone that got past the schema (it becomes an attribute the stylesheet selects on) is dropped.
    for (const tone of ["chart-7", "red", ""]) expect(toneOf(tile({ tone: tone as StatTone }))).toBeUndefined();
    expect(toneOf(tile())).toBeUndefined();
  });

  test("the headline is the first tile that asks for it", () => {
    const of = (...flags: (boolean | undefined)[]) =>
      flags.map((headline) => ({ tile: tile(headline === undefined ? {} : { headline }) }));
    expect(headlineIndex(of(false, true, true))).toBe(1);
    expect(headlineIndex(of(undefined, undefined))).toBe(-1);
    expect(headlineIndex([])).toBe(-1);
  });

  test("a badge is trimmed plain text of at most 32 characters", () => {
    const view = (badge?: string) => (badge === undefined ? {} : { badge });
    expect(MAX_VIEW_BADGE).toBe(32);
    expect(badgeOf(view("  Q4 2026 "))).toBe("Q4 2026");
    expect(badgeOf(view("x".repeat(40)))).toBe("x".repeat(MAX_VIEW_BADGE));
    expect(Array.from(badgeOf(view("é".repeat(40))) ?? "")).toHaveLength(MAX_VIEW_BADGE);
    for (const none of ["", "   ", undefined]) expect(badgeOf(view(none))).toBeUndefined();
  });
});

describe("valueScale", () => {
  test("a longer value steps down a size, so a long amount stays on one line", () => {
    expect(valueScale("€1,200.00")).toBe("lg");
    expect(valueScale("12")).toBe("xl");
    expect(valueScale("€12,345.67")).toBe("lg");
    expect(valueScale("€123,456.78")).toBe("lg");
    expect(valueScale("€12,345,678.90")).toBe("md");
    expect(valueScale("€123,456,789.00")).toBe("md");
    expect(valueScale("€1,234,567,890.12")).toBe("sm");
  });
});

describe("rangeText", () => {
  const range = (extra: Partial<PerMonthRange>): PerMonthRange => ({
    from: "2026-10-03",
    to: "2026-12-27",
    firstMonth: "2026-10",
    lastMonth: "2026-12",
    months: 3,
    rows: 14,
    total: 900,
    ...extra,
  });
  const format = {
    month: (m: string) => `M(${m})`,
    day: (d: string) => `D(${d})`,
  };

  test("the visible text is the first and last month and the count; the precise text has the days and the rows", () => {
    expect(rangeText(range({}), format)).toEqual({
      visible: "M(2026-10) – M(2026-12) · 3 months",
      precise: "Average per month over 3 months, from D(2026-10-03) to D(2026-12-27) (14 rows)",
    });
  });

  test("one month is named once, and a single row is not plural", () => {
    const one = rangeText(
      range({ from: "2026-12-05", to: "2026-12-27", firstMonth: "2026-12", lastMonth: "2026-12", months: 1, rows: 1 }),
      format,
    );
    expect(one.visible).toBe("M(2026-12) · 1 month");
    expect(one.precise).toBe("Average per month over 1 month, from D(2026-12-05) to D(2026-12-27) (1 row)");
  });

  test("a range across a year keeps both years; the count is core's, never recomputed", () => {
    const text = rangeText(
      range({ from: "2025-11-01", to: "2026-02-10", firstMonth: "2025-11", lastMonth: "2026-02", months: 4 }),
      format,
    );
    expect(text.visible).toBe("M(2025-11) – M(2026-02) · 4 months");
    // Core says 7; the module repeats it even when it disagrees with the two months.
    expect(rangeText(range({ months: 7 }), format).visible).toContain("· 7 months");
  });
});
