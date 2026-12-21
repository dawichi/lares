import { describe, expect, test } from "bun:test";
import { buildSnapshot, contextEntries, type VaultPath, vaultPath } from "@lares/core";
import {
  destinations,
  knowledgeEntries,
  knowledgeResults,
  matchDestinations,
  suggestedDestinations,
} from "../src/lib/dashboard-search.ts";
import { hitDescriber } from "../src/lib/knowledge-link.ts";
import {
  carryKnowledgeSearch,
  knowledgeSearch,
  onKnowledgeCarry,
  rememberKnowledgeSearch,
} from "../src/lib/knowledge-memory.ts";
import { findInText, foldText, matchSummary, stepIndex } from "../src/lib/page-find.ts";
import { href } from "../src/router.ts";

const schema = (name: string) => Bun.file(new URL(`../../../../schemas/${name}`, import.meta.url)).text();
const STATUS_SCHEMA = await schema("types/status.schema.json");
const VIEW_SCHEMA = await schema("framework/view.schema.json");
const MANIFEST_SCHEMA = await schema("framework/manifest.schema.json");

const view = (title: string, placement: string) =>
  `title: ${title}\nplacement: ${placement}\nsource:\n  notes: { type: status }\ntable:\n  columns: [{ field: title }]\n`;

function brain() {
  const files = new Map<VaultPath, string>([
    [".lares/schemas/types/status.schema.json" as VaultPath, STATUS_SCHEMA],
    [".lares/schemas/framework/view.schema.json" as VaultPath, VIEW_SCHEMA],
    [
      "areas/car/status.md" as VaultPath,
      "---\ntype: status\narea: car\nupdated: 2026-11-20\nsummary: Running costs.\n---\n\n# The car\n",
    ],
    [".lares/views/fuel.view.yaml" as VaultPath, view("Fuel by month", "{ area: car, tab: Costs }")],
    [".lares/views/loose.view.yaml" as VaultPath, view("Loose view", "page")],
    [vaultPath("knowledge/craft/paper.md"), "# Paper proofs\n\nCheck the muted green twice"],
    [vaultPath("knowledge/private/secret.md"), "# Secret\nmuted green"],
    [vaultPath("sources/_drop/raw.md"), "muted green"],
  ]);
  return { snapshot: buildSnapshot(files), files };
}

describe("find on this page: text", () => {
  test("case, accents and runs of white space do not matter, and offsets are the page's own", () => {
    expect(findInText("Café au lait, CAFE", "cafe")).toEqual([
      { start: 0, end: 4 },
      { start: 14, end: 18 },
    ]);
    expect(findInText("a \n  b", "a b")).toEqual([{ start: 0, end: 6 }]);
    expect(findInText("é x", "é")).toEqual([{ start: 0, end: 2 }]);
  });

  test("an empty query, no match and the limit", () => {
    expect(findInText("text", "   ")).toEqual([]);
    expect(findInText("text", "zzz")).toEqual([]);
    expect(findInText("aaaa", "a", 2)).toHaveLength(2);
    expect(findInText("aaaa", "aa")).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 4 },
    ]);
  });

  test("folding keeps a source offset for every folded character", () => {
    const { text, origin } = foldText("İx");
    expect(origin).toHaveLength(text.length + 1);
    expect(origin.at(-1)).toBe(2);
  });

  test("next and previous wrap around, and do nothing without matches", () => {
    expect(stepIndex(0, 3, 1)).toBe(1);
    expect(stepIndex(2, 3, 1)).toBe(0);
    expect(stepIndex(0, 3, -1)).toBe(2);
    expect(stepIndex(-1, 3, 1)).toBe(0);
    expect(stepIndex(-1, 3, -1)).toBe(2);
    expect(stepIndex(0, 0, 1)).toBe(-1);
  });

  test("the counter", () => {
    expect(matchSummary("", -1, 0, false)).toBe("");
    expect(matchSummary("zz", -1, 0, false)).toBe("No matches");
    expect(matchSummary("a", 2, 1200, true)).toBe("3 of 1,200+");
  });
});

