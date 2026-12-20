import { describe, expect, test } from "bun:test";
import { buildSnapshot, type VaultPath } from "@lares/core";
import { identity } from "../src/lib/identity.ts";
import { routeLabel } from "../src/lib/route-label.ts";
import { buildSidebar, hiddenSet, rootPage, type SidebarModel, type SidebarNode } from "../src/lib/sidebar-model.ts";
import { areas } from "../src/lib/vault-model.ts";
import { parseRoute, type Route } from "../src/router.ts";

const schema = (name: string) => Bun.file(new URL(`../../../../schemas/${name}`, import.meta.url)).text();
const STATUS_SCHEMA = await schema("types/status.schema.json");
const MANIFEST_SCHEMA = await schema("framework/manifest.schema.json");
const VIEW_SCHEMA = await schema("framework/view.schema.json");

const AREAS: Record<string, { title: string; extra?: string }> = {
  career: { title: "Career", extra: "icon: briefcase\ncolor: blue\n" },
  car: { title: "Car", extra: "icon: car\ncolor: amber\n" },
  home: { title: "Home" },
  media: { title: "Media" },
};

/** `dashboard` is the YAML under the manifest's `dashboard:` key (already indented by two spaces). */
function load(dashboard = "", ledger = false) {
  const files = new Map<VaultPath, string>([
    [".lares/schemas/types/status.schema.json" as VaultPath, STATUS_SCHEMA],
    [".lares/schemas/framework/manifest.schema.json" as VaultPath, MANIFEST_SCHEMA],
    [".lares/schemas/framework/view.schema.json" as VaultPath, VIEW_SCHEMA],
    [
      ".lares/views/cost-by-month.view.yaml" as VaultPath,
      "title: Cost\nplacement: { area: car, tab: Costs }\nsource:\n  notes: { type: status }\ntable:\n  columns: [{ field: title }]\n",
    ],
  ]);
  for (const [name, { title, extra = "" }] of Object.entries(AREAS)) {
    files.set(
      `areas/${name}/status.md` as VaultPath,
      `---\ntype: status\narea: ${name}\nupdated: 2026-01-01\nsummary: ${title}.\n${extra}---\n# ${title}\n`,
    );
  }
  files.set(
    ".lares/manifest.yaml" as VaultPath,
    `lares: 0.5.0\nbun: 1.3.0\nvault:\n  name: Test\n  timezone: Europe/Madrid\nmodules: []\ndashboard:\n${dashboard || "  custom_icon: false\n"}`,
  );
  const snapshot = buildSnapshot(files);
  // The manifest must be valid, or every test below would only test the fallback.
  expect(snapshot.issues.filter((i) => i.code === "framework.manifest-invalid")).toEqual([]);
  return { snapshot, files, ledger };
}

function sidebar(
  dashboard = "",
  options: { route?: string; ledger?: boolean; hidden?: readonly string[]; issues?: [number, number] } = {},
): SidebarModel {
  const loaded = load(dashboard);
  const { files } = loaded;
  const ledger = options.ledger ?? false;
  // finance-ledger installed: the snapshot's module map says so, as it does in the dashboard.
  const snapshot = ledger
    ? ({ ...loaded.snapshot, modules: new Map([["finance-ledger", {}]]) } as unknown as typeof loaded.snapshot)
    : loaded.snapshot;
  const route = parseRoute(options.route ?? "#/daily");
  return buildSidebar({
    snapshot,
    areas: areas(snapshot, files),
    route,
    ledger,
    hiddenPages: options.hidden,
    links: identity(snapshot.manifest, ledger).links,
    issues: { errors: options.issues?.[0] ?? 0, warnings: options.issues?.[1] ?? 0 },
    labelOf: (to) => routeLabel(to, { snapshot, files, links: [] }),
  });
}

const labels = (nodes: readonly SidebarNode[]) => nodes.map((n) => n.label);
const flat = (nodes: readonly SidebarNode[]): SidebarNode[] => nodes.flatMap((n) => [n, ...flat(n.children)]);
const all = (m: SidebarModel) => flat([...m.general, ...m.workspace, ...m.brain]);
const active = (m: SidebarModel) => all(m).filter((n) => n.active);
const child = (node: SidebarNode | undefined, label: string) => node?.children.find((c) => c.label === label);

