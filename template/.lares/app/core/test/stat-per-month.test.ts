/**
 * Stat views in v0.6.0: the per-month aggregate (an average over calendar months, never cut to the current period),
 * tile tones and the headline tile, more than six tiles, and the view badge, as doctor reports them.
 */
import { describe, expect, test } from "bun:test";
import { buildSnapshot, perMonth, type StatTile, statModel, type VaultPath, vaultPath } from "../src/index.ts";

const VIEW_SCHEMA = await Bun.file(new URL("../../../schemas/framework/view.schema.json", import.meta.url)).text();

const tile = (extra: Partial<StatTile> = {}): StatTile => ({
  label: "Per month",
  aggregate: "per-month",
  field: "amount",
  by: "date",
  ...extra,
});

// Synthetic spending: two in October, a refund in November, nothing in December, one in the future.
const rows = [
  { date: "2026-10-03", kind: "food", amount: 40 },
  { date: "2026-10-31", kind: "food", amount: 20.5 },
  { date: "2026-11-15", kind: "food", amount: -10.5 },
  { date: "2026-11-20", kind: "tax", amount: 300 },
  { date: "2027-01-02", kind: "food", amount: 999 },
  { date: null, kind: "food", amount: 70 },
  { date: "2026-09-01", kind: "food", amount: null },
  { date: "not a date", kind: "food", amount: 5 },
];
const TODAY = "2026-12-27";

describe("per-month", () => {
  test("from the first eligible row to today: empty and partial months count, refunds subtract, the future is out", () => {
    const { value, range } = perMonth(tile({ filter: [{ field: "kind", equals: "food" }] }), rows, TODAY);
    expect(range).toEqual({
      from: "2026-10-03",
      to: TODAY,
      firstMonth: "2026-10",
      lastMonth: "2026-12",
      months: 3,
      rows: 3,
      total: 50,
    });
    expect(value).toBe(16.67);
  });

  test("a row without a number does not start the range; one without a valid date is never counted", () => {
    // 2026-09-01 has no amount, so the range still starts in October.
    expect(perMonth(tile(), rows, TODAY).range?.firstMonth).toBe("2026-10");
    expect(perMonth(tile(), rows, TODAY).range?.rows).toBe(4);
  });

  test("until latest ends at the latest eligible row, never after today", () => {
    const { value, range } = perMonth(tile({ until: "latest" }), rows, TODAY);
    expect([range?.to, range?.months, range?.total, value]).toEqual(["2026-11-20", 2, 350, 175]);
  });

  test("a fixed since is inclusive and starts the range even before the first row", () => {
    const { value, range } = perMonth(tile({ since: "2026-10-31" }), rows, TODAY);
    // 2026-10-03 is before since; 2026-10-31 is on it and counts.
    expect([range?.from, range?.months, range?.rows, range?.total, value]).toEqual(["2026-10-31", 3, 3, 310, 103.33]);
    const early = perMonth(tile({ since: "2026-01-01" }), rows, TODAY);
    expect([early.range?.months, early.value]).toEqual([12, 29.17]);
  });

  test("today is inclusive, a row the day after is not", () => {
    const edge = [
      { date: "2026-12-27", amount: 10 },
      { date: "2026-12-28", amount: 1000 },
    ];
    expect(perMonth(tile(), edge, TODAY)).toEqual({
      value: 10,
      range: { from: TODAY, to: TODAY, firstMonth: "2026-12", lastMonth: "2026-12", months: 1, rows: 1, total: 10 },
    });
  });

  test("month boundaries: the last day of one year and the first of the next are two months", () => {
    const edge = [
      { date: "2025-12-31", amount: 30 },
      { date: "2026-01-01", amount: 30 },
    ];
    expect(perMonth(tile({ until: "latest" }), edge, "2026-01-01").range?.months).toBe(2);
    expect(perMonth(tile(), edge, "2026-03-15")).toMatchObject({ value: 15, range: { months: 4 } });
  });

  test("a datetime field places a row by its calendar date", () => {
    const timed = [{ at: "2026-11-30T23:59:00Z", amount: 12 }];
    expect(perMonth(tile({ by: "at" }), timed, TODAY).range).toMatchObject({ from: "2026-11-30", months: 2 });
  });

  test("refunds can make the average negative, and a net zero is zero", () => {
    expect(perMonth(tile(), [{ date: "2026-12-01", amount: -25 }], TODAY).value).toBe(-25);
    const net = [
      { date: "2026-11-01", amount: 25 },
      { date: "2026-12-01", amount: -25 },
    ];
    expect(perMonth(tile(), net, TODAY).value).toBe(0);
  });

  test("no usable range is null: no eligible row, only future rows, since after today, until latest with none", () => {
    expect(perMonth(tile(), [], TODAY)).toEqual({ value: null, range: null });
    expect(perMonth(tile(), [{ date: "2027-01-01", amount: 5 }], TODAY)).toEqual({ value: null, range: null });
    expect(perMonth(tile({ since: "2027-01-01" }), rows, TODAY)).toEqual({ value: null, range: null });
    expect(perMonth(tile({ since: "2026-12-01", until: "latest" }), rows, TODAY)).toEqual({
      value: null,
      range: null,
    });
    expect(perMonth(tile(), rows, "someday")).toEqual({ value: null, range: null });
  });

  test("a fixed since up to today with no rows is a real range: zero per month", () => {
    expect(perMonth(tile({ since: "2026-12-01" }), [], TODAY)).toMatchObject({ value: 0, range: { months: 1 } });
  });

  test("in a stat view: by falls back to the period field, and the tile is not cut to the current period", () => {
    const tiles = statModel(
      {
        period: { field: "date", unit: "month" },
        tiles: [
          { label: "This month", aggregate: "sum", field: "amount" },
          { label: "Per month", aggregate: "per-month", field: "amount", headline: true, tone: "chart-2" },
        ],
      },
      rows,
      TODAY,
    );
    expect(tiles.map((t) => [t.value, t.period, t.range?.months])).toEqual([
      [0, "2026-12", undefined],
      [116.67, undefined, 3],
    ]);
    expect(tiles[1]?.tile.headline).toBe(true);
    expect(tiles[1]?.tile.tone).toBe("chart-2");
    expect("range" in (tiles[0] ?? {})).toBe(false);
  });
});

