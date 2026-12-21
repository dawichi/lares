import { describe, expect, test } from "bun:test";
import {
  createChartTooltip,
  MAX_FIELD,
  MAX_ROWS,
  MAX_VALUE,
  noTooltip,
  placeTooltip,
  type SwatchSource,
  type TooltipEnv,
  tooltipContent,
} from "../src/lib/chart-tooltip.ts";

describe("tooltipContent", () => {
  test("a scalar is one line of text, including 0 and false", () => {
    expect(tooltipContent("Backlog")).toEqual({ kind: "text", text: "Backlog" });
    expect(tooltipContent(0)).toEqual({ kind: "text", text: "0" });
    expect(tooltipContent(false)).toEqual({ kind: "text", text: "false" });
    expect(tooltipContent(12.5)).toEqual({ kind: "text", text: "12.5" });
  });

  test("nothing to show: null, undefined, blank text, an empty object", () => {
    for (const none of [null, undefined, "", "  \n ", {}]) expect(tooltipContent(none)).toBeNull();
  });

  test("an object is a field/value list, in key order", () => {
    expect(tooltipContent({ Status: "Playing", Games: 3, Zero: 0 })).toEqual({
      kind: "rows",
      rows: [
        { field: "Status", value: "Playing" },
        { field: "Games", value: "3" },
        { field: "Zero", value: "0" },
      ],
    });
  });

  test("long values and names are bounded, and whitespace is flattened", () => {
    const content = tooltipContent({ [`k${"x".repeat(200)}`]: `a\nb${"y".repeat(10_000)}` });
    if (content?.kind !== "rows") throw new Error("rows expected");
    const [row] = content.rows;
    expect(row?.field.length).toBe(MAX_FIELD + 1);
    expect(row?.value.length).toBe(MAX_VALUE + 1);
    expect(row?.value.startsWith("a b")).toBe(true);
    expect(row?.value.endsWith("…")).toBe(true);
  });

  test("truncation never splits a surrogate pair", () => {
    const content = tooltipContent("😀".repeat(MAX_VALUE));
    if (content?.kind !== "text") throw new Error("text expected");
    expect(content.text.endsWith("…")).toBe(true);
    expect(content.text).not.toMatch(/[\ud800-\udbff]…$/);
  });

  test("many fields are capped with a summary row", () => {
    const many = Object.fromEntries(Array.from({ length: MAX_ROWS + 5 }, (_, i) => [`f${i}`, i]));
    const content = tooltipContent(many);
    if (content?.kind !== "rows") throw new Error("rows expected");
    expect(content.rows).toHaveLength(MAX_ROWS + 1);
    expect(content.rows.at(-1)).toEqual({ field: "…", value: "5 more" });
  });

  test("nested values are summarised, dates are ISO, markup stays text", () => {
    const content = tooltipContent({
      list: [1, [2], { a: 1 }, 4, 5, 6],
      obj: { a: 1 },
      day: new Date(Date.UTC(2026, 0, 2)),
      bad: new Date(Number.NaN),
      html: "<img src=x onerror=alert(1)>",
    });
    expect(content).toEqual({
      kind: "rows",
      rows: [
        { field: "list", value: "[1, […], {…}, 4, 5, …]" },
        { field: "obj", value: "{…}" },
        { field: "day", value: "2026-01-02T00:00:00.000Z" },
        { field: "bad", value: "" },
        { field: "html", value: "<img src=x onerror=alert(1)>" },
      ],
    });
  });
});

describe("placeTooltip", () => {
  const viewport = { width: 800, height: 600 };
  const size = { width: 100, height: 40 };

  test("sits beside the pointer", () => {
    expect(placeTooltip({ x: 100, y: 100 }, size, viewport)).toEqual({ x: 112, y: 112 });
  });

  test("flips before an edge", () => {
    expect(placeTooltip({ x: 790, y: 590 }, size, viewport)).toEqual({ x: 678, y: 538 });
  });

  test("stays inside the viewport, even when larger than it", () => {
    const at = placeTooltip({ x: 5, y: 5 }, { width: 2000, height: 2000 }, viewport);
    expect(at).toEqual({ x: 8, y: 8 });
    const tiny = placeTooltip({ x: 0, y: 0 }, size, { width: 50, height: 20 });
    expect(tiny).toEqual({ x: 8, y: 8 });
  });
});

