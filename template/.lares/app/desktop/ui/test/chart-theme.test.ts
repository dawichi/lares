import { describe, expect, test } from "bun:test";
import { BAR_HEIGHT, type ChartTokens, MAX_BAR, themedSpec, Y_STEP } from "../src/lib/chart-theme.ts";

const tokens: ChartTokens = {
  foreground: "#29251f",
  muted: "#6e675e",
  faint: "#eae5dd",
  primary: "#3f6c9e",
  categorical: ["#1", "#2", "#3", "#4", "#5", "#6"],
  sequential: ["#a", "#b", "#c", "#d", "#e"],
  font: "IBM Plex Sans",
};
const games = {
  mark: "bar",
  encoding: {
    x: { field: "status", type: "nominal", sort: "-y", title: "Status" },
    y: { aggregate: "count", type: "quantitative", title: "Games" },
  },
};
const rows = [{ status: "playing" }, { status: "backlog" }, { status: "backlog" }, { status: "finished" }];
type Enc = Record<string, Record<string, unknown>>;

describe("chart theme", () => {
  test("Games by status: whole-number count ticks, horizontal labels, capped bar width, a colour per status", () => {
    const spec = themedSpec(games, rows, { tokens, width: 800 });
    const enc = spec["encoding"] as Enc;
    expect(enc["y"]?.["axis"]).toEqual({ tickMinStep: 1, format: "d" });
    expect(enc["x"]?.["axis"]).toEqual({ labelAngle: 0 });
    expect(spec["width"]).toBe("container");
    expect(spec["mark"]).toEqual({ type: "bar", width: MAX_BAR });
    expect(spec["height"]).toBe(BAR_HEIGHT);
    expect(spec["autosize"]).toEqual({ type: "fit-x", contains: "padding" });
    expect(enc["color"]).toEqual({ field: "status", type: "nominal", legend: null });
    const config = spec["config"] as Record<string, Record<string, unknown>>;
    expect(config["range"]?.["category"]).toEqual(tokens.categorical);
    expect(config["axis"]?.["labelFont"]).toBe("IBM Plex Sans");
    expect(config["axisQuantitative"]).toEqual({ grid: true, tickCount: 5 });
  });

  test("many or long categories: fill the width and angle the labels", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ status: `a rather long status ${i}` }));
    const spec = themedSpec(games, many, { tokens, width: 600 });
    expect(spec["width"]).toBe("container");
    expect(spec["mark"]).toBe("bar");
    expect((spec["encoding"] as Enc)["x"]?.["axis"]).toEqual({ labelAngle: -35, labelLimit: 96 });
  });

  test("horizontal bars get a fixed thickness; sums of decimals keep normal ticks", () => {
    const chart = {
      mark: "bar",
      encoding: {
        y: { field: "kind", type: "nominal" },
        x: { aggregate: "sum", field: "amount", type: "quantitative" },
      },
    };
    const spec = themedSpec(chart, [{ kind: "a", amount: 1.5 }], { tokens, width: 600 });
    expect(spec["height"]).toEqual({ step: Y_STEP });
    expect((spec["encoding"] as Enc)["x"]?.["axis"]).toBeUndefined();
    const whole = themedSpec(chart, [{ kind: "a", amount: 3 }], { tokens, width: 600 });
    expect((whole["encoding"] as Enc)["x"]?.["axis"]).toEqual({ tickMinStep: 1, format: "d" });
  });

  test("an explicit axis setting and colour in the view win; thumbnails drop the title and axes", () => {
    const chart = {
      title: "T",
      mark: { type: "bar" },
      encoding: {
        x: { field: "status", type: "nominal", axis: { labelAngle: 45 } },
        y: { aggregate: "count", type: "quantitative", axis: null },
        color: { field: "status", type: "nominal" },
      },
    };
    const spec = themedSpec(chart, rows, { tokens, width: 800 });
    const enc = spec["encoding"] as Enc;
    expect(enc["x"]?.["axis"]).toEqual({ labelAngle: 45 });
    expect(enc["y"]?.["axis"]).toBeNull();
    expect(enc["color"]).toEqual({ field: "status", type: "nominal" });
    const thumb = themedSpec(chart, rows, { tokens, width: 300, thumbnail: true });
    expect(thumb["title"]).toBeUndefined();
    expect((thumb["config"] as Record<string, Record<string, unknown>>)["axis"]?.["disable"]).toBe(true);
    expect(thumb["height"]).toBe(92);
    expect((thumb["encoding"] as Enc)["x"]?.["axis"]).toBeNull();
    expect((thumb["encoding"] as Enc)["y"]?.["axis"]).toBeNull();
  });
});
