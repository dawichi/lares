import { describe, expect, test } from "bun:test";
import type { NoteRecord, VaultPath, VaultSnapshot, ViewRecord } from "@lares/core";
import { availablePages, homeRoute, startOptions, startRoute } from "../src/lib/start-route.ts";

function note(area: string, tabs?: string[]): NoteRecord {
  return {
    path: `areas/${area}/status.md` as VaultPath,
    frontmatter: { type: "status", area, ...(tabs !== undefined ? { tabs } : {}) },
    bodyStartLine: 1,
  } as unknown as NoteRecord;
}

function view(name: string, placement: ViewRecord["placement"]): ViewRecord {
  return { name, title: `Title ${name}`, placement, kind: "chart" } as unknown as ViewRecord;
}

const WORKSPACE = {
  dashboard: {
    sidebar: {
      workspace: [
        { group: "Orchard & Apiary", items: [{ area: "orchard" }, { area: "apiary" }] },
        { group: "Orchard Apiary", items: [{ route: "views/net-worth" }] },
        { group: "Empty", items: [{ area: "ghost" }] },
      ],
    },
  },
};

const snapshot = {
  manifest: WORKSPACE,
  views: [view("net-worth", "page"), view("Odd Name", "page"), view("yield", { area: "orchard", tab: "Harvest" })],
  notes: [note("orchard", ["Overview", "Harvest"]), note("Odd Area"), note("apiary")],
  registries: [],
  datasets: new Map(),
  modules: new Map(),
} as unknown as VaultSnapshot;
const files = new Map<VaultPath, string>([
  ["areas/orchard/status.md" as VaultPath, "# Orchard\n"],
  ["areas/Odd Area/status.md" as VaultPath, "# Odd\n"],
  ["areas/apiary/status.md" as VaultPath, "# Apiary\n"],
]);
const context = (ledger = false) => ({ snapshot, files, ledger });

describe("start page options", () => {
  test("pages, then every tab of every area, then views; Budget only with the ledger", () => {
    const values = (ledger: boolean) => startOptions(context(ledger)).map((o) => o.value);
    expect(values(false).filter((v) => !v.includes("/"))).toEqual([
      "daily",
      "agenda",
      "views",
      "areas",
      "knowledge",
      "data",
      "issues",
      "changes",
    ]);
    expect(values(true)).toContain("budget");
    expect(availablePages(false)).not.toContain("budget");
    expect(values(false)).toContain("areas/orchard");
    expect(values(false)).toContain("areas/orchard/harvest");
    expect(values(false)).toContain("areas/apiary");
    expect(values(false)).toContain("views/net-worth");
  });

  test("the area's first tab is the area's own address", () => {
    const values = startOptions(context()).map((o) => o.value);
    expect(values).not.toContain("areas/orchard/overview");
  });

  test("names the stored text can't hold are left out, not mangled", () => {
    const values = startOptions(context()).map((o) => o.value);
    expect(values.some((v) => v.includes("odd") || v.includes("Odd") || v.includes("%"))).toBe(false);
  });

  test("a workspace group's page is an option, after the areas and before the views (v0.5.1)", () => {
    const options = startOptions(context());
    const values = options.map((o) => o.value);
    expect(options.filter((o) => o.group === "Groups")).toEqual([
      { value: "groups/orchard-apiary", label: "Orchard & Apiary", group: "Groups" },
    ]);
    expect(values.indexOf("groups/orchard-apiary")).toBeGreaterThan(values.indexOf("areas/apiary"));
    expect(values.indexOf("groups/orchard-apiary")).toBeLessThan(values.indexOf("views/net-worth"));
  });

  test("labels name the area and tab the way the area page does", () => {
    const labels = Object.fromEntries(startOptions(context()).map((o) => [o.value, o.label]));
    expect(labels["areas/orchard/harvest"]).toBe("Orchard · Harvest");
    expect(labels["areas/apiary"]).toBe("Apiary");
    expect(labels["views/net-worth"]).toBe("Title net-worth");
  });
});

describe("the stored start page", () => {
  test("opens the page it names", () => {
    expect(startRoute("daily", context())).toEqual({ view: "daily" });
    expect(startRoute("areas/orchard/harvest", context())).toEqual({ view: "areas", area: "orchard", tab: "harvest" });
    expect(startRoute("areas/apiary", context())).toEqual({ view: "areas", area: "apiary" });
    expect(startRoute("views/net-worth", context())).toEqual({ view: "views", name: "net-worth" });
  });

  test("falls back (null) when the area, tab, view or module is gone, or the text is not a start page", () => {
    for (const gone of [
      "areas/missing",
      "areas/orchard/missing",
      "areas/orchard/overview",
      "views/missing",
      "budget",
      "settings",
      "notes/a.md",
      "areas/../x",
      "",
    ])
      expect(startRoute(gone, context())).toBeNull();
    expect(startRoute(undefined, context())).toBeNull();
    expect(startRoute("budget", context(true))).toEqual({ view: "budget" });
  });
});

describe("a group as a start page (v0.5.1)", () => {
  test("opens the group's page when the group has one", () => {
    expect(startRoute("groups/orchard-apiary", context())).toEqual({ view: "groups", slug: "orchard-apiary" });
  });

  test("falls back (null) when the group was renamed, emptied, removed or is not the owner of its address", () => {
    for (const gone of ["groups/orchard", "groups/empty", "groups/missing", "groups", "groups/a/b", "groups/Orchard"])
      expect(startRoute(gone, context())).toBeNull();
  });

  test("dashboard.home with a group page keeps it, and any other route as it is", () => {
    const group = { view: "groups", slug: "orchard-apiary" } as const;
    expect(homeRoute(group, context())).toEqual(group);
    expect(homeRoute({ view: "agenda" }, context())).toEqual({ view: "agenda" });
    expect(homeRoute({ view: "areas", area: "missing" }, context())).toEqual({ view: "areas", area: "missing" });
  });

  test("dashboard.home with a group that is gone falls back to Daily, never a missing page", () => {
    expect(homeRoute({ view: "groups", slug: "renamed" }, context())).toEqual({ view: "daily" });
    expect(homeRoute({ view: "groups", slug: "empty" }, context())).toEqual({ view: "daily" });
  });

  test("while the brain is still being read the home route is left as written", () => {
    const group = { view: "groups", slug: "orchard-apiary" } as const;
    expect(homeRoute(group, null)).toEqual(group);
  });
});