describe("global search: destinations", () => {
  const { snapshot, files } = brain();
  const list = destinations(snapshot, files, [], false);
  const found = (query: string) => matchDestinations(list, query).map((d) => d.label);

  test("pages, an area, its other tabs and the views are all there; Budget needs finance-ledger", () => {
    const labels = list.map((d) => d.label);
    expect(labels).toContain("Knowledge");
    expect(labels).toContain("Agenda · Board");
    expect(labels).not.toContain("Budget");
    expect(destinations(snapshot, files, [], true).map((d) => d.label)).toContain("Budget");
    expect(labels).toContain("The car");
    expect(labels).toContain("The car · Costs");
    expect(labels).toContain("Fuel by month");
    expect(labels).toContain("Loose view");
    // The first tab is the area itself.
    expect(labels).not.toContain("The car · Overview");
  });

  test("a private summary never becomes a navigation keyword", () => {
    const { files } = brain();
    const path = vaultPath("areas/car/status.md");
    files.set(path, files.get(path)?.replace("summary:", "private: true\nsummary:") ?? "");
    const items = destinations(buildSnapshot(files), files, [], false);
    expect(matchDestinations(items, "running")).toEqual([]);
    expect(matchDestinations(items, "car").length).toBeGreaterThan(0);
  });

  test("routes open the page they name", () => {
    const hrefs = (query: string) => matchDestinations(list, query).map((d) => href(d.to));
    expect(hrefs("costs")).toContain("#/areas/car/costs");
    expect(hrefs("fuel")).toEqual(["#/views/fuel"]);
    expect(hrefs("issues")).toEqual(["#/issues"]);
  });

  test("pages come before areas, areas before views, and a name that starts with the query first", () => {
    const order = matchDestinations(list, "e").map((d) => d.kind);
    expect(order).toEqual([...order].sort((a, b) => rank(a) - rank(b)));
    expect(found("know")[0]).toBe("Knowledge");
    expect(found("history")).toEqual(["Changes"]);
  });

  test("accents and case do not matter, and every word must match", () => {
    expect(found("DAILY")).toEqual(["Daily"]);
    expect(found("fuel costs")).toEqual([]);
    expect(found("the car running")).toEqual(["The car"]);
    expect(found("   ")).toEqual([]);
  });

  test("each kind is capped, so a broad query stays short", () => {
    const capped = matchDestinations(list, "a", { page: 2, area: 1, view: 1 });
    expect(capped.filter((d) => d.kind === "page")).toHaveLength(2);
    expect(capped.filter((d) => d.kind === "view")).toHaveLength(1);
  });

  test("the brain's own names replace the standard ones, which still find them", () => {
    const named = destinations(snapshot, files, [{ label: "Today", to: { view: "daily" } }], false);
    expect(matchDestinations(named, "today")[0]?.label).toBe("Today");
    expect(matchDestinations(named, "daily")[0]?.label).toBe("Today");
    expect(named.some((d) => d.label === "Daily")).toBe(false);
  });

  test("before anything is typed: every page and area, not each tab and view", () => {
    const suggested = suggestedDestinations(list);
    expect(suggested.every((d) => d.kind === "page" || d.kind === "area")).toBe(true);
    expect(suggested.map((d) => d.label)).toContain("The car");
    expect(suggested.map((d) => d.label)).not.toContain("Fuel by month");
  });
});

/** A brain whose manifest sets `dashboard:` (the YAML under the key, indented by two spaces). */
function customized(dashboard: string, carStatus?: string) {
  const { files } = brain();
  files.set(".lares/schemas/framework/manifest.schema.json" as VaultPath, MANIFEST_SCHEMA);
  files.set(
    ".lares/manifest.yaml" as VaultPath,
    `lares: 0.5.0\nbun: 1.3.0\nvault:\n  name: Test\n  timezone: Europe/Madrid\nmodules: []\ndashboard:\n${dashboard}`,
  );
  if (carStatus !== undefined) files.set("areas/car/status.md" as VaultPath, carStatus);
  const snapshot = buildSnapshot(files);
  expect(snapshot.issues.filter((i) => i.code === "framework.manifest-invalid")).toEqual([]);
  return { snapshot, files };
}

const COSTS_FIRST =
  "---\ntype: status\narea: car\nupdated: 2026-11-20\nsummary: Running costs.\ntabs: [Costs, Overview]\n---\n\n# The car\n";

