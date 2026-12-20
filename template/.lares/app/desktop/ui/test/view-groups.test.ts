import { describe, expect, test } from "bun:test";
import { areaTabs, type NoteRecord, type VaultPath, type VaultSnapshot, type ViewRecord } from "@lares/core";
import type { Area } from "../src/lib/vault-model.ts";
import {
  createGroupMemory,
  filterGroups,
  filterKey,
  groupStartsOpen,
  groupViews,
  isFiltering,
  NO_FILTER,
  viewHome,
} from "../src/lib/view-groups.ts";

function view(name: string, placement: ViewRecord["placement"]): ViewRecord {
  return { name, title: `Title ${name}`, placement, kind: "chart" } as unknown as ViewRecord;
}

function note(area: string, tabs?: string[], viewOrder?: Record<string, unknown>): NoteRecord {
  return {
    path: `areas/${area}/status.md` as VaultPath,
    frontmatter: {
      type: "area",
      area,
      ...(tabs !== undefined ? { tabs } : {}),
      ...(viewOrder !== undefined ? { view_order: viewOrder } : {}),
    },
    bodyStartLine: 1,
  } as unknown as NoteRecord;
}

function area(name: string, title: string, tabs?: string[]): Area {
  return { name, title, note: note(name, tabs), views: [] };
}

function snapshotOf(views: ViewRecord[], notes: NoteRecord[], datasetPaths: string[] = []): VaultSnapshot {
  return {
    views,
    notes,
    registries: [],
    datasets: new Map(datasetPaths.map((path) => [path, { name: path, path }])),
  } as unknown as VaultSnapshot;
}

const orchard = area("orchard", "Orchard", ["Harvest", "Overview", "Costs"]);
const apiary = area("apiary", "Apiary");
const empty = area("workshop", "Workshop");

const views = [
  view("a-solo", "page"),
  view("z-solo", "page"),
  view("apiary-hives", { area: "apiary" }),
  view("orchard-costs", { area: "orchard", tab: "Costs" }),
  view("orchard-yield", { area: "orchard", tab: "Harvest" }),
  view("orchard-map", { area: "orchard" }),
  view("orchard-zeta", { area: "orchard", tab: "overview" }),
  view("ghost-chart", { area: "ghost-area", tab: "Trends" }),
];
const snapshot = snapshotOf(views, [
  note("orchard", ["Harvest", "Overview", "Costs"]),
  note("apiary"),
  note("workshop"),
]);

const names = (group: { views: readonly { view: ViewRecord }[] }) => group.views.map((e) => e.view.name);

