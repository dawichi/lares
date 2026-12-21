import { describe, expect, test } from "bun:test";
import { parse, View } from "vega";
import { expressionInterpreter } from "vega-interpreter";
import { compile } from "vega-lite";
import { colorEntries, colorScaleNames, MAX_LABEL, safeColor, swatchColors } from "../src/lib/chart-swatch.ts";
import { type ChartTokens, themedSpec } from "../src/lib/chart-theme.ts";
import { MAX_FIELD } from "../src/lib/chart-tooltip.ts";
import { DATA_NAME, vegaWithRows } from "../src/vega-spec.ts";

// Fictional data. The tooltip labels of a layered chart are the series' names, which are values of its colour scale.
const rows = [
  { month: "Jan", Experience: 45_000, Fun: 30_000, kind: "a" },
  { month: "Feb", Experience: 50_000, Fun: 20_000, kind: "b" },
  { month: "Mar", Experience: 52_000, Fun: 25_000, kind: "a" },
];
const light: ChartTokens = {
  foreground: "#29251f",
  muted: "#6e675e",
  faint: "#eae5dd",
  primary: "#3f6c9e",
  categorical: ["#3f6c9e", "#b8742a", "#5a8757", "#a5525e", "#7a68a6", "#3e878c"],
  sequential: ["#d5e1ee", "#a3bedc", "#6f97c3", "#3f6c9e", "#284a72"],
  font: "IBM Plex Sans",
};
const dark: ChartTokens = {
  ...light,
  foreground: "#ece7dd",
  primary: "#7aa6d6",
  categorical: ["#7aa6d6", "#e0a15c", "#8dbb87", "#d98590", "#a99bd4", "#6fb8bd"],
};

const x = { field: "month", type: "nominal" };
const series = (name: string, mark = "line") => ({
  mark,
  encoding: { x, y: { field: name, type: "quantitative" }, color: { datum: name, type: "nominal" } },
});
/** Experience and Fun as two layers, each coloured by its own name: the layered tooltip's labels. */
const layered = { layer: [series("Experience"), series("Fun"), series("Fun", "point")] };

/** The real pipeline of chart.tsx: theme, Vega-Lite compile, row attachment, Vega parse and run. */
async function run(chart: Record<string, unknown>, tokens: ChartTokens) {
  const spec = { ...themedSpec(chart, rows, { tokens, width: 600 }), data: { name: DATA_NAME } };
  const compiled = JSON.parse(JSON.stringify(compile(spec as never).spec)) as unknown;
  const view = new View(parse(vegaWithRows(compiled, rows) as never, undefined, { ast: true }), {
    expr: expressionInterpreter,
    renderer: "none",
  });
  await view.runAsync();
  return { compiled, view, svg: await view.toSVG() };
}

const colorsOf = (view: View, compiled: unknown, labels: string[], item: object | null = null) =>
  swatchColors(
    labels,
    colorEntries(colorScaleNames(compiled), (name) => view.scale(name)),
    item,
  );