describe("global search: the sidebar's own names (v0.5.0)", () => {
  const sidebar = `  sidebar:
    workspace:
      - area: car
        label: Wheels
      - group: Money
        items:
          - route: views/fuel
            label: Fuel log
          - route: agenda/board
      - route: daily
        label: Today
`;
  const { snapshot, files } = customized(sidebar);
  const legacy = [{ label: "Stale name", to: { view: "knowledge" } as const }];
  const list = destinations(snapshot, files, legacy, false);
  const label = (to: string) => list.find((d) => d.key === to)?.label;

  test("pins and group items are named, and the standard names still find them", () => {
    expect(label("#/areas/car")).toBe("Wheels");
    expect(label("#/views/fuel")).toBe("Fuel log");
    expect(label("#/daily")).toBe("Today");
    const hrefs = (query: string) => matchDestinations(list, query).map((d) => href(d.to));
    expect(hrefs("wheels")[0]).toBe("#/areas/car");
    expect(hrefs("the car")).toContain("#/areas/car");
    expect(hrefs("fuel by month")).toEqual(["#/views/fuel"]);
    expect(hrefs("daily")[0]).toBe("#/daily");
  });

  test("a group's name finds the places inside it", () => {
    const hrefs = matchDestinations(list, "money").map((d) => href(d.to));
    expect(hrefs).toContain("#/views/fuel");
    expect(hrefs).toContain("#/agenda/board");
    expect(hrefs).not.toContain("#/daily");
  });

  test("a group is a destination of its own, found by its name ahead of the places inside it (v0.5.1)", () => {
    const money = list.find((d) => d.kind === "group");
    expect(money).toMatchObject({ key: "#/groups/money", label: "Money", detail: "Group", area: { icon: "folder" } });
    const hits = matchDestinations(list, "money");
    expect(href(hits[0]?.to ?? { view: "daily" })).toBe("#/groups/money");
    expect(hits.map((d) => d.kind)).toEqual(["group", "page", "view"]);
    expect(suggestedDestinations(list).map((d) => d.label)).toContain("Money");
  });

  test("a group with no page (an address an earlier group has, or no place that exists) is not offered", () => {
    const text = `  sidebar:
    workspace:
      - group: Garage
        items: [{ area: car }]
      - group: garage
        items: [{ route: views/fuel }]
      - group: Gone
        items: [{ area: ghost }]
`;
    const { snapshot, files } = customized(text);
    const groups = destinations(snapshot, files, [], false).filter((d) => d.kind === "group");
    expect(groups.map((d) => d.label)).toEqual(["Garage"]);
  });

  test("a tab takes the name its area has, and the original name finds it", () => {
    expect(label("#/areas/car/costs")).toBe("Wheels · Costs");
    expect(matchDestinations(list, "the car costs").map((d) => href(d.to))).toContain("#/areas/car/costs");
  });

  test("the legacy navigation names are stale once the sidebar sets Workspace or General", () => {
    expect(label("#/knowledge")).toBe("Knowledge");
    const general = customized("  sidebar:\n    general: [views, daily]\n");
    const only = destinations(general.snapshot, general.files, legacy, false);
    expect(only.find((d) => d.key === "#/knowledge")?.label).toBe("Knowledge");
    // Without either section, the legacy list still names pages.
    const plain = customized("  custom_icon: false\n");
    expect(destinations(plain.snapshot, plain.files, legacy, false).find((d) => d.key === "#/knowledge")?.label).toBe(
      "Stale name",
    );
  });

  test("a pin of a tab names that tab; a repeated pin keeps its first place; places that are gone are skipped", () => {
    const pinned = customized(`  sidebar:
    workspace:
      - route: areas/car/costs
        label: Car costs
      - route: areas/car/costs
        label: Never shown
      - area: gone
        label: Ghost
      - route: budget
        label: Money page
`);
    const named = destinations(pinned.snapshot, pinned.files, [], true);
    expect(named.find((d) => d.key === "#/areas/car/costs")?.label).toBe("Car costs");
    expect(named.filter((d) => d.label === "Never shown")).toEqual([]);
    expect(named.some((d) => d.label === "Ghost")).toBe(false);
    // Budget needs finance-ledger in the snapshot as well: without it the pin names nothing.
    expect(named.find((d) => d.key === "#/budget")?.label).toBe("Budget");
  });

  test("hidden pages stay searchable", () => {
    const hidden = customized("  sidebar:\n    hide: [changes, knowledge]\n    workspace: [{ area: car }]\n");
    const labels = destinations(hidden.snapshot, hidden.files, [], false).map((d) => d.label);
    expect(labels).toContain("Changes");
    expect(labels).toContain("Knowledge");
  });
});

