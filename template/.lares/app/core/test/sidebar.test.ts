import { describe, expect, test } from "bun:test";
import {
  AREA_ICONS,
  buildSnapshot,
  readSidebar,
  SIDEBAR_BRAIN,
  SIDEBAR_GENERAL,
  SIDEBAR_PAGES,
  sidebarIssues,
  sidebarPlace,
  sidebarRouteStatus,
  type VaultPath,
} from "../src/index.ts";

const schema = (name: string) => new URL(`../../../schemas/${name}`, import.meta.url);
const MANIFEST_SCHEMA = await Bun.file(schema("framework/manifest.schema.json")).text();
const STATUS_SCHEMA = await Bun.file(schema("types/status.schema.json")).text();
const VIEW_SCHEMA = await Bun.file(schema("framework/view.schema.json")).text();

const status = (area: string, extra = "") =>
  `---\ntype: status\narea: ${area}\nupdated: 2026-11-20\nsummary: Test.\n${extra}---\n\n# ${area}\n`;
const view = (placement: string) =>
  `title: A view\nplacement: ${placement}\nsource:\n  notes: { type: status }\ntable:\n  columns: [{ field: title }]\n`;

/** A brain with areas `career` and `car` (a `Costs` tab), a standalone view `overview-all`, and the given sidebar. */
function vault(sidebar: string) {
  const files = new Map<VaultPath, string>([
    [".lares/schemas/framework/manifest.schema.json" as VaultPath, MANIFEST_SCHEMA],
    [".lares/schemas/types/status.schema.json" as VaultPath, STATUS_SCHEMA],
    [".lares/schemas/framework/view.schema.json" as VaultPath, VIEW_SCHEMA],
    [
      ".lares/manifest.yaml" as VaultPath,
      `lares: 0.5.0\nbun: 1.3.0\nvault:\n  name: Test\n  timezone: Europe/Madrid\nmodules: []\ndashboard:\n  sidebar:\n${sidebar
        .split("\n")
        .map((l) => `    ${l}`)
        .join("\n")}\n`,
    ],
    ["areas/career/status.md" as VaultPath, status("career")],
    ["areas/car/status.md" as VaultPath, status("car")],
    [".lares/views/cost-by-month.view.yaml" as VaultPath, view("{ area: car, tab: Costs }")],
    [".lares/views/overview-all.view.yaml" as VaultPath, view("page")],
  ]);
  return files;
}

const sidebarOf = (text: string) => buildSnapshot(vault(text));
const codes = (snapshot: ReturnType<typeof buildSnapshot>) =>
  snapshot.issues.filter((i) => i.code.startsWith("framework.sidebar")).map((i) => `${i.code}:${i.field}`);

describe("constants", () => {
  test("the page keys are the General, Workspace and Brain pages", () => {
    expect([...SIDEBAR_PAGES]).toEqual([
      "daily",
      "agenda",
      "views",
      "areas",
      "budget",
      "knowledge",
      "data",
      "issues",
      "changes",
    ]);
    expect([...SIDEBAR_GENERAL]).toEqual(["daily", "agenda", "views"]);
    expect([...SIDEBAR_BRAIN]).toEqual(["knowledge", "data", "issues", "changes"]);
  });

  test("the manifest schema allows exactly the area icons and the page keys", () => {
    const sidebar = JSON.parse(MANIFEST_SCHEMA).properties.dashboard.properties.sidebar;
    expect(sidebar.$defs.icon.enum).toEqual([...AREA_ICONS]);
    expect(sidebar.properties.hide.items.enum).toEqual([...SIDEBAR_PAGES]);
    expect(sidebar.properties.general.items.enum).toEqual([...SIDEBAR_GENERAL]);
  });
});

