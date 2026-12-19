import { describe, expect, test } from "bun:test";
import { areaTabs, areaViewOrder, buildSnapshot, readViewOrder, tabSlug, type VaultPath } from "../src/index.ts";

const schema = (name: string) => new URL(`../../../schemas/${name}`, import.meta.url);
const STATUS_SCHEMA = await Bun.file(schema("types/status.schema.json")).text();
const VIEW_SCHEMA = await Bun.file(schema("framework/view.schema.json")).text();

const view = (placement: string) =>
  `title: A view\nplacement: ${placement}\nsource:\n  notes: { type: status }\ntable:\n  columns: [{ field: title }]\n`;

/** One area `car` whose views are `name -> placement` (a YAML flow value), with the given status frontmatter. */
function vault(views: Record<string, string>, extra: string, area = "car") {
  const files = new Map<VaultPath, string>([
    [".lares/schemas/types/status.schema.json" as VaultPath, STATUS_SCHEMA],
    [".lares/schemas/framework/view.schema.json" as VaultPath, VIEW_SCHEMA],
    [
      `areas/${area}/status.md` as VaultPath,
      `---\ntype: status\narea: ${area}\nupdated: 2026-11-20\nsummary: Test.\n${extra}---\n\n# Car\n`,
    ],
  ]);
  for (const [name, placement] of Object.entries(views)) {
    files.set(`.lares/views/${name}.view.yaml` as VaultPath, view(placement));
  }
  return files;
}

const VIEWS = {
  "a-cost": "{ area: car, tab: Costs }",
  "b-cost": "{ area: car, tab: Costs }",
  "c-cost": "{ area: car, tab: Costs }",
  "a-home": "{ area: car }",
  "b-home": "{ area: car, tab: Overview }",
  "c-home": "{ area: car }",
  "z-page": "page",
  "x-other": "{ area: home }",
};

const names = (tab: { views: readonly { name: string }[] } | undefined) => tab?.views.map((v) => v.name);
const orderIssues = (snapshot: ReturnType<typeof buildSnapshot>) =>
  snapshot.issues.filter((i) => i.code.startsWith("framework.view-order"));
const tabsOf = (extra: string, views: Record<string, string> = VIEWS) => {
  const snapshot = buildSnapshot(vault(views, extra));
  return { snapshot, tabs: areaTabs(snapshot, "car") };
};

describe("readViewOrder", () => {
  test("reads lists as written and ignores what is not a mapping of lists of names", () => {
    expect(readViewOrder({ view_order: { Costs: ["b", "a", "b"], Bad: "a", Num: [1, "", "c", null] } })).toEqual([
      { key: "Costs", slug: "costs", names: ["b", "a", "b"] },
      { key: "Num", slug: "num", names: ["c"] },
    ]);
    expect(readViewOrder({ view_order: ["a"] })).toEqual([]);
    expect(readViewOrder({ view_order: "a" })).toEqual([]);
    expect(readViewOrder({ view_order: null })).toEqual([]);
    expect(readViewOrder({})).toEqual([]);
    expect(readViewOrder(undefined)).toEqual([]);
  });
});

