import { describe, expect, test } from "bun:test";
import { boardModel, matches, statModel, tableModel } from "../src/view-kinds.ts";
import type { ViewRecordRow } from "../src/views.ts";

const rec = (line: number, values: Record<string, string | number | null>): ViewRecordRow => ({
  path: "a.csv" as ViewRecordRow["path"],
  line,
  values,
});
const costs = [
  rec(2, { date: "2026-11-03", kind: "fuel", amount: 50 }),
  rec(3, { date: "2026-11-20", kind: "service", amount: 120.5 }),
  rec(4, { date: "2026-12-02", kind: "fuel", amount: 55 }),
  rec(5, { date: "2026-10-01", kind: "fuel", amount: 48 }),
  rec(6, { date: null, kind: "tax", amount: 90 }),
];

describe("view kinds", () => {
  test("filters", () => {
    expect(matches({ k: "fuel" }, [{ field: "k", in: ["fuel", "toll"] }])).toBe(true);
    expect(matches({ k: "fuel" }, [{ field: "k", not: "fuel" }])).toBe(false);
    expect(matches({ d: "2026-11-03" }, [{ field: "d", gte: "2026-11-01", lte: "2026-11-30" }])).toBe(true);
    expect(matches({ d: null }, [{ field: "d", empty: true }])).toBe(true);
    expect(matches({ n: 5 }, [{ field: "n", gte: 6 }])).toBe(false);
  });

  test("table: filter, sort newest first with empty last, limit, groups", () => {
    const t = tableModel(
      { columns: [{ field: "date" }], sort: [{ field: "date", order: "desc" }], group: "kind", limit: 4 },
      costs,
    );
    expect(t.rows.map((r) => r.line)).toEqual([4, 3, 2, 5]);
    expect(t.matching).toBe(5);
    expect(t.groups?.map((g) => [g.key, g.rows.length])).toEqual([
      ["fuel", 3],
      ["service", 1],
    ]);
  });

  test("stat: the current period against the previous one, latest, all-time", () => {
    const tiles = statModel(
      {
        period: { field: "date", unit: "month" },
        tiles: [
          { label: "Spent", aggregate: "sum", field: "amount", compare: "previous" },
          { label: "Fill-ups", aggregate: "count", filter: [{ field: "kind", equals: "fuel" }], compare: "previous" },
          { label: "Last kind", aggregate: "latest", field: "kind", period: "all" },
          { label: "Average", aggregate: "average", field: "amount", period: "all" },
          { label: "Max", aggregate: "max", field: "amount", period: "all" },
        ],
      },
      costs.map((c) => c.values),
      "2026-12-08",
    );
    expect(tiles.map((t) => [t.label, t.value, t.previous])).toEqual([
      ["Spent", 55, 170.5],
      ["Fill-ups", 1, 1],
      ["Last kind", "fuel", undefined],
      ["Average", 72.7, undefined],
      ["Max", 120.5, undefined],
    ]);
    expect(tiles[0]?.period).toBe("2026-12");
  });

  test("board: listed columns first, empty ones kept, the rest after", () => {
    const b = boardModel({ group: "kind", title: "kind", columns: ["service", "toll"] }, costs);
    expect(b.columns.map((c) => [c.value, c.rows.length])).toEqual([
      ["service", 1],
      ["toll", 0],
      ["fuel", 3],
      ["tax", 1],
    ]);
    expect(boardModel({ group: "kind", title: "kind" }, costs, ["tax", "fuel"]).columns[0]?.value).toBe("tax");
  });
});

test("stat: anchor latest counts the latest period with rows, up to today", () => {
  const rows = [
    { date: "2026-10-03", amount: 10 },
    { date: "2026-11-05", amount: 20 },
    { date: "2027-01-01", amount: 99 },
  ];
  const [tile] = statModel(
    {
      period: { field: "date", unit: "month", anchor: "latest" },
      tiles: [{ label: "Spent", aggregate: "sum", field: "amount", compare: "previous" }],
    },
    rows,
    "2026-12-08",
  );
  expect([tile?.period, tile?.value, tile?.previous]).toEqual(["2026-11", 20, 10]);
});
