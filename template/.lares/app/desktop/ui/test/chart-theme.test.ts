import { describe, expect, test } from "bun:test";
import {
  BAR_HEIGHT,
  type ChartTokens,
  currencyOf,
  MAX_BAR,
  resolveToken,
  themedSpec,
  Y_STEP,
} from "../src/lib/chart-theme.ts";

const tokens: ChartTokens = {
  foreground: "#29251f",
  muted: "#6e675e",
  faint: "#eae5dd",
  primary: "#3f6c9e",
  categorical: ["#c1", "#c2", "#c3", "#c4", "#c5", "#c6"],
  sequential: ["#a", "#b", "#c", "#d", "#e"],
  font: "IBM Plex Sans",
};
const games = {
  mark: "bar",
  encoding: {
    x: { field: "status", type: "nominal", sort: ["backlog", "playing", "finished"], title: "Status" },
    y: { aggregate: "count", type: "quantitative", title: "Games" },
  },
};
const rows = [{ status: "playing" }, { status: "backlog" }, { status: "backlog" }, { status: "finished" }];
type Enc = Record<string, Record<string, unknown>>;
const enc = (spec: Record<string, unknown>) => spec["encoding"] as Enc;

describe("chart theme", () => {
  test("Games by status: whole-number ticks, horizontal labels, capped bars, a colour per status, no echo title", () => {
    const spec = themedSpec(games, rows, { tokens, width: 800 });
    expect(enc(spec)["y"]?.["axis"]).toEqual({ tickMinStep: 1, format: ",d" });
    expect(enc(spec)["x"]?.["axis"]).toEqual({ labelAngle: 0 });
    expect(enc(spec)["x"]?.["title"]).toBeNull();
    expect(enc(spec)["x"]?.["sort"]).toEqual(["backlog", "playing", "finished"]);
    expect(spec["width"]).toBe("container");
    expect(spec["mark"]).toEqual({ type: "bar", width: MAX_BAR });
    expect(spec["height"]).toBe(BAR_HEIGHT);
    expect(enc(spec)["color"]).toEqual({ field: "status", type: "nominal", legend: null });
    const config = spec["config"] as Record<string, Record<string, unknown>>;
    expect(config["range"]?.["category"]).toEqual(tokens.categorical);
    expect(config["axis"]?.["labelFont"]).toBe("IBM Plex Sans");
    expect(config["axisQuantitative"]).toEqual({ grid: true, tickCount: 5, labelOverlap: true });
  });

  test("Car costs by kind: sorted by value, untitled category axis, colours, euro ticks", () => {
    const chart = {
      mark: "bar",
      encoding: {
        y: { field: "kind", type: "nominal" },
        x: { aggregate: "sum", type: "quantitative", field: "amount_eur", title: "Net cost (EUR)" },
      },
    };
    const spec = themedSpec(chart, [{ kind: "fuel", amount_eur: 50.5 }], { tokens, width: 600 });
    expect(enc(spec)["y"]).toEqual({ field: "kind", type: "nominal", title: null, sort: "-x" });
    expect(enc(spec)["x"]?.["axis"]).toEqual({ format: "$,~f", tickCount: 5 });
    expect(enc(spec)["color"]).toEqual({ field: "kind", type: "nominal", legend: null });
    expect(spec["height"]).toEqual({ step: Y_STEP });
    const locale = (spec["config"] as Record<string, Record<string, Record<string, unknown>>>)["locale"]?.["number"];
    expect(locale?.["currency"]).toEqual(["€", ""]);
  });

  test("many or long categories angle the labels; other numbers get thousands separators", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ status: `a rather long status ${i}`, km: 1000.5 }));
    const chart = {
      mark: "bar",
      encoding: { x: { field: "status", type: "nominal" }, y: { field: "km", aggregate: "sum", type: "quantitative" } },
    };
    const spec = themedSpec(chart, many, { tokens, width: 600 });
    expect(spec["mark"]).toBe("bar");
    expect(enc(spec)["x"]?.["axis"]).toEqual({ labelAngle: -35, labelLimit: 96 });
    expect(enc(spec)["x"]?.["sort"]).toBe("-y");
    expect(enc(spec)["y"]?.["axis"]).toEqual({ format: ",~f" });
  });

  test("a view's own colour wins and palette tokens resolve; explicit settings win", () => {
    const single = {
      mark: "bar",
      encoding: {
        x: { field: "month", type: "ordinal", title: "Month" },
        y: { aggregate: "count", type: "quantitative", axis: null },
        color: { value: "primary" },
      },
    };
    const spec = themedSpec(single, [{ month: "2026-11" }], { tokens, width: 800 });
    expect(enc(spec)["color"]).toEqual({ value: "#3f6c9e" });
    expect(enc(spec)["y"]?.["axis"]).toBeNull();
    expect(enc(spec)["x"]?.["sort"]).toBeUndefined();
    const marked = themedSpec(
      { ...single, mark: { type: "bar", color: "chart-2" }, encoding: { x: single.encoding.x } },
      [],
      {
        tokens,
        width: 800,
      },
    );
    expect(marked["mark"]).toEqual({ type: "bar", color: "#c2", width: MAX_BAR });
    expect(enc(marked)["color"]).toBeUndefined();
    expect(resolveToken("#ff0000", tokens)).toBe("#ff0000");
    expect(currencyOf({ field: "price_eur" })).toBe("€");
    expect(currencyOf({ field: "km", title: "Fees (GBP)" })).toBe("£");
    expect(currencyOf({ field: "km" })).toBeNull();
  });

  test("thumbnails keep only readable marks: no text layers, point overlays, tooltips or parameters", () => {
    const layered = {
      title: "T",
      params: [{ name: "p" }],
      layer: [
        { mark: { type: "line", point: true, tooltip: true }, encoding: { tooltip: { field: "n" } } },
        { mark: "text", encoding: { text: { field: "n" } } },
        { title: "inner", mark: "rule" },
      ],
    };
    const thumb = themedSpec(layered, rows, { tokens, width: 300, thumbnail: true });
    const layers = thumb["layer"] as Record<string, unknown>[];
    expect(layers).toHaveLength(2);
    expect(layers[0]?.["mark"]).toEqual({ type: "line" });
    expect(layers[0]?.["encoding"]).toEqual({});
    expect(layers[1]?.["title"]).toBeUndefined();
    expect(thumb["params"]).toBeUndefined();
    // The chart itself is untouched, and a chart made only of text keeps it.
    expect(layered.layer).toHaveLength(3);
    const only = themedSpec({ layer: [{ mark: "text" }] }, rows, { tokens, width: 300, thumbnail: true });
    expect(only["layer"]).toHaveLength(1);
    // A full-size chart keeps everything.
    const full = themedSpec(layered, rows, { tokens, width: 300 });
    expect(full["layer"] as unknown[]).toHaveLength(3);
  });

  test("thumbnails drop the title and every axis", () => {
    const thumb = themedSpec({ title: "T", ...games }, rows, { tokens, width: 300, thumbnail: true });
    expect(thumb["title"]).toBeUndefined();
    expect((thumb["config"] as Record<string, Record<string, unknown>>)["axis"]?.["disable"]).toBe(true);
    expect(thumb["height"]).toBe(92);
    expect(enc(thumb)["x"]?.["axis"]).toBeNull();
    expect(enc(thumb)["y"]?.["axis"]).toBeNull();
  });
});

