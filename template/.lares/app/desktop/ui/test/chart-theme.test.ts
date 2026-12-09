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

  test("thumbnails drop the title and every axis", () => {
    const thumb = themedSpec({ title: "T", ...games }, rows, { tokens, width: 300, thumbnail: true });
    expect(thumb["title"]).toBeUndefined();
    expect((thumb["config"] as Record<string, Record<string, unknown>>)["axis"]?.["disable"]).toBe(true);
    expect(thumb["height"]).toBe(92);
    expect(enc(thumb)["x"]?.["axis"]).toBeNull();
    expect(enc(thumb)["y"]?.["axis"]).toBeNull();
  });
});