/** A stand-in for the few DOM members the tooltip uses. */
class FakeNode {
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, string> = {};
  children: FakeNode[] = [];
  parent: FakeNode | null = null;
  textContent: string | null = null;
  measured = 0;
  clientHeight = 600;
  get scrollHeight() {
    return (this.children[0]?.children.length ?? 0) * 10;
  }
  constructor(readonly tag: string) {}
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  append(...nodes: FakeNode[]) {
    for (const node of nodes) {
      node.parent = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes: FakeNode[]) {
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    this.parent?.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  getBoundingClientRect() {
    this.measured++;
    return { width: 100, height: 40 };
  }
  text(): string[] {
    return this.children.length === 0 ? [this.textContent ?? ""] : this.children.flatMap((c) => c.text());
  }
}

function harness() {
  const body = new FakeNode("body");
  const created: FakeNode[] = [];
  const listeners = new Map<string, Set<unknown>>();
  const env = {
    document: {
      body,
      createElement: (tag: string) => {
        const node = new FakeNode(tag);
        created.push(node);
        return node;
      },
    },
    window: {
      innerWidth: 800,
      innerHeight: 600,
      addEventListener: (type: string, fn: unknown) => {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener: (type: string, fn: unknown) => {
        listeners.get(type)?.delete(fn);
      },
    },
  } as unknown as TooltipEnv;
  const count = () => [...listeners.values()].reduce((n, set) => n + set.size, 0);
  const fire = (type: string, event: unknown = {}) => {
    for (const fn of [...(listeners.get(type) ?? [])]) (fn as (e: unknown) => void)(event);
  };
  return { env, body, created, count, fire };
}

const move = (x = 50, y = 60) => ({ type: "pointermove", clientX: x, clientY: y }) as unknown as MouseEvent;
const out = { type: "mouseout", clientX: 0, clientY: 0 } as unknown as MouseEvent;

describe("createChartTooltip", () => {
  test("short windows keep whole rows and count the rest", () => {
    const { env, body } = harness();
    const tip = createChartTooltip(env);
    tip.handler(null, move(), {}, "first");
    const node = body.children[0];
    if (!node) throw new Error("Missing tooltip");
    node.clientHeight = 60;
    tip.handler(null, move(), {}, { A: 1, B: 2, C: 3, D: 4, E: 5 });
    expect(node.text()).toEqual(["A", "1", "B", "2", "…", "3 more"]);
  });

  test("invalid coordinates and late events after teardown cannot leave a tooltip", () => {
    const { env, body, count } = harness();
    const tip = createChartTooltip(env);
    tip.handler(null, move(NaN), {}, "invalid");
    expect(body.children).toHaveLength(0);
    tip.destroy();
    tip.handler(null, move(), {}, "late");
    expect(count()).toBe(0);
    expect(body.children).toHaveLength(0);
  });

  test("shows a role=tooltip element with the data hook, clamped and placed", () => {
    const { env, body } = harness();
    const tip = createChartTooltip(env);
    tip.handler(null, move(), { tooltip: "Backlog" }, "Backlog");
    const [node] = body.children;
    expect(node?.attributes.get("role")).toBe("tooltip");
    expect(node?.attributes.has("data-chart-tooltip")).toBe(true);
    expect(node?.text()).toEqual(["Backlog"]);
    expect(node?.style).toMatchObject({ left: "62px", top: "72px" });
  });

  test("a multi-field tooltip is a two-column list of text nodes", () => {
    const { env, body } = harness();
    createChartTooltip(env).handler(null, move(), {}, { Status: "Done", Games: 2 });
    const list = body.children[0]?.children[0];
    expect(list?.tag).toBe("dl");
    expect(list?.children.map((c) => [c.tag, c.textContent])).toEqual([
      ["dt", "Status"],
      ["dd", "Done"],
      ["dt", "Games"],
      ["dd", "2"],
    ]);
  });

  test("recovers the number 0 from the item when Vega passes null", () => {
    const { env, body } = harness();
    createChartTooltip(env).handler(null, move(), { tooltip: 0 }, null);
    expect(body.children[0]?.text()).toEqual(["0"]);
  });

  test("hides on mouseout and on the finalize call with nulls", () => {
    const { env, body } = harness();
    const tip = createChartTooltip(env);
    tip.handler(null, move(), { tooltip: "a" }, "a");
    tip.handler(null, out, { tooltip: "a" }, null);
    expect(body.children).toHaveLength(0);
    tip.handler(null, move(), { tooltip: "a" }, "a");
    tip.handler(null, null, null, null);
    expect(body.children).toHaveLength(0);
  });

  test("empty content hides a visible tooltip", () => {
    const { env, body } = harness();
    const tip = createChartTooltip(env);
    tip.handler(null, move(), { tooltip: "a" }, "a");
    tip.handler(null, move(), { tooltip: "" }, null);
    expect(body.children).toHaveLength(0);
  });

  test("moving along a mark only repositions: no rebuild, no re-measure", () => {
    const { env, body, created } = harness();
    const tip = createChartTooltip(env);
    tip.handler(null, move(10, 10), { tooltip: "a" }, "a");
    const [node] = body.children;
    const nodes = created.length;
    const measured = node?.measured;
    tip.handler(null, move(300, 200), { tooltip: "a" }, "a");
    expect(created).toHaveLength(nodes);
    expect(node?.measured).toBe(measured ?? -1);
    expect(node?.style).toMatchObject({ left: "312px", top: "212px" });
    tip.handler(null, move(300, 200), { tooltip: "b" }, "b");
    expect(node?.text()).toEqual(["b"]);
    expect(body.children).toHaveLength(1);
  });

  test("Escape, scroll and blur dismiss it; Escape holds until the pointer leaves", () => {
    for (const [type, event] of [
      ["keydown", { key: "Escape" }],
      ["scroll", {}],
      ["blur", {}],
    ] as const) {
      const { env, body, fire, count } = harness();
      const tip = createChartTooltip(env);
      tip.handler(null, move(), { tooltip: "a" }, "a");
      expect(count()).toBe(3);
      fire(type, event);
      expect(body.children).toHaveLength(0);
      expect(count()).toBe(0);
      tip.handler(null, move(), { tooltip: "a" }, "a");
      expect(body.children).toHaveLength(type === "keydown" ? 0 : 1);
      tip.handler(null, out, null, null);
      tip.handler(null, move(), { tooltip: "a" }, "a");
      expect(body.children).toHaveLength(1);
    }
  });

  test("other keys do nothing", () => {
    const { env, body, fire } = harness();
    createChartTooltip(env).handler(null, move(), { tooltip: "a" }, "a");
    fire("keydown", { key: "a" });
    expect(body.children).toHaveLength(1);
  });

  test("listeners exist only while visible, and destroy leaves nothing behind", () => {
    const { env, body, count } = harness();
    const tip = createChartTooltip(env);
    expect(count()).toBe(0);
    for (let i = 0; i < 5; i++) {
      tip.handler(null, move(), { tooltip: "a" }, "a");
      tip.handler(null, move(), { tooltip: "a" }, "a");
      expect(count()).toBe(3);
      tip.handler(null, out, null, null);
      expect(count()).toBe(0);
    }
    tip.handler(null, move(), { tooltip: "a" }, "a");
    tip.destroy();
    expect(count()).toBe(0);
    expect(body.children).toHaveLength(0);
  });

  test("noTooltip does nothing, so a thumbnail gets no tooltip and no native title", () => {
    const calls: unknown[] = [];
    const handler = { element: () => ({ setAttribute: (...args: unknown[]) => calls.push(args) }) };
    noTooltip(handler, move(), { tooltip: "a" }, "a");
    expect(calls).toHaveLength(0);
  });
});

describe("tooltip swatches", () => {
  const rows = { Experience: "45k", Fun: "30k", Month: "Jan" };
  const swatchesOf =
    (colors: Record<string, string | null>): SwatchSource =>
    (labels) =>
      labels.map((l) => colors[l] ?? null);
  const dts = (node: FakeNode | undefined) => node?.children[0]?.children.filter((c) => c.tag === "dt") ?? [];

  test("a matched label gets an aria-hidden swatch with the colour set through CSSOM; the others keep the room", () => {
    const { env, body } = harness();
    createChartTooltip(env, swatchesOf({ Experience: "#3f6c9e", Fun: "#b8742a" })).handler(null, move(), {}, rows);
    const [node] = body.children;
    const list = node?.children[0];
    expect(list?.attributes.has("data-swatches")).toBe(true);
    const [experience, fun, month] = dts(node);
    for (const [dt, label, color] of [
      [experience, "Experience", "#3f6c9e"],
      [fun, "Fun", "#b8742a"],
    ] as const) {
      const [swatch, text] = dt?.children ?? [];
      expect(swatch?.attributes.get("aria-hidden")).toBe("true");
      expect(swatch?.attributes.has("data-chart-swatch")).toBe(true);
      expect(swatch?.style["backgroundColor"]).toBe(color);
      expect(swatch?.children).toHaveLength(0);
      expect(swatch?.textContent).toBeNull();
      expect(text?.tag).toBe("span");
      expect(text?.textContent).toBe(label);
    }
    const [gap, text] = month?.children ?? [];
    expect(gap?.attributes.get("aria-hidden")).toBe("true");
    expect(gap?.attributes.has("data-chart-swatch-gap")).toBe(true);
    expect(gap?.attributes.has("data-chart-swatch")).toBe(false);
    expect(gap?.style["backgroundColor"]).toBeUndefined();
    expect(text?.textContent).toBe("Month");
    expect(node?.text()).toEqual(["", "Experience", "45k", "", "Fun", "30k", "", "Month", "Jan"]);
  });

  test("with no match, no source, a throwing source or text content the tooltip is unchanged", () => {
    const plain = [
      ["dt", "Experience"],
      ["dd", "45k"],
      ["dt", "Fun"],
      ["dd", "30k"],
      ["dt", "Month"],
      ["dd", "Jan"],
    ];
    const throwing: SwatchSource = () => {
      throw new Error("scale is gone");
    };
    for (const source of [undefined, swatchesOf({}), swatchesOf({ Other: "#3f6c9e" }), throwing]) {
      const { env, body } = harness();
      createChartTooltip(env, source).handler(null, move(), {}, rows);
      const list = body.children[0]?.children[0];
      expect(list?.attributes.has("data-swatches")).toBe(false);
      expect(list?.children.map((c) => [c.tag, c.textContent])).toEqual(plain);
    }
    const { env, body } = harness();
    createChartTooltip(env, () => ["#3f6c9e"]).handler(null, move(), {}, "Experience");
    expect(body.children[0]?.children[0]?.tag).toBe("div");
    expect(body.children[0]?.text()).toEqual(["Experience"]);
  });

  test("only a plain colour is applied: urls, variables and declarations are refused", () => {
    for (const bad of [
      "url(https://x.example/a.png)",
      "var(--primary)",
      "red; position: absolute",
      "transparent",
      "",
    ]) {
      const { env, body } = harness();
      createChartTooltip(env, swatchesOf({ Experience: bad })).handler(null, move(), {}, rows);
      expect(body.children[0]?.children[0]?.attributes.has("data-swatches")).toBe(false);
      expect(body.children[0]?.children[0]?.children[0]?.textContent).toBe("Experience");
    }
    const { env, body } = harness();
    createChartTooltip(env, swatchesOf({ Experience: "url(x)", Fun: "#b8742a" })).handler(null, move(), {}, rows);
    const [experience, fun] = dts(body.children[0]);
    expect(experience?.children[0]?.attributes.has("data-chart-swatch")).toBe(false);
    expect(experience?.children[0]?.style["backgroundColor"]).toBeUndefined();
    expect(fun?.children[0]?.style["backgroundColor"]).toBe("#b8742a");
  });

  test("the source gets the labels (never the summary row) and the hovered item", () => {
    const calls: unknown[][] = [];
    const { env } = harness();
    const item = { fill: "#111111" };
    const many = Object.fromEntries(Array.from({ length: MAX_ROWS + 3 }, (_, i) => [`f${i}`, i]));
    createChartTooltip(env, (labels, hovered) => {
      calls.push([labels, hovered]);
      return labels.map(() => "#3f6c9e");
    }).handler(null, move(), item, many);
    const [labels, hovered] = calls[0] ?? [];
    expect(hovered).toBe(item);
    expect((labels as string[]).slice(0, 2)).toEqual(["f0", "f1"]);
    expect((labels as string[]).at(-1)).toBe("");
  });

  test("the summary row never gets a swatch, even from a source that colours every label", () => {
    const { env, body } = harness();
    const many = Object.fromEntries(Array.from({ length: MAX_ROWS + 3 }, (_, i) => [`f${i}`, i]));
    createChartTooltip(env, (labels) => labels.map(() => "#3f6c9e")).handler(null, move(), {}, many);
    const all = dts(body.children[0]);
    expect(all).toHaveLength(MAX_ROWS + 1);
    expect(all.at(-1)?.children[0]?.attributes.has("data-chart-swatch")).toBe(false);
    expect(all.at(-1)?.children[1]?.textContent).toBe("…");
    expect(all[0]?.children[0]?.attributes.has("data-chart-swatch")).toBe(true);
  });

  test("a change of colour under the same text rebuilds the tooltip; the same colour only repositions", () => {
    const { env, body, created } = harness();
    let color = "#3f6c9e";
    const tip = createChartTooltip(env, (labels) => labels.map((l) => (l === "Experience" ? color : null)));
    tip.handler(null, move(), {}, rows);
    const count = created.length;
    tip.handler(null, move(90, 90), {}, rows);
    expect(created).toHaveLength(count);
    color = "#7aa6d6";
    tip.handler(null, move(90, 90), {}, rows);
    expect(dts(body.children[0])[0]?.children[0]?.style["backgroundColor"]).toBe("#7aa6d6");
    expect(body.children).toHaveLength(1);
  });

  test("a short window keeps whole rows, each with its swatch or gap", () => {
    const { env, body } = harness();
    const tip = createChartTooltip(env, swatchesOf({ A: "#3f6c9e", B: "#b8742a", C: "#5a8757" }));
    tip.handler(null, move(), {}, "first");
    const node = body.children[0];
    if (!node) throw new Error("Missing tooltip");
    node.clientHeight = 60;
    tip.handler(null, move(), {}, { A: 1, B: 2, C: 3, D: 4, E: 5 });
    expect(node.text()).toEqual(["", "A", "1", "", "B", "2", "", "…", "3 more"]);
    expect(dts(node).map((dt) => dt.children[0]?.attributes.has("data-chart-swatch"))).toEqual([true, true, false]);
  });
});