function vault(views: Record<string, string>) {
  const files: Record<string, string> = {
    ".lares/schemas/framework/view.schema.json": VIEW_SCHEMA,
    ".lares/schemas/datasets/spend.resource.json": JSON.stringify({
      name: "spend",
      path: "spend.csv",
      schema: {
        fields: [
          { name: "date", type: "date" },
          { name: "kind", type: "string" },
          { name: "amount", type: "number" },
          { name: "year", type: "integer" },
        ],
      },
    }),
    "spend.csv": "date,kind,amount,year\n2026-10-03,food,40,2026\n2026-11-15,food,-10.5,2026\n",
    ...views,
  };
  const snapshot = buildSnapshot(
    new Map(Object.entries(files).map(([p, t]) => [vaultPath(p), t])) as Map<VaultPath, string>,
  );
  return { ...snapshot, issues: snapshot.issues.filter((i) => i.code.startsWith("view.")) };
}

const statView = (tiles: string, extra = "") =>
  `title: Spending\n${extra}placement: page\nsource:\n  dataset: spend\nstat:\n  tiles:\n${tiles}`;
const issuesOf = (yaml: string) => {
  const s = vault({ ".lares/views/v.view.yaml": yaml });
  return { messages: s.issues.map((i) => `${i.code} ${i.message}`), view: s.views[0] };
};