describe("default sidebar", () => {
  test("General, Workspace and Brain in the approved order", () => {
    const m = sidebar();
    expect(labels(m.general)).toEqual(["Daily", "Agenda", "Views"]);
    expect(labels(m.workspace)).toEqual(["Areas"]);
    expect(labels(m.brain)).toEqual(["Knowledge", "Raw data", "Data issues", "Changes"]);
    expect(m.legacy).toBe(false);
  });

  test("Areas lists every area in the dashboard's order and keeps its section hook", () => {
    const [list] = sidebar().workspace;
    expect(list?.section).toBe("Areas");
    expect(labels(list?.children ?? [])).toEqual(["Career", "Car", "Home", "Media"].sort());
    expect(list?.to).toEqual({ view: "areas" });
  });

  test("area icons and colours are inherited, and an unadorned area has none", () => {
    const [list] = sidebar().workspace;
    expect(child(list, "Career")?.icon).toEqual({ kind: "named", name: "briefcase", color: "blue" });
    expect(child(list, "Car")?.icon).toEqual({ kind: "named", name: "car", color: "amber" });
    expect(child(list, "Home")?.icon).toEqual({ kind: "named" });
  });

  test("Budget is listed only with finance-ledger, after Areas, with its own icon", () => {
    expect(labels(sidebar().workspace)).toEqual(["Areas"]);
    const m = sidebar("", { ledger: true });
    expect(labels(m.workspace)).toEqual(["Areas", "Budget"]);
    expect(m.workspace[1]?.icon).toEqual({ kind: "page", page: "budget" });
  });

  test("Data issues carries the error count, else the warning count", () => {
    const issues = (counts: [number, number]) =>
      sidebar("", { issues: counts }).brain.find((n) => n.key === "page:issues");
    expect(issues([0, 0])?.badge).toBeUndefined();
    expect(issues([2, 5])?.badge).toEqual({ count: 2, error: true, label: "2 errors" });
    expect(issues([1, 5])?.badge?.label).toBe("1 error");
    expect(issues([0, 3])?.badge).toEqual({ count: 3, error: false, label: "3 warnings" });
  });

  test("while the brain loads, the default sidebar is there without areas", () => {
    const m = buildSidebar({
      snapshot: null,
      areas: [],
      route: { view: "daily" },
      ledger: false,
      hiddenPages: undefined,
      links: [],
      issues: { errors: 0, warnings: 0 },
      labelOf: () => "",
    });
    expect(labels(m.general)).toEqual(["Daily", "Agenda", "Views"]);
    expect(m.workspace[0]?.children).toEqual([]);
  });
});

describe("hide", () => {
  const HIDE = "  sidebar:\n    hide: [knowledge, changes, areas, agenda]\n";

  test("the manifest hides pages and the rest stays", () => {
    const m = sidebar(HIDE, { ledger: true });
    expect(labels(m.general)).toEqual(["Daily", "Views"]);
    expect(labels(m.workspace)).toEqual(["Budget"]);
    expect(labels(m.brain)).toEqual(["Raw data", "Data issues"]);
  });

  test("a local choice replaces the manifest's list, an empty one shows everything", () => {
    expect(labels(sidebar(HIDE, { hidden: ["views"] }).general)).toEqual(["Daily", "Agenda"]);
    const none = sidebar(HIDE, { hidden: [] });
    expect(labels(none.general)).toEqual(["Daily", "Agenda", "Views"]);
    expect(labels(none.brain)).toEqual(["Knowledge", "Raw data", "Data issues", "Changes"]);
    expect(labels(none.workspace)).toEqual(["Areas"]);
  });

  test("unknown local keys are ignored and a hidden section disappears", () => {
    const m = sidebar("", { hidden: ["knowledge", "data", "issues", "changes", "ghost", "settings"] });
    expect(m.brain).toEqual([]);
    expect([
      ...hiddenSet({ hide: [], general: [], workspace: null, custom: false, repeated: [] }, ["ghost", "daily"]),
    ]).toEqual(["daily"]);
  });

  test("hiding budget hides the automatic item and a pinned Budget", () => {
    const pinned = "  sidebar:\n    hide: [budget]\n    workspace:\n      - { route: budget }\n";
    expect(labels(sidebar(pinned, { ledger: true }).workspace)).toEqual(["Areas"]);
  });

  test("hiding areas keeps pinned areas but drops the automatic list", () => {
    const m = sidebar("  sidebar:\n    hide: [areas]\n    workspace:\n      - { area: car }\n", {});
    expect(labels(m.workspace)).toEqual(["Car"]);
  });

  test("a page's root route is its key; sub-pages are not", () => {
    expect(rootPage({ view: "budget" })).toBe("budget");
    expect(rootPage({ view: "agenda" })).toBe("agenda");
    expect(rootPage({ view: "agenda", mode: "calendar" })).toBeUndefined();
    expect(rootPage({ view: "areas", area: "car" })).toBeUndefined();
    expect(rootPage({ view: "settings" })).toBeUndefined();
  });
});

