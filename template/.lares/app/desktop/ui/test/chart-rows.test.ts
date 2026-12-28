import { describe, expect, test } from "bun:test";
import { localDate, localDateRows, temporalFields } from "../src/lib/chart-rows.ts";

describe("which fields a chart reads as dates", () => {
  test("a temporal channel or a time unit, whatever its type", () => {
    const chart = {
      mark: "bar",
      encoding: {
        x: { field: "date", timeUnit: "yearmonth", type: "ordinal" },
        y: { field: "amount_eur", type: "quantitative", aggregate: "sum" },
        color: { field: "kind", type: "nominal" },
        detail: { field: "due", type: "temporal" },
      },
    };
    expect([...temporalFields(chart)].sort()).toEqual(["date", "due"]);
  });

  test("layers, facets, repeats, conditions and transforms count", () => {
    const chart = {
      transform: [
        { timeUnit: "month", field: "paid", as: "m" },
        { filter: { field: "seen", timeUnit: "year", equal: 2026 } },
      ],
      layer: [
        { mark: "bar", encoding: { x: { field: "a", type: "temporal" } } },
        { spec: { mark: "bar", encoding: { x: { field: "b", timeUnit: "day" } } } },
        { mark: "rule", encoding: { opacity: { condition: { param: "p", field: "c", type: "temporal" }, value: 0 } } },
      ],
    };
    expect([...temporalFields(chart)].sort()).toEqual(["a", "b", "c", "paid", "seen"]);
  });

  test("text that only looks like a field is not one", () => {
    const chart = {
      mark: "text",
      encoding: {
        x: { field: "kind", type: "nominal" },
        text: { value: "date", type: "temporal" },
        tooltip: { field: 1, type: "temporal" },
      },
    };
    expect([...temporalFields(chart)]).toEqual([]);
    expect([...temporalFields(null)]).toEqual([]);
    expect([...temporalFields("temporal")]).toEqual([]);
  });

  test("a spec nested far deeper than any chart is not followed forever", () => {
    let deep: unknown = { field: "date", type: "temporal" };
    for (let i = 0; i < 200; i++) deep = { child: deep };
    expect([...temporalFields(deep)]).toEqual([]);
  });
});

describe("a date without a time becomes a local date", () => {
  test("a day, a month and a year", () => {
    expect(localDate("2026-03-01")).toBe("2026-03-01T00:00:00");
    expect(localDate("2026-03")).toBe("2026-03-01T00:00:00");
    expect(localDate("2026")).toBe("2026-01-01T00:00:00");
  });

  test("anything with a time, an offset or other text stays as it is", () => {
    for (const value of [
      "2026-03-01T10:30",
      "2026-03-01T10:30:00Z",
      "2026-03-01T10:30:00+02:00",
      "March",
      "",
      "20260301",
    ])
      expect(localDate(value)).toBe(value);
  });

  test("numbers, booleans and nulls stay as they are", () => {
    for (const value of [1772323200000, 2026, true, null, undefined]) expect(localDate(value)).toBe(value);
  });
});

describe("the rows of a chart", () => {
  const chart = {
    mark: "bar",
    encoding: {
      x: { field: "date", timeUnit: "yearmonth", type: "ordinal" },
      y: { field: "amount_eur", type: "quantitative" },
    },
  };
  const rows = [
    { date: "2026-03-01", amount_eur: 80, note: "2026-03-01" },
    { date: null, amount_eur: 60, note: "2026-03-31" },
    { date: "2026-03-31T09:00:00Z", amount_eur: 40, note: "" },
  ];

  test("only the temporal fields change, and only their date-only values", () => {
    expect(localDateRows(chart, rows)).toEqual([
      { date: "2026-03-01T00:00:00", amount_eur: 80, note: "2026-03-01" },
      { date: null, amount_eur: 60, note: "2026-03-31" },
      { date: "2026-03-31T09:00:00Z", amount_eur: 40, note: "" },
    ]);
  });

  test("the rows and the chart are never changed, and an untouched row is the same row", () => {
    const before = JSON.stringify(rows);
    const out = localDateRows(chart, rows);
    expect(JSON.stringify(rows)).toBe(before);
    expect(out[0]).not.toBe(rows[0]);
    expect(out[1]).toBe(rows[1]);
    expect(out[2]).toBe(rows[2]);
  });

  test("a chart without dates gives its rows back", () => {
    const plain = { mark: "bar", encoding: { x: { field: "note", type: "nominal" } } };
    expect(localDateRows(plain, rows)).toEqual(rows);
  });

  test("a field a row lacks is skipped", () => {
    expect(localDateRows(chart, [{ amount_eur: 1 }])).toEqual([{ amount_eur: 1 }]);
  });

  test("a date field named like an inherited property reads nothing from the prototype", () => {
    const odd = { mark: "bar", encoding: { x: { field: "constructor", type: "temporal" } } };
    expect(localDateRows(odd, [{ a: "2026-03-01" }])).toEqual([{ a: "2026-03-01" }]);
  });
});
