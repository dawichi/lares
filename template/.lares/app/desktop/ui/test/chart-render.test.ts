import { beforeAll, describe, expect, test } from "bun:test";
import { type Rendered, type RenderInput, renderChart } from "./chart-render-helper.ts";

/**
 * Real rendering, not spec shapes (issue 16): each chart goes through the dashboard's pipeline (src/chart-pipeline.ts:
 * the theme, Vega-Lite's compiler, the page's check of the compiled result, the rows, Vega with the expression
 * interpreter, intrinsics frozen as in the page) and the assertions read what Vega painted: the bars, their
 * aggregated values and the scales. Every chart is drawn in several time zones, one process each (a process reads
 * its time zone once), and a chart must come out the same everywhere. Fictional rows.
 */

/** West and east of UTC, with and without a clock change in March; Kolkata is not a whole hour from UTC. */
const ZONES = [
  "UTC",
  "Pacific/Pago_Pago",
  "America/New_York",
  "Europe/Madrid",
  "Asia/Kolkata",
  "Pacific/Kiritimati",
] as const;

/** The first and last day of a month and the day around them, with two readings in March (mean 70, sum 140). */
const COSTS = [
  { date: "2026-02-28", amount_eur: 50 },
  { date: "2026-03-01", amount_eur: 80 },
  { date: "2026-03-31", amount_eur: 60 },
  { date: "2026-04-01", amount_eur: 40 },
];
const monthly = (aggregate: string, extra: Record<string, unknown> = {}) => ({
  mark: "bar",
  encoding: {
    x: { field: "date", timeUnit: "yearmonth", type: "ordinal", title: null },
    y: { aggregate, field: "amount_eur", type: "quantitative" },
    ...extra,
  },
});
/** Days of March with a clock change in New York (8th) and in Madrid (29th). */
const DAYS = ["2026-03-01", "2026-03-08", "2026-03-29", "2026-03-31", "2026-04-01"].map((date) => ({ date }));

const CASES = {
  monthlyMean: { chart: monthly("mean"), rows: COSTS },
  monthlySum: { chart: monthly("sum"), rows: COSTS },
  monthlyMeanOwnColour: { chart: monthly("mean", { color: { value: "chart-2" } }), rows: COSTS },
  monthlyMeanThumbnail: { chart: monthly("mean"), rows: COSTS, thumbnail: true },
  monthlyMeanObjectUnit: {
    chart: monthly("mean", { x: { field: "date", timeUnit: { unit: "yearmonth" }, type: "ordinal", title: null } }),
    rows: COSTS,
  },
  temporalMonths: {
    chart: monthly("sum", { x: { field: "date", timeUnit: "yearmonth", type: "temporal", title: null } }),
    rows: COSTS,
  },
  dailyCount: {
    chart: {
      mark: "bar",
      encoding: {
        x: { field: "date", timeUnit: "yearmonthdate", type: "temporal" },
        y: { aggregate: "count", type: "quantitative" },
      },
    },
    rows: DAYS,
  },
  lineByDay: {
    chart: {
      mark: "line",
      encoding: { x: { field: "date", type: "temporal" }, y: { field: "amount_eur", type: "quantitative" } },
    },
    rows: DAYS.map((row, i) => ({ ...row, amount_eur: i + 1 })),
  },
} satisfies Record<string, RenderInput>;
type CaseName = keyof typeof CASES;
const NAMES = Object.keys(CASES) as CaseName[];

const root = `${import.meta.dir}/..`;