describe("readSidebar", () => {
  test("no section means the default sidebar", () => {
    for (const manifest of [
      null,
      {},
      { dashboard: {} },
      { dashboard: { sidebar: null } },
      { dashboard: { sidebar: [] } },
    ]) {
      expect(readSidebar(manifest)).toMatchObject({ hide: [], general: [], workspace: null, custom: false });
    }
  });

  test("reads hide and general in order and ignores unknown pages", () => {
    const config = readSidebar({
      dashboard: { sidebar: { hide: ["knowledge", "ghost", 3, "data"], general: ["views", "settings", "daily"] } },
    });
    expect(config.hide).toEqual(["knowledge", "data"]);
    expect(config.general).toEqual(["views", "daily"]);
    expect(config.workspace).toBeNull();
    expect(config.custom).toBe(true);
  });

  test("a hide-only section keeps the legacy navigation in force", () => {
    expect(readSidebar({ dashboard: { sidebar: { hide: ["knowledge"] } } }).custom).toBe(false);
  });

  test("repeats are kept for doctor with their place", () => {
    const config = readSidebar({ dashboard: { sidebar: { hide: ["data", "data"], general: ["daily", "daily"] } } });
    expect(config.hide).toEqual(["data"]);
    expect(config.repeated).toEqual(["dashboard.sidebar.hide[1]", "dashboard.sidebar.general[1]"]);
  });

  test("reads pins, groups and the remaining areas", () => {
    const config = readSidebar({
      dashboard: {
        sidebar: {
          workspace: [
            { area: "career", expand: true },
            {
              group: "Household",
              icon: "house",
              items: [{ area: "home", expand: true }, { label: "Costs", route: "areas/car/costs" }, { bad: 1 }],
            },
            { areas: "remaining" },
            { route: "budget", icon: "wallet", label: "  Money  " },
            { route: "https://example.invalid" },
            { area: "a/b" },
            "x",
          ],
        },
      },
    });
    expect(config.workspace).toEqual([
      { kind: "area", at: "workspace[0]", area: "career", expand: true },
      {
        kind: "group",
        at: "workspace[1]",
        label: "Household",
        icon: "house",
        expand: false,
        items: [
          { kind: "area", at: "workspace[1].items[0]", area: "home", expand: false },
          { kind: "route", at: "workspace[1].items[1]", route: "areas/car/costs", label: "Costs" },
        ],
      },
      { kind: "remaining", at: "workspace[2]" },
      { kind: "route", at: "workspace[3]", route: "budget", icon: "wallet", label: "Money" },
    ]);
  });

  test("an unknown icon is dropped and the pin stays", () => {
    const config = readSidebar({ dashboard: { sidebar: { workspace: [{ route: "views", icon: "nope" }] } } });
    expect(config.workspace).toEqual([{ kind: "route", at: "workspace[0]", route: "views" }]);
  });

  test("an area pin and its route are the same place", () => {
    const [pin, route] =
      readSidebar({
        dashboard: { sidebar: { workspace: [{ area: "car" }, { route: "areas/car" }] } },
      }).workspace ?? [];
    expect(pin && route && "route" in route ? [sidebarPlace(pin as never), sidebarPlace(route)] : []).toEqual([
      "areas/car",
      "areas/car",
    ]);
  });
});

describe("sidebarRouteStatus", () => {
  const snapshot = sidebarOf("hide: []");

  test("pages always exist; areas, tabs and views must", () => {
    expect(sidebarRouteStatus(snapshot, "daily")).toBe("ok");
    expect(sidebarRouteStatus(snapshot, "agenda/calendar")).toBe("ok");
    expect(sidebarRouteStatus(snapshot, "areas")).toBe("ok");
    expect(sidebarRouteStatus(snapshot, "areas/car")).toBe("ok");
    expect(sidebarRouteStatus(snapshot, "areas/car/costs")).toBe("ok");
    expect(sidebarRouteStatus(snapshot, "areas/car/overview")).toBe("ok");
    expect(sidebarRouteStatus(snapshot, "areas/ghost")).toBe("unknown-area");
    expect(sidebarRouteStatus(snapshot, "areas/car/nope")).toBe("unknown-tab");
    expect(sidebarRouteStatus(snapshot, "views/cost-by-month")).toBe("ok");
    expect(sidebarRouteStatus(snapshot, "views/ghost")).toBe("unknown-view");
    expect(sidebarRouteStatus(snapshot, "https://example.invalid")).toBe("invalid");
    expect(sidebarRouteStatus(snapshot, "areas/a/b/c")).toBe("invalid");
  });

  test("Budget needs finance-ledger", () => {
    expect(sidebarRouteStatus(snapshot, "budget")).toBe("not-installed");
    const installed = { ...snapshot, modules: new Map([["finance-ledger", {}]]) } as unknown as typeof snapshot;
    expect(sidebarRouteStatus(installed, "budget")).toBe("ok");
  });
});