describe("the Views page groups", () => {
  test("own-page views come first, then areas in the order given, not alphabetically by title", () => {
    const groups = groupViews(snapshot, [orchard, apiary, empty]);
    expect(groups.map((g) => g.key)).toEqual(["page", "area:orchard", "area:apiary", "missing:ghost-area"]);
    expect(groupViews(snapshot, [apiary, orchard]).map((g) => g.key)).toEqual([
      "page",
      "area:apiary",
      "area:orchard",
      "missing:ghost-area",
    ]);
  });

  test("the own-page group keeps the snapshot order and has no tab or area", () => {
    const [own] = groupViews(snapshot, [orchard]);
    expect(own?.kind).toBe("own-page");
    expect(own?.area).toBeUndefined();
    expect(names(own ?? { views: [] })).toEqual(["a-solo", "z-solo"]);
    expect(own?.views.every((e) => e.tab === undefined && e.route === undefined)).toBe(true);
  });

  test("an area lists its views in its tab order, files by name inside a tab", () => {
    const group = groupViews(snapshot, [orchard]).find((g) => g.key === "area:orchard");
    // Declared order: Harvest, Overview, Costs. Overview holds the untabbed view and the "overview" one.
    expect(names(group ?? { views: [] })).toEqual(["orchard-yield", "orchard-map", "orchard-zeta", "orchard-costs"]);
    expect(group?.views.map((e) => e.tab?.label)).toEqual(["Harvest", "Overview", "Overview", "Costs"]);
    expect(group?.title).toBe("Orchard");
    expect(group?.area).toBe("orchard");
    expect(group?.showTabs).toBe(true);
  });

  test("with the default order, Overview comes first whatever its views are named", () => {
    const s = snapshotOf(
      [view("b", { area: "apiary", tab: "Honey" }), view("a", { area: "apiary" })],
      [note("apiary")],
    );
    const group = groupViews(s, [apiary])[0];
    expect(names(group ?? { views: [] })).toEqual(["a", "b"]);
    expect(group?.views.map((e) => e.tab?.slug)).toEqual(["overview", "honey"]);
    expect(group?.views[0]?.route).toEqual({ view: "areas", area: "apiary" });
  });

  test("each view links to the tab that shows it", () => {
    const group = groupViews(snapshot, [orchard]).find((g) => g.key === "area:orchard");
    expect(group?.views.map((e) => e.route)).toEqual([
      { view: "areas", area: "orchard", tab: "harvest" },
      { view: "areas", area: "orchard", tab: "overview" },
      { view: "areas", area: "orchard", tab: "overview" },
      { view: "areas", area: "orchard", tab: "costs" },
    ]);
  });

  test("an area whose views sit only on Overview shows no tab labels", () => {
    const group = groupViews(snapshot, [apiary]).find((g) => g.key === "area:apiary");
    expect(names(group ?? { views: [] })).toEqual(["apiary-hives"]);
    expect(group?.showTabs).toBe(false);
  });

  test("areas without views and a vault without own-page views produce no group", () => {
    const groups = groupViews(snapshot, [empty, orchard]);
    expect(groups.some((g) => g.key === "area:workshop")).toBe(false);
    const none = groupViews(snapshotOf([view("only", { area: "apiary" })], [note("apiary")]), [apiary]);
    expect(none.map((g) => g.key)).toEqual(["area:apiary"]);
    expect(groupViews(snapshotOf([], []), [apiary])).toEqual([]);
  });

  test("a view on an area the vault doesn't have is kept, without a link", () => {
    const ghost = groupViews(snapshot, [orchard, apiary]).find((g) => g.key === "missing:ghost-area");
    expect(ghost?.kind).toBe("missing-area");
    expect(ghost?.title).toBe("Ghost area");
    expect(ghost?.area).toBeUndefined();
    expect(ghost?.views[0]?.route).toBeUndefined();
    expect(ghost?.views[0]?.tab?.label).toBe("Trends");
  });

  test("views on the reserved Data tab are listed, linked to the area only", () => {
    const withTables = snapshotOf(
      [view("rows-chart", { area: "apiary", tab: "Data" }), view("plain", { area: "apiary" })],
      [note("apiary")],
      ["areas/apiary/hives.csv"],
    );
    const withoutTables = snapshotOf(
      [view("rows-chart", { area: "apiary", tab: "Data" }), view("plain", { area: "apiary" })],
      [note("apiary")],
    );
    for (const s of [withTables, withoutTables]) {
      const group = groupViews(s, [apiary])[0];
      expect(names(group ?? { views: [] }).sort()).toEqual(["plain", "rows-chart"]);
      const data = group?.views.find((e) => e.view.name === "rows-chart");
      expect(data?.tab?.label).toBe("Data");
      expect(data?.route).toEqual({ view: "areas", area: "apiary" });
    }
  });

  test("no view is lost or doubled", () => {
    const list = [
      ...views,
      view("dup-tab", { area: "orchard", tab: "Overview" }),
      view("data-tab", { area: "orchard", tab: "Data" }),
      view("elsewhere", { area: "nowhere", tab: "X" }),
    ];
    const s = snapshotOf(list, [note("orchard", ["Harvest", "Overview", "Costs"]), note("apiary")]);
    const seen = groupViews(s, [orchard, apiary, empty]).flatMap((g) => g.views.map((e) => e.view.name));
    expect([...seen].sort()).toEqual(list.map((v) => v.name).sort());
    expect(new Set(seen).size).toBe(list.length);
  });

  test("an area given twice is grouped once", () => {
    const groups = groupViews(snapshot, [apiary, apiary]);
    expect(groups.filter((g) => g.key === "area:apiary")).toHaveLength(1);
  });
});