describe("doctor: stat views in v0.6.0", () => {
  test("a badge, tones, one headline, seven tiles and per-month tiles are valid and typed", () => {
    const tiles = [
      "    - { label: Per month, aggregate: per-month, field: amount, by: date, headline: true, tone: chart-1 }",
      "    - { label: Since Oct, aggregate: per-month, field: amount, by: date, since: 2026-10-01, until: latest, period: all }",
      ...["chart-2", "chart-3", "chart-4", "chart-6", "muted"].map(
        (tone) => `    - { label: N, aggregate: count, tone: ${tone} }`,
      ),
    ].join("\n");
    const { messages, view } = issuesOf(statView(`${tiles}\n`, "badge: Since 2025\n"));
    expect(messages).toEqual([]);
    expect(view?.badge).toBe("Since 2025");
    expect(view?.stat?.tiles.length).toBe(7);
    expect(view?.stat?.tiles[1]).toMatchObject({ since: "2026-10-01", until: "latest" });
  });

  test("eight tiles are allowed, nine are not", () => {
    const n = (k: number) => `${"    - { label: N, aggregate: count }\n".repeat(k)}`;
    expect(issuesOf(statView(n(8))).messages).toEqual([]);
    expect(issuesOf(statView(n(9))).messages).toEqual(["view.invalid /stat/tiles: Array has too many items (9 > 8)."]);
  });

  test("a badge is short plain text", () => {
    for (const badge of [`"${"x".repeat(33)}"`, '"two\\nlines"', '" padded"', '""', "[a]"]) {
      const { messages, view } = issuesOf(statView("    - { label: N, aggregate: count }\n", `badge: ${badge}\n`));
      expect(view).toBeUndefined();
      expect(messages.length).toBeGreaterThan(0);
      expect(messages.every((m) => m.startsWith("view.invalid /badge"))).toBe(true);
    }
    expect(
      issuesOf(statView("    - { label: N, aggregate: count }\n", `badge: "${"x".repeat(32)}"\n`)).messages,
    ).toEqual([]);
  });

  test("an unknown tone, or two headlines, are refused", () => {
    expect(issuesOf(statView("    - { label: N, aggregate: count, tone: red }\n")).messages[0]).toStartWith(
      "view.invalid /stat/tiles/0/tone",
    );
    expect(
      issuesOf(
        statView(
          "    - { label: A, aggregate: count, headline: true }\n    - { label: B, aggregate: count, headline: true }\n",
        ),
      ).messages,
    ).toEqual(["view.invalid /stat/tiles: at most one tile may be the headline (tiles 0, 1 are)"]);
    expect(issuesOf(statView("    - { label: A, aggregate: count, headline: false }\n")).messages).toEqual([]);
  });

  test("incompatible per-month combinations are refused, each with its pointer", () => {
    const cases: [string, string][] = [
      ["{ label: P, aggregate: per-month, by: date }", "/stat/tiles/0: a per-month tile needs field"],
      ["{ label: P, aggregate: per-month, field: amount }", "/stat/tiles/0: a per-month tile needs by"],
      ["{ label: P, aggregate: per-month, field: amount, by: date, compare: previous }", "/stat/tiles/0/compare:"],
      ["{ label: P, aggregate: per-month, field: amount, by: date, period: current }", "/stat/tiles/0/period:"],
      ["{ label: P, aggregate: per-month, field: amount, by: date, since: 2026-02-30 }", "/stat/tiles/0/since:"],
      ["{ label: P, aggregate: per-month, field: amount, by: date, since: last }", "/stat/tiles/0/since:"],
      ["{ label: P, aggregate: per-month, field: amount, by: date, until: tomorrow }", "/stat/tiles/0/until:"],
      ["{ label: S, aggregate: sum, field: amount, since: 2026-01-01 }", "/stat/tiles/0/since: only a per-month"],
      ["{ label: S, aggregate: sum, field: amount, until: latest }", "/stat/tiles/0/until: only a per-month"],
      ["{ label: P, aggregate: per-month, field: kind, by: date }", '/stat/tiles/0/field: "kind" is a string field'],
      ["{ label: P, aggregate: per-month, field: amount, by: year }", '/stat/tiles/0/by: "year" is an integer field'],
    ];
    for (const [t, expected] of cases) {
      const { messages, view } = issuesOf(statView(`    - ${t}\n`));
      expect(view).toBeUndefined();
      expect(messages.some((m) => m.startsWith(`view.invalid ${expected}`))).toBe(true);
    }
  });

  test("per-month takes the period field as its date field, and a non-date period field is refused", () => {
    const withPeriod = (field: string) =>
      `title: S\nplacement: page\nsource:\n  dataset: spend\nstat:\n  period: { field: ${field}, unit: month }\n  tiles:\n    - { label: P, aggregate: per-month, field: amount }\n`;
    expect(issuesOf(withPeriod("date")).messages).toEqual([]);
    expect(issuesOf(withPeriod("kind")).messages).toEqual([
      'view.invalid /stat/tiles/0: "kind" is a string field; per-month places rows by a date or datetime field',
    ]);
  });

  test("a per-month field the source doesn't have is an unknown field", () => {
    expect(issuesOf(statView("    - { label: P, aggregate: per-month, field: cost, by: date }\n")).messages).toEqual([
      "view.unknown-field The view names a field its source doesn't have: cost",
    ]);
  });
});