/** Every case, drawn by one process in the given time zone. */
async function drawIn(zone: string): Promise<Record<CaseName, Rendered>> {
  const inputs = NAMES.map((name) => CASES[name]);
  const child = Bun.spawn([process.execPath, `${import.meta.dir}/chart-render-probe.ts`, JSON.stringify(inputs)], {
    cwd: root,
    env: { ...process.env, TZ: zone },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (code !== 0) throw new Error(`${zone}: exit ${code}: ${await new Response(child.stderr).text()}`);
  const results = JSON.parse(out.trim().split("\n").pop() ?? "[]") as Rendered[];
  return Object.fromEntries(NAMES.map((name, i) => [name, results[i]])) as Record<CaseName, Rendered>;
}

const drawn = new Map<string, Record<CaseName, Rendered>>();
beforeAll(async () => {
  const all = await Promise.all(ZONES.map(drawIn));
  for (const [i, zone] of ZONES.entries()) drawn.set(zone, all[i] as Record<CaseName, Rendered>);
}, 120_000);

const inZone = (zone: string, name: CaseName): Rendered => {
  const found = drawn.get(zone)?.[name];
  if (found === undefined) throw new Error(`${zone}/${name}: not drawn`);
  return found;
};
const values = (r: Rendered, field: string) => r.bars.map((bar) => bar.datum[field]);
const plotHeight = 240;

describe("a monthly bar chart that sets no colour (issue 16)", () => {
  test("a mean is drawn as the mean of the month, one bar per month, not stacked per date", () => {
    for (const zone of ZONES) {
      const r = inZone(zone, "monthlyMean");
      expect(r.bars.length, zone).toBe(3);
      expect(values(r, "mean_amount_eur"), zone).toEqual([50, 70, 40]);
      // The axis ends at the tallest bar (70), not at 140, the sum of March's two readings.
      expect(Math.max(...(r.domains["y"] as number[])), zone).toBe(70);
      expect(r.bars[1]?.height, zone).toBeCloseTo(plotHeight, 5);
      expect(r.bars[0]?.height, zone).toBeCloseTo((plotHeight * 50) / 70, 5);
      expect(r.bars[2]?.height, zone).toBeCloseTo((plotHeight * 40) / 70, 5);
      // Every bar stands on the axis: nothing is stacked above another bar.
      for (const bar of r.bars) expect(bar.y + bar.height, zone).toBeCloseTo(plotHeight, 5);
    }
  });

  test("each month keeps its own palette colour, as every other category of a bar chart does", () => {
    const r = inZone("UTC", "monthlyMean");
    expect(r.bars.map((bar) => bar.fill)).toEqual(["#c1", "#c2", "#c3"]);
    expect(r.domains["color"]).toEqual(["2026-02-01", "2026-03-01", "2026-04-01"]);
  });

  test("a sum is the sum of the month, one bar per month", () => {
    for (const zone of ZONES) {
      const r = inZone(zone, "monthlySum");
      expect(r.bars.length, zone).toBe(3);
      expect(values(r, "sum_amount_eur"), zone).toEqual([50, 140, 40]);
      expect(Math.max(...(r.domains["y"] as number[])), zone).toBe(140);
    }
  });

  test("a time unit written as an object groups the colour the same way", () => {
    for (const zone of ZONES) {
      const r = inZone(zone, "monthlyMeanObjectUnit");
      expect(r.bars.length, zone).toBe(3);
      expect(values(r, "mean_amount_eur"), zone).toEqual([50, 70, 40]);
      expect(Math.max(...(r.domains["y"] as number[])), zone).toBe(70);
    }
  });

  test("a view's own colour still wins, and draws the same bars", () => {
    for (const zone of ZONES) {
      const r = inZone(zone, "monthlyMeanOwnColour");
      expect(values(r, "mean_amount_eur"), zone).toEqual([50, 70, 40]);
      // chart-2 is a palette token: it resolves to the theme's second colour.
      expect(new Set(r.bars.map((bar) => bar.fill)), zone).toEqual(new Set(["#c2"]));
      expect(r.domains["color"], zone).toBeUndefined();
    }
  });

  test("a thumbnail draws the same bars and no axes", () => {
    for (const zone of ZONES) {
      const r = inZone(zone, "monthlyMeanThumbnail");
      expect(values(r, "mean_amount_eur"), zone).toEqual([50, 70, 40]);
      expect(r.furniture, zone).toBe(0);
      expect(r.labels, zone).toEqual([]);
      expect(Math.max(...(r.domains["y"] as number[])), zone).toBe(70);
    }
  });
});

describe("dates are the same days in every time zone (issue 16)", () => {
  test("a row dated the 1st is counted in its own month, west and east of UTC", () => {
    for (const zone of ZONES) {
      const r = inZone(zone, "monthlyMean");
      // `yearmonth_date` is the start of the month, in the viewer's own time: the 1st at midnight.
      expect(values(r, "yearmonth_date"), zone).toEqual(["2026-02-01T00:00", "2026-03-01T00:00", "2026-04-01T00:00"]);
      expect(r.domains["x"], zone).toEqual(["2026-02-01", "2026-03-01", "2026-04-01"]);
      expect(r.labels.slice(0, 3), zone).toEqual(["Feb 2026", "Mar 2026", "Apr 2026"]);
    }
  });

  test("the same holds for a temporal axis with a time unit", () => {
    for (const zone of ZONES) {
      const r = inZone(zone, "temporalMonths");
      expect(values(r, "yearmonth_date"), zone).toEqual(["2026-02-01T00:00", "2026-03-01T00:00", "2026-04-01T00:00"]);
      expect(values(r, "sum_amount_eur"), zone).toEqual([50, 140, 40]);
    }
  });

  test("days, including the days a clock changes, are drawn on their own day", () => {
    const days = ["2026-03-01", "2026-03-08", "2026-03-29", "2026-03-31", "2026-04-01"];
    for (const zone of ZONES) {
      const r = inZone(zone, "dailyCount");
      expect(values(r, "yearmonthdate_date"), zone).toEqual(days.map((day) => `${day}T00:00`));
      expect(values(r, "__count"), zone).toEqual([1, 1, 1, 1, 1]);
    }
  });

  test("a plain time axis starts and ends on the first and last day of the rows", () => {
    for (const zone of ZONES) {
      const r = inZone(zone, "lineByDay");
      expect(r.domains["x"], zone).toEqual(["2026-03-01", "2026-04-01"]);
    }
  });

  test("every chart comes out the same in every time zone", () => {
    for (const name of NAMES) {
      const reference = inZone("UTC", name);
      for (const zone of ZONES) expect(inZone(zone, name), `${zone}/${name}`).toEqual(reference);
    }
  });
});

describe("in this process's own time zone", () => {
  test("the chart is drawn without a window, and the page's own data check passes", async () => {
    const r = await renderChart(CASES.monthlyMean);
    expect(values(r, "mean_amount_eur")).toEqual([50, 70, 40]);
  });
});