test("compiled labels follow the theme in layered charts, respecting explicit colours; thumbnails keep only the bars", async () => {
  const { compile } = await import("vega-lite");
  const chart = {
    layer: [
      { mark: "bar" },
      { mark: "text", encoding: { text: { value: "primary" } } },
      { mark: { type: "text", color: "muted" } },
      {
        layer: [
          { mark: "text", encoding: { color: { value: "foreground" } } },
          { mark: { type: "bar", color: "chart-2" } },
        ],
      },
      { mark: "text", encoding: { color: { value: "#abcdef" } } },
    ],
  };
  const original = JSON.stringify(chart);
  for (const theme of [tokens, { ...tokens, foreground: "#eeeeee", muted: "#cccccc", primary: "#7aa6d6" }]) {
    for (const thumbnail of [false, true]) {
      const spec = themedSpec(chart, [], { tokens: theme, width: 640, thumbnail });
      const marks = compile(spec as Parameters<typeof compile>[0]).spec.marks;
      // A thumbnail is too small to read the text layers: they are dropped, the bars keep the theme's colours.
      const expected = thumbnail
        ? [theme.primary, theme.categorical[1]]
        : [theme.primary, theme.foreground, theme.muted, theme.foreground, theme.categorical[1], "#abcdef"];
      expect(marks?.map((m) => m.encode?.update?.fill)).toEqual(expected.map((value) => ({ value })));
      if (!thumbnail) expect(marks?.[1]?.encode?.update?.text).toEqual({ value: "primary" });
    }
  }
  expect(JSON.stringify(chart)).toBe(original);
});

