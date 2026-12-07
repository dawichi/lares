import { describe, expect, test } from "bun:test";
import { checkPlainJson, DATA_NAME, vegaWithRows } from "../src/vega-spec.ts";

const compiled = () => ({
  $schema: "https://vega.github.io/schema/vega/v6.json",
  data: [{ name: DATA_NAME }, { name: "data_0", source: DATA_NAME, transform: [{ type: "aggregate" }] }],
  marks: [{ type: "rect", from: { data: "data_0" } }],
});

describe("the page's check of the compile worker's output", () => {
  test("plain JSON shaped like a Vega spec gets the rows on its named data source only", () => {
    const rows = [{ status: "playing", price: 19.99 }];
    const spec = vegaWithRows(compiled(), rows);
    expect(spec["data"]).toEqual([
      { name: DATA_NAME, values: rows },
      { name: "data_0", source: DATA_NAME, transform: [{ type: "aggregate" }] },
    ]);
  });

  test("anything that is not plain JSON is refused", () => {
    expect(checkPlainJson({ a: () => 1 })).toBe("/a: not plain JSON");
    expect(checkPlainJson({ a: new Date(0) })).toBe("/a: not plain JSON");
    expect(checkPlainJson({ a: Number.NaN })).toBe("/a: not a finite number");
    expect(checkPlainJson({ a: Symbol("x") })).toBe("/a: not plain JSON");
    expect(checkPlainJson(Object.create({ inherited: 1 }))).toBe(": not plain JSON");
    let deep: unknown = 1;
    for (let i = 0; i < 70; i++) deep = [deep];
    expect(checkPlainJson(deep)).toContain("too deep");
  });

  test("data loading, links and prototype keys are refused anywhere", () => {
    for (const key of ["url", "href", "loader", "__proto__", "constructor", "prototype"]) {
      const spec = compiled() as Record<string, unknown>;
      spec["marks"] = [{ type: "text", encode: { update: JSON.parse(`{"${key}": {"value": "x"}}`) } }];
      expect(() => vegaWithRows(spec, []), key).toThrow("refused");
    }
  });

  test("a result without marks, data or the named source is refused", () => {
    expect(() => vegaWithRows({ data: [] }, [])).toThrow("no marks");
    expect(() => vegaWithRows({ marks: [] }, [])).toThrow("no data list");
    expect(() => vegaWithRows({ marks: [], data: [{ name: "other" }] }, [])).toThrow(`no "${DATA_NAME}" data source`);
    expect(() => vegaWithRows([], [])).toThrow();
  });
});