describe("general order", () => {
  test("listed pages first, the others after them in the default order", () => {
    expect(labels(sidebar("  sidebar:\n    general: [views]\n").general)).toEqual(["Views", "Daily", "Agenda"]);
    expect(labels(sidebar("  sidebar:\n    general: [agenda, daily, views]\n").general)).toEqual([
      "Agenda",
      "Daily",
      "Views",
    ]);
  });
});

describe("workspace", () => {
  const PINS = `  sidebar:
    workspace:
      - { area: career, expand: true }
      - group: Household
        icon: house
        items:
          - { area: home }
          - { label: Costs, route: areas/car/costs }
      - { areas: remaining }
      - { route: budget }
`;

  test("pins, a group, the remaining areas and Budget keep their written order", () => {
    const m = sidebar(PINS, { ledger: true });
    expect(labels(m.workspace)).toEqual(["Career", "Household", "Areas", "Budget"]);
    expect(labels(child(m.workspace[1], "Home") ? (m.workspace[1]?.children ?? []) : [])).toEqual(["Home", "Costs"]);
    expect(labels(m.workspace[2]?.children ?? [])).toEqual(["Car", "Media"]);
  });

  test("a pinned area is not repeated in the remaining list", () => {
    const m = sidebar(PINS, { ledger: true });
    expect(labels(m.workspace[2]?.children ?? [])).not.toContain("Career");
    expect(labels(m.workspace[2]?.children ?? [])).not.toContain("Home");
  });

  test("a promoted area lists its tabs (not Overview, which is the area itself)", () => {
    const m = sidebar("  sidebar:\n    workspace:\n      - { area: car, expand: true }\n");
    const [car] = m.workspace;
    expect(car?.to).toEqual({ view: "areas", area: "car" });
    expect(car?.expand).toBe(true);
    expect(labels(car?.children ?? [])).toEqual(["Costs"]);
    expect(car?.children[0]?.to).toEqual({ view: "areas", area: "car", tab: "costs" });
  });

  test("an area without tabs stays a plain link even when promoted", () => {
    const [career] = sidebar(PINS).workspace;
    expect(career?.children).toEqual([]);
    expect(career?.expand).toBe(false);
  });

  test("pins inherit the area's icon and colour; a top-level area without an icon keeps the Areas icon", () => {
    const m = sidebar("  sidebar:\n    workspace:\n      - { area: career }\n      - { area: home }\n");
    expect(m.workspace[0]?.icon).toEqual({ kind: "named", name: "briefcase", color: "blue" });
    expect(m.workspace[1]?.icon).toEqual({ kind: "page", page: "areas" });
  });

  test("an icon override keeps the area's colour; a route pin of an area tab inherits it too", () => {
    const m = sidebar(
      "  sidebar:\n    workspace:\n      - { area: career, icon: star }\n      - { route: areas/car/costs, icon: receipt }\n      - { route: areas/car/costs }\n",
    );
    expect(m.workspace[0]?.icon).toEqual({ kind: "named", name: "star", color: "blue" });
    expect(m.workspace[1]?.icon).toEqual({ kind: "named", name: "receipt", color: "amber" });
    // The second pin of the same place is a duplicate and is skipped.
    expect(m.workspace.filter((n) => n.to !== undefined && JSON.stringify(n.to).includes("costs")).length).toBe(1);
  });

  test("route labels are optional and inherit the page's own name", () => {
    const m = sidebar(
      "  sidebar:\n    workspace:\n      - { route: areas/car/costs }\n      - { route: views/cost-by-month }\n      - { route: agenda/calendar }\n      - { route: areas/car/overview, label: Garage }\n",
    );
    expect(labels(m.workspace.slice(0, 3))).toEqual(["Car · Costs", "Cost", "Agenda · Calendar"]);
    expect(m.workspace[3]?.label).toBe("Garage");
  });

  test("a route pin of Budget inherits its icon, and an override replaces it", () => {
    const [plain] = sidebar("  sidebar:\n    workspace:\n      - { route: budget }\n", { ledger: true }).workspace;
    expect(plain?.icon).toEqual({ kind: "page", page: "budget" });
    const [own] = sidebar("  sidebar:\n    workspace:\n      - { route: budget, icon: wallet, label: Money }\n", {
      ledger: true,
    }).workspace;
    expect(own).toMatchObject({ label: "Money", icon: { kind: "named", name: "wallet" } });
  });

  test("a group is one level, closed unless expanded, with a default icon", () => {
    const m = sidebar("  sidebar:\n    workspace:\n      - group: Things\n        items: [{ area: car }]\n");
    const [group] = m.workspace;
    expect(group).toMatchObject({ label: "Things", expand: false, icon: { kind: "named", name: "folder" } });
    expect(group?.to).toBeUndefined();
    const open = sidebar(
      "  sidebar:\n    workspace:\n      - group: Things\n        expand: true\n        items: [{ area: car }]\n",
    );
    expect(open.workspace[0]?.expand).toBe(true);
  });

  test("a group with nothing to show is dropped", () => {
    const m = sidebar(
      "  sidebar:\n    workspace:\n      - group: Gone\n        items: [{ area: ghost }, { route: budget }]\n",
    );
    expect(labels(m.workspace)).toEqual(["Areas"]);
  });

  test("Budget not pinned is added at the end; the Areas list is added at the end when not placed", () => {
    const m = sidebar("  sidebar:\n    workspace:\n      - { area: career }\n", { ledger: true });
    expect(labels(m.workspace)).toEqual(["Career", "Areas", "Budget"]);
  });

  test("{ route: areas } places the Areas list", () => {
    const m = sidebar("  sidebar:\n    workspace:\n      - { route: areas }\n      - { area: career }\n");
    expect(labels(m.workspace)).toEqual(["Areas", "Career"]);
    expect(labels(m.workspace[0]?.children ?? [])).toEqual(["Car", "Home", "Media"]);
  });

  test("routes that do not exist are skipped without breaking the rest", () => {
    const m = sidebar(
      "  sidebar:\n    workspace:\n      - { area: ghost }\n      - { route: areas/car/nope }\n      - { route: views/ghost }\n      - { route: budget }\n      - { area: car }\n",
    );
    expect(labels(m.workspace)).toEqual(["Car", "Areas"]);
  });

  test("the first of two equal places wins, the remaining areas once", () => {
    const m = sidebar(
      "  sidebar:\n    workspace:\n      - { area: car }\n      - { route: areas/car }\n      - { areas: remaining }\n      - { areas: remaining }\n",
    );
    expect(labels(m.workspace)).toEqual(["Car", "Areas"]);
  });
});