describe("global search: reordered tabs", () => {
  test("a first tab that is not Overview is listed, and each address once", () => {
    const { snapshot, files } = customized("  custom_icon: false\n", COSTS_FIRST);
    const list = destinations(snapshot, files, [], false);
    const keys = list.map((d) => d.key);
    expect(new Set(keys).size).toBe(keys.length);
    // Costs is the area's landing tab, and Overview now has its own address.
    expect(keys).toContain("#/areas/car/costs");
    expect(keys).toContain("#/areas/car/overview");
    expect(list.find((d) => d.key === "#/areas/car/costs")?.label).toBe("The car · Costs");
    expect(matchDestinations(list, "overview").map((d) => href(d.to))).toContain("#/areas/car/overview");
  });

  test("Overview first is the area itself, never a second entry", () => {
    const { snapshot, files } = customized("  custom_icon: false\n");
    const keys = destinations(snapshot, files, [], false).map((d) => d.key);
    expect(keys).not.toContain("#/areas/car/overview");
    expect(keys).toContain("#/areas/car/costs");
    expect(new Set(keys).size).toBe(keys.length);
  });
});

const rank = (kind: string) => (kind === "group" ? 0 : kind === "page" ? 1 : kind === "view" ? 3 : 2);

describe("global search: notes and records", () => {
  const { snapshot, files } = brain();

  test("only what Knowledge shows: no private notes and no raw sources", () => {
    const { shown, total } = knowledgeResults(knowledgeEntries(snapshot, files), "muted green", 8);
    expect(total).toBe(1);
    expect(shown.map((h) => h.path)).toEqual(["knowledge/craft/paper.md"]);
    expect(knowledgeEntries(snapshot, files).map((e) => e.path)).toEqual(
      contextEntries(snapshot, files).map((e) => e.path),
    );
  });

  test("the index is built once for the same read of the brain", () => {
    expect(knowledgeEntries(snapshot, files)).toBe(knowledgeEntries(snapshot, files));
    expect(knowledgeEntries(snapshot, new Map(files))).not.toBe(knowledgeEntries(snapshot, files));
  });

  test("the count is the whole result, the list is the first few", () => {
    const { shown, total } = knowledgeResults(knowledgeEntries(snapshot, files), "paper", 1);
    expect(shown).toHaveLength(1);
    expect(total).toBeGreaterThanOrEqual(1);
  });

  test("a hit opens the same page as in Knowledge", () => {
    const [hit] = knowledgeResults(knowledgeEntries(snapshot, files), "paper", 1).shown;
    expect(hit).toBeDefined();
    expect(hitDescriber(snapshot)(hit as NonNullable<typeof hit>)).toEqual({
      to: "#/notes/knowledge/craft/paper.md",
      title: "Paper proofs",
      context: "knowledge / craft",
    });
  });
});

describe("global search: the query carried to Knowledge", () => {
  test("every kind and folder, in memory, and an open Knowledge page is told", () => {
    rememberKnowledgeSearch({ query: "old", kind: "notes", folder: "knowledge" });
    const seen: string[] = [];
    const stop = onKnowledgeCarry((next) => seen.push(`${next.query}|${next.kind}|${next.folder}`));
    carryKnowledgeSearch("muted green");
    expect(knowledgeSearch()).toEqual({ query: "muted green", kind: "all", folder: "" });
    expect(seen).toEqual(["muted green|all|"]);
    stop();
    carryKnowledgeSearch("again");
    expect(seen).toHaveLength(1);
    expect(knowledgeSearch().query).toBe("again");
    rememberKnowledgeSearch({ query: "", kind: "all", folder: "" });
  });
});
