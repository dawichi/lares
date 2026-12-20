import { describe, expect, test } from "bun:test";
import type { NoteRecord, VaultPath, VaultSnapshot, ViewRecord } from "@lares/core";
import { availablePages, startOptions, startRoute } from "../src/lib/start-route.ts";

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

const snapshot = {
  manifest: null,
  views: [view("net-worth", "page"), view("Odd Name", "page"), view("yield", { area: "orchard", tab: "Harvest" })],
  notes: [note("orchard", ["Overview", "Harvest"]), note("Odd Area"), note("apiary")],
  registries: [],
  datasets: new Map(),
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