describe("one active item", () => {
  const PINS = `  sidebar:
    workspace:
      - { area: car, expand: true }
      - { route: areas/car/costs, label: Car costs }
      - { area: career }
`;

  test("exactly one node is current on every page", () => {
    for (const route of [
      "#/daily",
      "#/agenda/calendar",
      "#/areas",
      "#/areas/car",
      "#/areas/car/overview",
      "#/areas/car/costs",
      "#/areas/career",
      "#/areas/home",
      "#/areas/ghost",
      "#/views/cost-by-month",
      "#/data/dataset/x",
      "#/changes/abc1234",
      "#/notes/areas/car/log.md",
      "#/notes/knowledge/a.md",
      "#/budget",
    ]) {
      const count = active(sidebar(PINS, { route, ledger: true })).length;
      expect(count, route).toBeLessThanOrEqual(1);
    }
    for (const route of ["#/daily", "#/areas/car/costs", "#/areas/car", "#/areas", "#/agenda/list", "#/changes/abc"]) {
      expect(active(sidebar(PINS, { route })).length, route).toBe(1);
    }
  });

  test("a tab shown twice (the promoted area's tab and a pin) highlights only the first", () => {
    const m = sidebar(PINS, { route: "#/areas/car/costs" });
    expect(active(m).map((n) => n.key)).toEqual(["tab:car:costs"]);
    expect(m.workspace[0]?.holdsActive).toBe(true);
    expect(m.workspace[0]?.active).toBe(false);
  });

  test("an area's own address is its Overview, with or without the slug", () => {
    for (const route of ["#/areas/car", "#/areas/car/overview"]) {
      expect(active(sidebar(PINS, { route })).map((n) => n.key)).toEqual(["pin:#/areas/car"]);
    }
  });

  test("a sub-page highlights the page that holds it", () => {
    expect(active(sidebar("", { route: "#/agenda/calendar" })).map((n) => n.label)).toEqual(["Agenda"]);
    expect(active(sidebar("", { route: "#/views/cost-by-month" })).map((n) => n.label)).toEqual(["Views"]);
    expect(active(sidebar("", { route: "#/changes/abc1234" })).map((n) => n.label)).toEqual(["Changes"]);
    expect(active(sidebar("", { route: "#/data/dataset/finance" })).map((n) => n.label)).toEqual(["Raw data"]);
  });

  test("an area page opens the Areas list and highlights its row; a note under it too", () => {
    for (const route of ["#/areas/home", "#/notes/areas/home/plan.md"]) {
      const m = sidebar("", { route });
      expect(active(m).map((n) => n.label)).toEqual(["Home"]);
      expect(m.workspace[0]?.holdsActive).toBe(true);
    }
  });

  test("an unknown area or a stray note highlights the Areas list itself", () => {
    expect(active(sidebar("", { route: "#/areas/ghost" })).map((n) => n.label)).toEqual(["Areas"]);
    expect(active(sidebar("", { route: "#/notes/knowledge/a.md" })).map((n) => n.label)).toEqual(["Areas"]);
  });

  test("a tab with no pin of its own highlights its pinned area", () => {
    const m = sidebar("  sidebar:\n    workspace:\n      - { area: car }\n", { route: "#/areas/car/costs" });
    expect(active(m).map((n) => n.key)).toEqual(["pin:#/areas/car"]);
  });

  test("Settings is not in the model (the footer owns it), and nothing is current there", () => {
    expect(active(sidebar("", { route: "#/settings" }))).toEqual([]);
  });
});