describe("sidebar in the snapshot", () => {
  const WORKSPACE = `workspace:
  - { area: career, expand: true }
  - group: Household
    icon: house
    items:
      - { area: car }
      - { label: Costs, route: areas/car/costs }
  - { areas: remaining }`;

  test("a valid section raises nothing and keeps the manifest", () => {
    const snapshot = sidebarOf(`hide: [knowledge]\ngeneral: [views, daily]\n${WORKSPACE}`);
    expect(snapshot.manifest).not.toBeNull();
    expect(codes(snapshot)).toEqual([]);
    expect(snapshot.issues.filter((i) => i.code === "framework.manifest-invalid")).toEqual([]);
    expect(sidebarIssues(snapshot)).toEqual([]);
  });

  test("routes that do not exist are warnings that name the field", () => {
    const snapshot = sidebarOf(`workspace:
  - { area: ghost }
  - { route: areas/car/nope }
  - { route: views/ghost }
  - { route: budget }
  - { area: career }`);
    expect(snapshot.manifest).not.toBeNull();
    expect(codes(snapshot)).toEqual([
      "framework.sidebar-unknown-route:dashboard.sidebar.workspace[0]",
      "framework.sidebar-unknown-route:dashboard.sidebar.workspace[1]",
      "framework.sidebar-unknown-route:dashboard.sidebar.workspace[2]",
      "framework.sidebar-unknown-route:dashboard.sidebar.workspace[3]",
    ]);
    expect(
      snapshot.issues.filter((i) => i.code.startsWith("framework.sidebar")).every((i) => i.severity === "warning"),
    ).toBe(true);
    expect(
      snapshot.issues
        .filter((i) => i.code.startsWith("framework.sidebar"))
        .every((i) => i.path === ".lares/manifest.yaml"),
    ).toBe(true);
  });

  test("a place listed twice, in a group too, keeps its first place", () => {
    const snapshot = sidebarOf(`hide: [data, data]
workspace:
  - { area: car }
  - group: More
    items:
      - { route: areas/car }
      - { route: areas/career }
  - { areas: remaining }
  - { areas: remaining }`);
    expect(codes(snapshot)).toEqual([
      "framework.sidebar-duplicate:dashboard.sidebar.hide[1]",
      "framework.sidebar-duplicate:dashboard.sidebar.workspace[1].items[0]",
      "framework.sidebar-duplicate:dashboard.sidebar.workspace[3]",
    ]);
  });

  test("a malformed section is a manifest error, not a crash", () => {
    for (const text of [
      "hide: [ghost]",
      "general: [areas]",
      "workspace: [{ area: car, route: daily }]",
      "workspace: [{ area: car, expand: yes }]",
      "workspace: [{ route: 'https://example.invalid' }]",
      "workspace: [{ area: car, icon: nope }]",
      "workspace: [{ group: G, items: [] }]",
      "workspace: [{ group: G, items: [{ group: Nested, items: [{ area: car }] }] }]",
      "workspace: [{ group: G, items: [{ area: car, expand: true }] }]",
      "workspace: [{ areas: all }]",
      "extra: 1",
    ]) {
      const snapshot = sidebarOf(text);
      expect(snapshot.issues.some((i) => i.code === "framework.manifest-invalid")).toBe(true);
      expect(snapshot.manifest).toBeNull();
      expect(readSidebar(snapshot.manifest)).toMatchObject({ hide: [], general: [], workspace: null });
    }
  });

  test("the legacy navigation still validates next to a sidebar", () => {
    const files = vault("hide: [knowledge]");
    files.set(
      ".lares/manifest.yaml" as VaultPath,
      `lares: 0.5.0\nbun: 1.3.0\nvault:\n  name: Test\n  timezone: Europe/Madrid\nmodules: []\ndashboard:\n  navigation:\n    - { label: Car, route: areas/car }\n  sidebar:\n    hide: [knowledge]\n`,
    );
    const snapshot = buildSnapshot(files);
    expect(snapshot.manifest).not.toBeNull();
    expect(codes(snapshot)).toEqual([]);
  });
});
