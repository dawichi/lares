import { describe, expect, test } from "bun:test";
import type { VaultPath, VaultSnapshot } from "@lares/core";
import { type LabelContext, routeLabel } from "../src/lib/route-label.ts";

const files = new Map<VaultPath, string>([
  [
    "areas/car/status.md" as VaultPath,
    "---\ntype: area\narea: car\ntabs: [Overview, Costs]\n---\n# The car\n\nText.\n",
  ],
  ["areas/home/status.md" as VaultPath, "---\ntype: area\narea: home\n---\n# Home\n"],
  ["areas/car/trips.md" as VaultPath, "# Road trips\n\nBody.\n"],
]);

function note(path: string, frontmatter: Record<string, unknown>, bodyStartLine: number) {
  return { path: path as VaultPath, frontmatter, bodyStartLine };
}

const snapshot = {
  notes: [
    note("areas/car/status.md", { type: "area", area: "car", tabs: ["Overview", "Costs"] }, 6),
    note("areas/home/status.md", { type: "area", area: "home" }, 5),
  ],
  views: [
    { name: "car-costs", title: "Costs by month", placement: { area: "car", tab: "Costs" } },
    { name: "loose", title: "A loose view", placement: "views" },
  ],
  registries: [],
  datasets: new Map(),
} as unknown as VaultSnapshot;

const context: LabelContext = { snapshot, files, links: [] };

describe("the name Back shows for a group page (v0.5.1)", () => {
  const grouped = {
    ...snapshot,
    manifest: {
      dashboard: {
        sidebar: {
          workspace: [
            { group: "Money & Home", items: [{ area: "home" }] },
            { group: "Money Home", items: [{ area: "car" }] },
          ],
        },
      },
    },
    modules: new Map(),
  } as unknown as VaultSnapshot;
  const named: LabelContext = { snapshot: grouped, files, links: [] };

  test("a group is named as its sidebar item reads, and an address with no group by its words", () => {
    expect(routeLabel({ view: "groups", slug: "money-home" }, named)).toBe("Money & Home");
    expect(routeLabel({ view: "groups", slug: "gone-group" }, named)).toBe("Gone group");
    expect(routeLabel({ view: "groups", slug: "money-home" }, { ...named, snapshot: null })).toBe("Money home");
  });
});

describe("the name Back shows", () => {
  test("sections use their own names", () => {
    expect(routeLabel({ view: "daily" }, context)).toBe("Daily");
    expect(routeLabel({ view: "knowledge" }, context)).toBe("Knowledge");
    expect(routeLabel({ view: "issues" }, context)).toBe("Data issues");
    expect(routeLabel({ view: "settings" }, context)).toBe("Settings");
    expect(routeLabel({ view: "areas" }, context)).toBe("Areas");
    expect(routeLabel({ view: "views" }, context)).toBe("Views");
    expect(routeLabel({ view: "data" }, context)).toBe("Raw data");
    expect(routeLabel({ view: "changes" }, context)).toBe("Changes");
  });

  test("an area is its real title, with the tab it was on when it has tabs", () => {
    expect(routeLabel({ view: "areas", area: "car" }, context)).toBe("The car · Overview");
    expect(routeLabel({ view: "areas", area: "car", tab: "costs" }, context)).toBe("The car · Costs");
    expect(routeLabel({ view: "areas", area: "car", tab: "unknown" }, context)).toBe("The car · Overview");
    expect(routeLabel({ view: "areas", area: "home" }, context)).toBe("Home");
  });

  test("an area that isn't in the vault, or a vault not read yet, reads as a plain name", () => {
    expect(routeLabel({ view: "areas", area: "road-trips" }, context)).toBe("Road trips");
    expect(routeLabel({ view: "areas", area: "car" }, { ...context, snapshot: null })).toBe("Car");
  });

  test("a note is the title it shows; a view, its title; data, its table name", () => {
    expect(routeLabel({ view: "note", path: "areas/car/trips.md" }, context)).toBe("Road trips");
    expect(routeLabel({ view: "note", path: "areas/car/missing-page.md" }, context)).toBe("Missing page");
    expect(routeLabel({ view: "views", name: "car-costs" }, context)).toBe("Costs by month");
    expect(routeLabel({ view: "views", name: "gone" }, context)).toBe("gone");
    expect(routeLabel({ view: "data", kind: "dataset", name: "car.costs" }, context)).toBe("car.costs");
  });

  test("the agenda names its mode when the address does", () => {
    expect(routeLabel({ view: "agenda" }, context)).toBe("Agenda");
    expect(routeLabel({ view: "agenda", mode: "board" }, context)).toBe("Agenda · Board");
  });

  test("the vault's own navigation names win", () => {
    const named: LabelContext = { ...context, links: [{ label: "My life", to: { view: "areas" } }] };
    expect(routeLabel({ view: "areas" }, named)).toBe("My life");
    expect(routeLabel({ view: "areas", area: "car" }, named)).toBe("The car · Overview");
  });

  test("long names are shortened on one line", () => {
    const long = "word ".repeat(40);
    const label = routeLabel(
      { view: "views", name: "x" },
      { ...context, snapshot: { ...snapshot, views: [{ name: "x", title: long }] } as VaultSnapshot },
    );
    expect(label.length).toBeLessThanOrEqual(60);
    expect(label.endsWith("…")).toBe(true);
    expect(label).not.toContain("\n");
  });
});