test("only colour constants resolve: fields, label strings and data are never read as tokens", async () => {
  const { compile } = await import("vega-lite");
  const chart = {
    mark: { type: "text", text: "muted" },
    encoding: {
      x: { field: "primary", type: "nominal" },
      text: { field: "foreground", type: "nominal" },
      color: { field: "chart-1", type: "nominal", legend: null },
    },
  };
  const spec = themedSpec(chart, [{ primary: "a", foreground: "muted", "chart-1": "b" }], { tokens, width: 600 });
  expect(spec["mark"]).toEqual({ type: "text", text: "muted" });
  expect(spec["encoding"]).toMatchObject({
    x: { field: "primary" },
    text: { field: "foreground" },
    color: { field: "chart-1" },
  });
  // Unset text marks and unset layers use the theme: the foreground for text, never the bar/primary colour.
  const config = themedSpec({ layer: [{ mark: "text" }] }, [], { tokens, width: 600 })["config"] as Record<
    string,
    Record<string, unknown>
  >;
  expect(config["text"]).toEqual({ color: tokens.foreground });
  expect(config["mark"]?.["color"]).toBe(tokens.primary);
  const marks = compile(
    themedSpec({ layer: [{ mark: "text", encoding: { text: { value: "foreground" } } }] }, [], {
      tokens,
      width: 600,
    }) as Parameters<typeof compile>[0],
  ).spec.marks;
  expect(marks?.[0]?.encode?.update?.fill).toEqual({ value: tokens.foreground });
  expect(marks?.[0]?.encode?.update?.text).toEqual({ value: "foreground" });
});

test("composed charts resolve nested marks without changing their field names", () => {
  const part = { layer: [{ mark: { type: "text", color: "muted" } }] };
  const resolved = { layer: [{ mark: { type: "text", color: tokens.muted } }] };
  for (const key of ["concat", "hconcat", "vconcat"]) {
    const result = themedSpec(
      {
        [key]: [
          { facet: { field: "primary" }, spec: part },
          { repeat: ["foreground"], spec: part },
        ],
      },
      [],
      { tokens, width: 800 },
    );
    expect(result[key]).toEqual([
      { facet: { field: "primary" }, spec: resolved },
      { repeat: ["foreground"], spec: resolved },
    ]);
  }
});