describe("view_order puts a tab's views in the owner's order", () => {
  const costs = (name: string) => view(name, { area: "orchard", tab: "Costs" });
  const pantry = area("pantry", "Pantry");
  const bare = [costs("a"), costs("b"), costs("c")];

  test("listed views come first in the listed order, the rest by file name", () => {
    const s = snapshotOf(bare, [note("orchard", undefined, { Costs: ["c", "a"] })]);
    const group = groupViews(s, [orchard])[0];
    expect(names(group ?? { views: [] })).toEqual(["c", "a", "b"]);
    expect(groupViews(s, [orchard])[0]?.views.map((e) => e.route)).toEqual(
      [1, 2, 3].map(() => ({ view: "areas", area: "orchard", tab: "costs" })),
    );
  });

  test("the tab's own page and the Views page agree", () => {
    const s = snapshotOf(bare, [note("orchard", undefined, { Costs: ["c", "a"] })]);
    const tab = areaTabs(s, "orchard").find((t) => t.slug === "costs");
    expect(tab?.views.map((v) => v.name)).toEqual(["c", "a", "b"]);
    expect(names(groupViews(s, [orchard])[0] ?? { views: [] })).toEqual(tab?.views.map((v) => v.name));
  });

  test("the key is a tab label: its case and spelling follow the tab's slug", () => {
    const s = snapshotOf(bare, [note("orchard", undefined, { costs: ["b"] })]);
    expect(names(groupViews(s, [orchard])[0] ?? { views: [] })).toEqual(["b", "a", "c"]);
  });

  test("names on another tab, unknown names and repeats don't move anything", () => {
    const list = [...bare, view("elsewhere", { area: "orchard", tab: "Harvest" })];
    const s = snapshotOf(list, [note("orchard", undefined, { Costs: ["elsewhere", "ghost", "b", "b"] })]);
    const group = groupViews(s, [orchard])[0];
    const costsOnly = group?.views.filter((e) => e.tab?.slug === "costs").map((e) => e.view.name);
    expect(costsOnly).toEqual(["b", "a", "c"]);
    expect(names(group ?? { views: [] })).toHaveLength(4);
  });

  test("a list on an unknown tab, or one that is not a list, is ignored", () => {
    const s = snapshotOf(bare, [note("orchard", undefined, { Elsewhere: ["c"], Costs: "c" })]);
    expect(names(groupViews(s, [orchard])[0] ?? { views: [] })).toEqual(["a", "b", "c"]);
  });

  test("Overview can be ordered, mixing kinds, without changing the tab order", () => {
    const stat = { ...view("s", { area: "pantry" }), kind: "stat" } as ViewRecord;
    const s = snapshotOf(
      [view("a", { area: "pantry" }), stat, view("m", { area: "pantry", tab: "More" })],
      [note("pantry", undefined, { Overview: ["s", "a"] })],
    );
    const group = groupViews(s, [pantry])[0];
    expect(names(group ?? { views: [] })).toEqual(["s", "a", "m"]);
    expect(group?.views.map((e) => e.tab?.slug)).toEqual(["overview", "overview", "more"]);
  });
});

describe("where one view appears", () => {
  test("a view on a shown tab links to that tab", () => {
    const found = views.find((v) => v.name === "orchard-costs");
    expect(found && viewHome(snapshot, [orchard, apiary], found)).toEqual({
      title: "Orchard",
      route: { view: "areas", area: "orchard", tab: "costs" },
    });
  });

  test("an own-page view, or a view on a missing area, has no area page to link to", () => {
    const solo = views.find((v) => v.name === "a-solo");
    const ghost = views.find((v) => v.name === "ghost-chart");
    expect(solo && viewHome(snapshot, [orchard], solo)).toBeUndefined();
    expect(ghost && viewHome(snapshot, [orchard], ghost)).toBeUndefined();
  });
});