describe("swatch colours from real Vega scales", () => {
  test("a layered chart's series labels get exactly the colours its marks are painted with, in both themes", async () => {
    const shown: Record<string, (string | null)[]> = {};
    for (const [name, tokens] of [
      ["light", light],
      ["dark", dark],
    ] as const) {
      const { compiled, view, svg } = await run(layered, tokens);
      try {
        expect(colorScaleNames(compiled)).toEqual(["color"]);
        const colors = colorsOf(view, compiled, ["Experience", "Fun"]);
        expect(colors).toEqual([tokens.categorical[0] ?? null, tokens.categorical[1] ?? null]);
        // The same colours are on the drawn marks (stroke of each line), not just in a table.
        for (const color of colors) expect(svg).toContain(`stroke="${color}"`);
        // And they are what the live scale answers.
        expect(colors).toEqual([view.scale("color")("Experience"), view.scale("color")("Fun")]);
        shown[name] = colors;
      } finally {
        view.finalize();
      }
    }
    expect(shown["light"]).not.toEqual(shown["dark"]);
  });

  test("only colour scales are read: axes, shape and a quantitative colour never give a swatch", async () => {
    // `month` is a value of the x scale, and `a` of the shape scale, but neither scale paints a mark's colour.
    const chart = {
      layer: [
        {
          mark: "point",
          encoding: {
            x,
            y: { field: "Experience", type: "quantitative" },
            shape: { field: "kind", type: "nominal" },
            color: { datum: "Experience", type: "nominal" },
          },
        },
      ],
    };
    const { compiled, view } = await run(chart, light);
    try {
      expect(colorScaleNames(compiled)).toEqual(["color"]);
      expect(colorsOf(view, compiled, ["Jan", "a", "b", "Experience"])).toEqual([
        null,
        null,
        null,
        light.categorical[0],
      ]);
    } finally {
      view.finalize();
    }
    const quantitative = await run(
      {
        mark: "bar",
        encoding: {
          x,
          y: { field: "Experience", type: "quantitative" },
          color: { field: "Fun", type: "quantitative" },
        },
      },
      light,
    );
    try {
      expect(colorScaleNames(quantitative.compiled)).toEqual([]);
      expect(colorsOf(quantitative.view, quantitative.compiled, ["Fun", "Experience", "Jan"])).toEqual([
        null,
        null,
        null,
      ]);
    } finally {
      quantitative.view.finalize();
    }
  });

  test("a chart with no colour scale gets no swatch, even when a label is a value of its x axis", async () => {
    const { compiled, view } = await run(
      { mark: "line", encoding: { x, y: { field: "Experience", type: "quantitative" } } },
      light,
    );
    try {
      expect(colorScaleNames(compiled)).toEqual([]);
      expect(colorsOf(view, compiled, ["Jan", "Feb", "Experience", ""])).toEqual([null, null, null, null]);
    } finally {
      view.finalize();
    }
  });

  test("a bar chart painted one colour per category gets those colours, which is what its bars show", async () => {
    const { compiled, view, svg } = await run(
      { mark: "bar", encoding: { x, y: { field: "Experience", type: "quantitative" } } },
      light,
    );
    try {
      expect(colorScaleNames(compiled)).toEqual(["color"]);
      const colors = colorsOf(view, compiled, ["Jan", "Feb", "Mar", "Apr"]);
      // The theme orders the bars by value, so the order of the colours follows the data; the set is the palette's.
      expect(colors.slice(0, 3).sort()).toEqual([...light.categorical.slice(0, 3)].sort());
      expect(colors[3]).toBeNull();
      for (const [i, label] of ["Jan", "Feb", "Mar"].entries()) {
        expect(colors[i]).toBe(view.scale("color")(label));
        expect(svg).toContain(`fill="${colors[i]}"`);
      }
    } finally {
      view.finalize();
    }
  });

  test("labels that are not values of the scale get nothing, and asking never extends the domain", async () => {
    const { compiled, view } = await run(layered, light);
    try {
      const before = [...view.scale("color").domain()];
      // Labels reach it already flattened, so only an exact match counts.
      expect(colorsOf(view, compiled, ["experience", "Experience ", "Unknown", "Fun2", "month", ""])).toEqual([
        null,
        null,
        null,
        null,
        null,
        null,
      ]);
      expect([...view.scale("color").domain()]).toEqual(before);
      expect(before).toEqual(["Experience", "Fun"]);
    } finally {
      view.finalize();
    }
  });

  test("independent layer scales: a shared label is resolved by the hovered mark, or left without a swatch", async () => {
    // Both scales hold "Experience", at different positions, so they paint it differently.
    const chart = {
      layer: [
        series("Experience"),
        {
          mark: "line",
          encoding: {
            x,
            y: { field: "Fun", type: "quantitative" },
            color: { field: "label", type: "nominal", sort: ["Fun", "Experience"] },
          },
        },
      ],
      resolve: { scale: { color: "independent" } },
    };
    const labelled = [
      ...rows.map((r) => ({ ...r, label: "Fun" })),
      ...rows.map((r) => ({ ...r, label: "Experience" })),
    ];
    const spec = { ...themedSpec(chart, labelled, { tokens: light, width: 600 }), data: { name: DATA_NAME } };
    const compiled = JSON.parse(JSON.stringify(compile(spec as never).spec)) as unknown;
    const view = new View(parse(vegaWithRows(compiled, labelled) as never, undefined, { ast: true }), {
      expr: expressionInterpreter,
      renderer: "none",
    });
    try {
      await view.runAsync();
      expect(colorScaleNames(compiled)).toEqual(["layer_0_color", "layer_1_color"]);
      const [first, second] = [light.categorical[0], light.categorical[1]];
      expect(first).not.toBe(second);
      expect(colorsOf(view, compiled, ["Experience", "Fun"])).toEqual([null, light.categorical[0] ?? null]);
      expect(colorsOf(view, compiled, ["Experience"], { stroke: first })).toEqual([first ?? null]);
      expect(colorsOf(view, compiled, ["Experience"], { fill: second })).toEqual([second ?? null]);
      expect(colorsOf(view, compiled, ["Experience"], { stroke: "#000000" })).toEqual([null]);
    } finally {
      view.finalize();
    }
  });
});