describe("static chart thumbnails", () => {
  const selection = { param: "at", empty: false };
  const hover = { ...selection, value: 0.18 };
  const fixed = { test: "datum.m > 0", value: 0.6 };
  const predicate = { and: [{ field: "m", gt: 0 }, { or: [{ not: selection }, selection] }] };

  async function thumbnail(opacity: object, transform: object[] = []) {
    const { compile } = await import("vega-lite");
    const { parse } = await import("vega");
    const { DATA_NAME, vegaWithRows } = await import("../src/vega-spec.ts");
    const chart = {
      layer: [
        { mark: "bar" },
        {
          params: [{ name: "at", select: { type: "point", fields: ["m"], on: "pointerover", clear: "pointerout" } }],
          mark: { type: "rect" },
          encoding: { opacity },
          transform,
        },
      ],
    };
    const original = structuredClone(chart);
    const thumb = themedSpec(chart, [], { tokens, width: 300, thumbnail: true });
    expect(chart).toEqual(original);
    const compiled = compile({ ...thumb, data: { name: DATA_NAME } } as Parameters<typeof compile>[0]).spec;
    // The compiler accepts dangling signals. The dashboard only discovers them when Vega parses the result.
    parse(vegaWithRows(JSON.parse(JSON.stringify(compiled)), [{ m: 1 }]) as never, undefined, { ast: true });
    return (thumb["layer"] as typeof chart.layer)[1];
  }

  test("a hover band keeps its zero opacity fallback", async () => {
    expect((await thumbnail({ condition: hover, value: 0 }))?.encoding?.opacity).toEqual({ value: 0 });
  });

  test("mixed conditions keep static tests and the field fallback", async () => {
    const fallback = { field: "m", type: "quantitative" };
    expect((await thumbnail({ condition: [hover, fixed], ...fallback }))?.encoding?.opacity).toEqual({
      condition: [fixed],
      ...fallback,
    });
  });

  test("logical tests depending on a selection fall back as a whole", async () => {
    expect((await thumbnail({ condition: { test: predicate, value: 1 }, value: 0 }))?.encoding?.opacity).toEqual({
      value: 0,
    });
  });

  test("selection filters disappear while static transforms retain their order", async () => {
    const first = { filter: "datum.m > 0" };
    const last = { calculate: "datum.m * 2", as: "double" };
    expect(
      (await thumbnail({ value: 1 }, [first, { filter: selection }, { filter: predicate }, last]))?.transform,
    ).toEqual([first, { filter: { field: "m", gt: 0 } }, last]);
  });
});

describe("a monthly bar chart's automatic colour groups the way its axis does (issue 16)", () => {
  const costs = [
    { date: "2026-03-05", amount_eur: 80 },
    { date: "2026-03-20", amount_eur: 60 },
    { date: "2026-04-02", amount_eur: 40 },
  ];
  const monthly = (timeUnit: unknown, type = "ordinal") => ({
    mark: "bar",
    encoding: {
      x: { field: "date", timeUnit, type },
      y: { aggregate: "mean", field: "amount_eur", type: "quantitative" },
    },
  });

  test("the colour carries the axis's time unit, so a month is one colour and one bar", () => {
    const spec = themedSpec(monthly("yearmonth"), costs, { tokens, width: 800 });
    expect(enc(spec)["color"]).toEqual({ field: "date", type: "nominal", timeUnit: "yearmonth", legend: null });
  });

  test("a time unit written as an object is carried as it is, and sizes the bars like the string form", () => {
    const written = themedSpec(monthly({ unit: "yearmonth", step: 1 }), costs, { tokens, width: 800 });
    expect(enc(written)["color"]).toEqual({
      field: "date",
      type: "nominal",
      timeUnit: { unit: "yearmonth", step: 1 },
      legend: null,
    });
    const plain = themedSpec(monthly("yearmonth"), costs, { tokens, width: 800 });
    // Two months: each bar is capped, not as wide as one of the three dates.
    expect(written["mark"]).toEqual(plain["mark"]);
    expect(plain["mark"]).toEqual({ type: "bar", width: MAX_BAR });
  });

  test("an axis without a time unit gets the colour it always had", () => {
    const spec = themedSpec(
      {
        mark: "bar",
        encoding: { x: { field: "date", type: "ordinal" }, y: { field: "amount_eur", type: "quantitative" } },
      },
      costs,
      { tokens, width: 800 },
    );
    expect(enc(spec)["color"]).toEqual({ field: "date", type: "nominal", legend: null });
  });

  test("a colour the view sets is left alone, by value, by field or by mark", () => {
    const own = { field: "kind", type: "nominal" };
    const byField = themedSpec(
      { ...monthly("yearmonth"), encoding: { ...monthly("yearmonth").encoding, color: own } },
      costs,
      { tokens, width: 800 },
    );
    expect(enc(byField)["color"]).toEqual(own);
    const byMark = themedSpec({ ...monthly("yearmonth"), mark: { type: "bar", color: "chart-3" } }, costs, {
      tokens,
      width: 800,
    });
    expect(enc(byMark)["color"]).toBeUndefined();
  });

  test("the view's spec is not changed", () => {
    const chart = monthly("yearmonth");
    const before = JSON.stringify(chart);
    themedSpec(chart, costs, { tokens, width: 800 });
    expect(JSON.stringify(chart)).toBe(before);
  });
});