describe("the Views page search and type filter", () => {
  const source = { dataset: "ledger" };
  const kinds = [
    { ...view("a-solo", "page"), kind: "table", source, description: "Every receipt" },
    { ...view("z-solo", "page"), kind: "chart", source },
    { ...view("apiary-hives", { area: "apiary" }), kind: "stat", source: { dataset: "hive-checks" } },
    { ...view("orchard-costs", { area: "orchard", tab: "Costs" }), kind: "chart", source },
    { ...view("orchard-yield", { area: "orchard", tab: "Harvest" }), kind: "board", source },
  ] as unknown as ViewRecord[];
  const s = snapshotOf(kinds, [note("orchard", ["Harvest", "Overview", "Costs"]), note("apiary")]);
  const groups = groupViews(s, [orchard, apiary]);
  const keysOf = (filter: { query: string; kind: "all" | ViewRecord["kind"] }) =>
    filterGroups(groups, filter).map((g) => `${g.key}:${names(g).join(",")}`);

  test("no search and every type keeps everything, untouched", () => {
    expect(isFiltering(NO_FILTER)).toBe(false);
    expect(isFiltering({ query: "   ", kind: "all" })).toBe(false);
    expect(filterGroups(groups, NO_FILTER)).toEqual(groups);
  });

  test("the type narrows every group and drops the ones left empty", () => {
    expect(keysOf({ query: "", kind: "chart" })).toEqual(["page:z-solo", "area:orchard:orchard-costs"]);
    expect(keysOf({ query: "", kind: "board" })).toEqual(["area:orchard:orchard-yield"]);
    expect(keysOf({ query: "", kind: "stat" })).toEqual(["area:apiary:apiary-hives"]);
  });

  test("a search matches the title, name, description, kind, tab and area, every word, any case", () => {
    expect(keysOf({ query: "RECEIPT", kind: "all" })).toEqual(["page:a-solo"]);
    expect(keysOf({ query: "hives", kind: "all" })).toEqual(["area:apiary:apiary-hives"]);
    expect(keysOf({ query: "harvest", kind: "all" })).toEqual(["area:orchard:orchard-yield"]);
    expect(keysOf({ query: "orchard costs", kind: "all" })).toEqual(["area:orchard:orchard-costs"]);
    expect(keysOf({ query: "board", kind: "all" })).toEqual(["area:orchard:orchard-yield"]);
    expect(keysOf({ query: "numbers", kind: "all" })).toEqual(["area:apiary:apiary-hives"]);
    expect(keysOf({ query: "standalone", kind: "all" })).toEqual(["page:a-solo,z-solo"]);
    expect(keysOf({ query: "hive-checks", kind: "all" })).toEqual(["area:apiary:apiary-hives"]);
  });

  test("search and type combine, and nothing matching leaves no group", () => {
    expect(keysOf({ query: "orchard", kind: "chart" })).toEqual(["area:orchard:orchard-costs"]);
    expect(keysOf({ query: "orchard", kind: "stat" })).toEqual([]);
    expect(keysOf({ query: "zzzz", kind: "all" })).toEqual([]);
  });

  test("the filtered groups keep their order, tab labels and links", () => {
    const [group] = filterGroups(groups, { query: "costs", kind: "all" });
    expect(group?.showTabs).toBe(groups.find((g) => g.key === "area:orchard")?.showTabs);
    expect(group?.views[0]?.route).toEqual({ view: "areas", area: "orchard", tab: "costs" });
    expect(filterKey({ query: " Costs ", kind: "all" })).toBe(filterKey({ query: "costs", kind: "all" }));
    expect(filterKey({ query: "costs", kind: "chart" })).not.toBe(filterKey({ query: "costs", kind: "all" }));
  });
});

describe("which area groups are open", () => {
  test("open without standalone views, closed with them, until the owner chooses", () => {
    expect(groupStartsOpen({ filtering: false, remembered: undefined, hasStandalone: false })).toBe(true);
    expect(groupStartsOpen({ filtering: false, remembered: undefined, hasStandalone: true })).toBe(false);
    expect(groupStartsOpen({ filtering: false, remembered: true, hasStandalone: true })).toBe(true);
    expect(groupStartsOpen({ filtering: false, remembered: false, hasStandalone: false })).toBe(false);
  });

  test("a search or type filter opens every group that has matches, whatever was chosen", () => {
    expect(groupStartsOpen({ filtering: true, remembered: false, hasStandalone: true })).toBe(true);
  });

  test("the session remembers each group per Brain", () => {
    const memory = createGroupMemory();
    expect(memory.read("one", "area:car")).toBeUndefined();
    memory.write("one", "area:car", true);
    memory.write("two", "area:car", false);
    expect(memory.read("one", "area:car")).toBe(true);
    expect(memory.read("two", "area:car")).toBe(false);
    expect(memory.read("one", "area:career")).toBeUndefined();
    memory.write("one", "area:car", false);
    expect(memory.read("one", "area:car")).toBe(false);
    expect(createGroupMemory().read("one", "area:car")).toBeUndefined();
  });
});