describe("legacy navigation", () => {
  const NAV = `  navigation:
    - { label: Trabajo, route: areas/career }
    - { label: Coche, route: areas/car/costs }
    - { label: Presupuesto, route: budget }
    - { label: Datos, route: data }
    - { label: Agenda, route: agenda/calendar }
`;

  test("the list replaces General and Workspace, in its order, with the right icons", () => {
    const m = sidebar(NAV, { ledger: true });
    expect(m.legacy).toBe(true);
    expect(labels(m.general)).toEqual(["Trabajo", "Coche", "Presupuesto", "Datos", "Agenda"]);
    expect(m.workspace).toEqual([]);
    expect(labels(m.brain)).toEqual(["Knowledge", "Raw data", "Data issues", "Changes"]);
    expect(m.general.map((n) => n.icon)).toEqual([
      { kind: "named", name: "briefcase", color: "blue" },
      { kind: "named", name: "car", color: "amber" },
      { kind: "page", page: "budget" },
      { kind: "page", page: "data" },
      { kind: "page", page: "agenda" },
    ]);
  });

  test("Budget without the module is not a link", () => {
    expect(labels(sidebar(NAV, { ledger: false }).general)).not.toContain("Presupuesto");
  });

  test("hide applies to the legacy list, and one node is current", () => {
    const m = sidebar(`${NAV}  sidebar:\n    hide: [data]\n`, { route: "#/areas/car/costs", ledger: true });
    expect(labels(m.general)).toEqual(["Trabajo", "Coche", "Presupuesto", "Agenda"]);
    expect(m.legacy).toBe(true);
    expect(active(m).map((n) => n.label)).toEqual(["Coche"]);
  });

  test("sidebar.general or workspace supersedes the list", () => {
    const m = sidebar(`${NAV}  sidebar:\n    general: [views]\n`);
    expect(m.legacy).toBe(false);
    expect(labels(m.general)).toEqual(["Views", "Daily", "Agenda"]);
  });
});

describe("safe fallback", () => {
  test("an invalid section makes the manifest unusable and the default sidebar shows", () => {
    const files = new Map<VaultPath, string>([
      [".lares/schemas/framework/manifest.schema.json" as VaultPath, MANIFEST_SCHEMA],
      [
        ".lares/manifest.yaml" as VaultPath,
        "lares: 0.5.0\nbun: 1.3.0\nvault:\n  name: Test\n  timezone: Europe/Madrid\nmodules: []\ndashboard:\n  sidebar:\n    hide: [ghost]\n",
      ],
    ]);
    const snapshot = buildSnapshot(files);
    expect(snapshot.manifest).toBeNull();
    const m = buildSidebar({
      snapshot,
      areas: [],
      route: { view: "daily" } satisfies Route,
      ledger: false,
      hiddenPages: undefined,
      links: [],
      issues: { errors: 1, warnings: 0 },
      labelOf: () => "",
    });
    expect(labels(m.general)).toEqual(["Daily", "Agenda", "Views"]);
    expect(labels(m.brain)).toEqual(["Knowledge", "Raw data", "Data issues", "Changes"]);
  });
});