describe("colorEntries", () => {
  const ordinal = (domain: unknown[], paint: (v: unknown) => unknown) =>
    Object.assign((v: unknown) => paint(v), { type: "ordinal", domain: () => domain });

  test("passes only the scale's own domain values to it", () => {
    const asked: unknown[] = [];
    const scale = ordinal(["A", 2, true, "  B  "], (v) => {
      asked.push(v);
      return "#123456";
    });
    expect(colorEntries(["c"], () => scale)).toEqual([
      { label: "A", color: "#123456" },
      { label: "2", color: "#123456" },
      { label: "true", color: "#123456" },
      { label: "B", color: "#123456" },
    ]);
    expect(asked).toEqual(["A", 2, true, "  B  "]);
  });

  test("skips what could only be guessed at", () => {
    const hugeDomain = Array.from({ length: 501 }, (_, i) => `v${i}`);
    const lookups: Record<string, unknown> = {
      band: Object.assign(() => "#111111", { type: "band", domain: () => ["A"] }),
      notAFunction: { type: "ordinal", domain: () => ["A"] },
      huge: ordinal(hugeDomain, () => "#111111"),
      throws: ordinal(["A"], () => "#111111"),
      odd: ordinal([new Date(0), { a: 1 }, null, "", "x".repeat(MAX_LABEL + 1), "ok"], () => "#222222"),
    };
    const lookup = (name: string) => {
      if (name === "throws") throw new Error("Unrecognized scale or projection");
      return lookups[name];
    };
    expect(colorEntries(["band", "notAFunction", "huge", "throws", "odd", "missing"], lookup)).toEqual([
      { label: "ok", color: "#222222" },
    ]);
  });

  test("a colour that isn't a plain colour is kept as an entry without one, so it can't be guessed around", () => {
    const entries = colorEntries(["c"], () =>
      ordinal(["A", "B"], (v) => (v === "A" ? "url(https://x.example/a)" : "#abcdef")),
    );
    expect(entries).toEqual([
      { label: "A", color: null },
      { label: "B", color: "#abcdef" },
    ]);
    expect(swatchColors(["A", "B"], entries, null)).toEqual([null, "#abcdef"]);
  });

  test("the tooltip and the swatch module agree on the longest label", () => {
    expect(MAX_LABEL).toBe(MAX_FIELD);
  });
});

describe("swatchColors", () => {
  const entries = [
    { label: "A", color: "#111111" },
    { label: "A", color: "#111111" },
    { label: "B", color: "#222222" },
    { label: "B", color: "#333333" },
    { label: "C", color: "#444444" },
    { label: "C", color: null },
  ];
  test("agreeing entries give a colour; disagreeing ones need the mark; a missing colour never counts", () => {
    expect(swatchColors(["A", "B", "C", "D", ""], entries, null)).toEqual(["#111111", null, null, null, null]);
    expect(swatchColors(["B"], entries, { stroke: "#333333" })).toEqual(["#333333"]);
    expect(swatchColors(["B"], entries, { fill: "#222222", stroke: "#333333" })).toEqual([null]);
    expect(swatchColors(["B"], entries, { fill: "#222222" })).toEqual(["#222222"]);
    expect(swatchColors(["C"], entries, { fill: "#444444" })).toEqual(["#444444"]);
    expect(swatchColors(["B"], entries, { stroke: 12 })).toEqual([null]);
  });
});

describe("safeColor", () => {
  test("hex colours, colour functions and keywords pass", () => {
    for (const ok of [
      "#3f6c9e",
      "#FFF",
      "#11223344",
      "rgb(1, 2, 3)",
      "rgba(1 2 3 / 50%)",
      "hsl(200 50% 40%)",
      "oklch(0.6 0.1 250)",
      "steelblue",
    ]) {
      expect(safeColor(ok)).toBe(ok);
    }
    expect(safeColor("  #abc ")).toBe("#abc");
  });
  test("anything else, and anything that paints nothing, is refused", () => {
    for (const bad of [
      "url(https://x.example/a.png)",
      "var(--primary)",
      "red; background: url(x)",
      "#12",
      "#12345",
      "rgb(1,2,3) url(x)",
      "expression(alert(1))",
      "calc(1px)",
      "transparent",
      "none",
      "currentColor",
      "",
      "x".repeat(100),
      12,
      null,
      undefined,
      {},
    ]) {
      expect(safeColor(bad)).toBeNull();
    }
  });
});

describe("colorScaleNames", () => {
  test("follows fill and stroke rules in nested groups, ignores other channels, scales of other types and shadowing groups", () => {
    const rule = (scale: string) => ({ scale, field: "f" });
    const compiled = {
      scales: [
        { name: "a", type: "ordinal" },
        { name: "b", type: "ordinal" },
        { name: "c", type: "ordinal" },
        { name: "d", type: "linear" },
        { name: "e", type: "ordinal" },
        { name: "unused", type: "ordinal" },
      ],
      marks: [
        { type: "rect", encode: { update: { fill: [{ test: "true", ...rule("a") }, { value: "red" }] } } },
        {
          type: "group",
          marks: [
            { type: "line", encode: { enter: { stroke: rule("b"), shape: rule("c") }, hover: { fill: rule("d") } } },
          ],
        },
        {
          type: "group",
          scales: [{ name: "e", type: "ordinal" }],
          marks: [{ type: "symbol", encode: { update: { fill: rule("e") } } }],
        },
        { type: "symbol", encode: { update: { size: rule("unused"), fill: { scale: { signal: "s" } } } } },
      ],
    };
    expect(colorScaleNames(compiled)).toEqual(["a", "b"]);
    expect(colorScaleNames(null)).toEqual([]);
    expect(colorScaleNames({ marks: "x", scales: 3 })).toEqual([]);
  });
});