describe("view order in area tabs", () => {
  test("without view_order the views stay in file-name order and the tabs are unchanged", () => {
    const { tabs, snapshot } = tabsOf("");
    expect(tabs.map((t) => t.slug)).toEqual(["overview", "costs"]);
    expect(names(tabs[0])).toEqual(["a-home", "b-home", "c-home"]);
    expect(names(tabs[1])).toEqual(["a-cost", "b-cost", "c-cost"]);
    expect(orderIssues(snapshot)).toEqual([]);
    expect(areaViewOrder(snapshot, "car").size).toBe(0);
  });

  test("listed views come first in the listed order, the others follow in file-name order", () => {
    const { tabs, snapshot } = tabsOf("view_order:\n  Costs: [c-cost, a-cost]\n");
    expect(names(tabs[1])).toEqual(["c-cost", "a-cost", "b-cost"]);
    expect(names(tabs[0])).toEqual(["a-home", "b-home", "c-home"]);
    expect(orderIssues(snapshot)).toEqual([]);
    expect(snapshot.issues.filter((i) => i.severity === "error")).toEqual([]);
  });

  test("Overview is ordered by any letter case and holds the views without a tab", () => {
    const lower = tabsOf("view_order:\n  overview: [c-home, b-home]\n");
    expect(names(lower.tabs[0])).toEqual(["c-home", "b-home", "a-home"]);
    const upper = tabsOf("view_order:\n  OVERVIEW: [b-home]\n");
    expect(names(upper.tabs[0])).toEqual(["b-home", "a-home", "c-home"]);
    expect([...areaViewOrder(upper.snapshot, "car").keys()]).toEqual(["overview"]);
    expect(orderIssues(upper.snapshot)).toEqual([]);
  });

  test("tabs match by slug, case-insensitively, like placements do", () => {
    const { tabs } = tabsOf("view_order:\n  COSTS: [b-cost]\n");
    expect(names(tabs[1])).toEqual(["b-cost", "a-cost", "c-cost"]);
    expect(tabSlug("COSTS")).toBe("costs");
  });

  test("a moved Overview keeps its views ordered and the tab order is not touched", () => {
    const { tabs } = tabsOf("tabs: [Costs, Overview]\nview_order:\n  Overview: [c-home]\n");
    expect(tabs.map((t) => t.slug)).toEqual(["costs", "overview"]);
    expect(names(tabs[1])).toEqual(["c-home", "a-home", "b-home"]);
  });

  test("an unknown tab, an unknown view, a misplaced view and duplicates change nothing but warn", () => {
    const { tabs, snapshot } = tabsOf(
      [
        "view_order:",
        "  Costs: [a-cost, ghost, c-home, x-other, z-page, a-cost, c-cost]",
        "  Nowhere: [a-cost]",
        "  costs: [b-cost]",
        "",
      ].join("\n"),
    );
    expect(names(tabs[1])).toEqual(["a-cost", "c-cost", "b-cost"]);
    expect(names(tabs[0])).toEqual(["a-home", "b-home", "c-home"]);
    expect(orderIssues(snapshot).map((i) => [i.code, i.severity, i.field, i.path])).toEqual([
      ["framework.view-order-unknown-view", "warning", "view_order.Costs", "areas/car/status.md"],
      ["framework.view-order-misplaced-view", "warning", "view_order.Costs", "areas/car/status.md"],
      ["framework.view-order-misplaced-view", "warning", "view_order.Costs", "areas/car/status.md"],
      ["framework.view-order-misplaced-view", "warning", "view_order.Costs", "areas/car/status.md"],
      ["framework.view-order-duplicate", "warning", "view_order.Costs", "areas/car/status.md"],
      ["framework.view-order-unknown-tab", "warning", "view_order.Nowhere", "areas/car/status.md"],
      ["framework.view-order-duplicate", "warning", "view_order.costs", "areas/car/status.md"],
    ]);
    // The duplicate "costs" list is ignored: the first one (without b-cost first) is what applies.
    expect(snapshot.issues.filter((i) => i.severity === "error")).toEqual([]);
  });

  test("a view listed under two tabs is placed once, on its own tab", () => {
    const { tabs, snapshot } = tabsOf("view_order:\n  Overview: [a-cost, c-home]\n  Costs: [a-cost, b-cost]\n");
    expect(names(tabs[0])).toEqual(["c-home", "a-home", "b-home"]);
    expect(names(tabs[1])).toEqual(["a-cost", "b-cost", "c-cost"]);
    expect(orderIssues(snapshot).map((i) => i.code)).toEqual(["framework.view-order-misplaced-view"]);
    const all = tabs.flatMap((t) => names(t) ?? []);
    expect(new Set(all).size).toBe(all.length);
  });

  test("no view is lost or doubled on malformed input", () => {
    for (const extra of [
      "view_order: nope\n",
      "view_order: [a-cost]\n",
      "view_order:\n  Costs: nope\n  Overview: [1, [], { a: 1 }]\n",
      "view_order:\n  Costs: []\n  Overview:\n",
      "view_order:\n  '': [a-cost]\n  Costs: [views/a-cost, a-cost.view.yaml, A-COST, c-cost]\n",
    ]) {
      const { tabs, snapshot } = tabsOf(extra);
      const all = tabs.flatMap((t) => names(t) ?? []).sort();
      expect(all).toEqual(["a-cost", "a-home", "b-cost", "b-home", "c-cost", "c-home"]);
      expect(snapshot.views).toHaveLength(8);
    }
  });

  test("a malformed view_order is a schema error, never a crash", () => {
    const bad = buildSnapshot(vault(VIEWS, "view_order:\n  Costs: [views/a-cost]\n"));
    expect(bad.issues.some((i) => i.code === "note.schema-violation" && i.field === "view_order")).toBe(true);
    const notMap = buildSnapshot(vault(VIEWS, "view_order: [a-cost]\n"));
    expect(notMap.issues.some((i) => i.code === "note.schema-violation" && i.field === "view_order")).toBe(true);
    // Names that are not slugs are the schema's to report: no second warning for them.
    expect(orderIssues(bad)).toEqual([]);
  });

  test("a valid view_order passes the status schema, duplicates included", () => {
    const snapshot = buildSnapshot(vault(VIEWS, "view_order:\n  Costs: [a-cost, a-cost]\n  Overview: []\n"));
    expect(snapshot.issues.filter((i) => i.code === "note.schema-violation")).toEqual([]);
  });

  test("the Data tab is only a tab when the area has tables", () => {
    const { tabs, snapshot } = tabsOf("view_order:\n  Data: [a-cost]\n");
    expect(tabs.map((t) => t.slug)).toEqual(["overview", "costs"]);
    expect(orderIssues(snapshot).map((i) => i.code)).toEqual(["framework.view-order-unknown-tab"]);
  });

  test("an area without view_order is not checked and a status of another area is read on its own", () => {
    const files = vault(VIEWS, "view_order:\n  Costs: [b-cost]\n");
    files.set(
      "areas/home/status.md" as VaultPath,
      "---\ntype: status\narea: home\nupdated: 2026-11-20\nsummary: Test.\n---\n",
    );
    const snapshot = buildSnapshot(files);
    expect(names(areaTabs(snapshot, "car")[1])).toEqual(["b-cost", "a-cost", "c-cost"]);
    expect(names(areaTabs(snapshot, "home")[0])).toEqual(["x-other"]);
    expect(orderIssues(snapshot)).toEqual([]);
  });
});