describe("sidebar names (v0.5.0)", () => {
  const manifest = (dashboard: unknown) => ({ dashboard });
  const withSidebar = (sidebar: unknown): LabelContext => ({
    ...context,
    snapshot: { ...snapshot, manifest: manifest({ sidebar }), modules: new Map() } as unknown as VaultSnapshot,
    links: [{ label: "Stale", to: { view: "areas", area: "home" } }],
  });

  test("pins and group items name their place, and the legacy navigation names are stale", () => {
    const named = withSidebar({
      workspace: [
        { area: "car", label: "Wheels" },
        { group: "Money", items: [{ route: "views/car-costs", label: "Fuel log" }, { route: "agenda/board" }] },
      ],
    });
    expect(routeLabel({ view: "areas", area: "car" }, named)).toBe("Wheels");
    expect(routeLabel({ view: "areas", area: "car", tab: "overview" }, named)).toBe("Wheels");
    expect(routeLabel({ view: "views", name: "car-costs" }, named)).toBe("Fuel log");
    expect(routeLabel({ view: "agenda", mode: "board" }, named)).toBe("Agenda · Board");
    // The legacy list is replaced as soon as Workspace is set.
    expect(routeLabel({ view: "areas", area: "home" }, named)).toBe("Home");
  });

  test("the first pin of a place decides, and a general-only section also drops the legacy names", () => {
    const repeated = withSidebar({
      workspace: [{ route: "areas/car/costs" }, { route: "areas/car/costs", label: "Never shown" }],
    });
    expect(routeLabel({ view: "areas", area: "car", tab: "costs" }, repeated)).toBe("The car · Costs");
    expect(routeLabel({ view: "areas", area: "home" }, withSidebar({ general: ["views"] }))).toBe("Home");
    // Without either section the legacy names still apply.
    expect(routeLabel({ view: "areas", area: "home" }, withSidebar({ hide: ["changes"] }))).toBe("Stale");
  });
});

test("a note whose frontmatter can't be read is named by its file, never by its heading (fail closed)", () => {
  const hidden = new Map(files);
  hidden.set("areas/car/diary.md" as VaultPath, "--- \nprivate: true\n---\n# Robin's diary\n");
  hidden.set("areas/car/alias.md" as VaultPath, "---\ntags: *important*\n---\n# Secret plans\n");
  const label = (path: string) => routeLabel({ view: "note", path }, { ...context, files: hidden });
  expect(label("areas/car/diary.md")).toBe("Diary");
  expect(label("areas/car/alias.md")).toBe("Alias");
});
