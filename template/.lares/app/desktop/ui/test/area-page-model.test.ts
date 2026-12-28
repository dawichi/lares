import { describe, expect, test } from "bun:test";
import { type AreaTab, areaTabs, buildSnapshot, type VaultPath } from "@lares/core";
import { areaPageBlocks, pageLinkBase, routeParam } from "../src/lib/area-page-model.ts";

const schema = (name: string) => Bun.file(new URL(`../../../../schemas/${name}`, import.meta.url)).text();
const STATUS_SCHEMA = await schema("types/status.schema.json");
const VIEW_SCHEMA = await schema("framework/view.schema.json");

const FENCE = "```";
const view = (placement: string) =>
  `title: A view\nplacement: ${placement}\nsource:\n  notes: { type: status }\ntable:\n  columns: [{ field: title }]\n`;

function load(extra: string, pages: Record<string, string>) {
  const files = new Map<VaultPath, string>([
    [".lares/schemas/types/status.schema.json" as VaultPath, STATUS_SCHEMA],
    [".lares/schemas/framework/view.schema.json" as VaultPath, VIEW_SCHEMA],
    [
      "areas/car/status.md" as VaultPath,
      `---\ntype: status\narea: car\nupdated: 2026-11-20\nsummary: Test.\n${extra}---\n\n# Car\n`,
    ],
    [".lares/views/a-cost.view.yaml" as VaultPath, view("{ area: car, tab: Costs }")],
    [".lares/views/b-cost.view.yaml" as VaultPath, view("{ area: car, tab: Costs }")],
  ]);
  for (const [file, text] of Object.entries(pages)) files.set(`areas/car/pages/${file}` as VaultPath, text);
  const snapshot = buildSnapshot(files);
  return { files, tabs: areaTabs(snapshot, "car") };
}

describe("areaPageBlocks", () => {
  test("is undefined for a tab without a page, and for a page the dashboard cannot read", () => {
    const plain = load("", {});
    expect(plain.tabs.map((t) => areaPageBlocks(t, plain.files))).toEqual([undefined, undefined]);
    const { files, tabs } = load("pages: { Costs: costs.md }\n", { "costs.md": "Text" });
    const costs = tabs.find((t) => t.slug === "costs");
    expect(areaPageBlocks(costs as NonNullable<typeof costs>, new Map())).toBeUndefined();
    expect(areaPageBlocks(costs as NonNullable<typeof costs>, files)).toBeDefined();
  });

  test("drops the frontmatter and the leading title, places the views and appends the rest", () => {
    const page = `---\ntitle: Costs page\n---\n# Costs\n\n## Fuel\n\nSome text.\n\n${FENCE}lares-view 1\nb-cost\n${FENCE}\n`;
    const { files, tabs } = load("pages: { Costs: costs.md }\n", { "costs.md": page });
    const blocks = areaPageBlocks(tabs.find((t) => t.slug === "costs") as (typeof tabs)[number], files);
    expect(
      blocks?.map((b) =>
        b.kind === "text" ? [b.label, b.text] : b.kind === "views" ? [b.columns, b.views.map((v) => v.name)] : [b.kind],
      ),
    ).toEqual([
      ["Fuel", "## Fuel\n\nSome text."],
      [1, ["b-cost"]],
      ["auto", ["a-cost"]],
    ]);
  });

  test("a v0.6.0 layout page composes columns and a card from the tab's views, and a refused page still falls back", () => {
    const page = [
      "````lares-columns 2:1",
      "## Left",
      "",
      `${FENCE}lares-view 2`,
      "a-cost",
      FENCE,
      ":::",
      `${FENCE}lares-card`,
      "s-cost",
      "b-cost",
      FENCE,
      "````",
    ].join("\n");
    const stat = `title: Count\nplacement: { area: car, tab: Costs }\nsource:\n  notes: { type: status }\nstat:\n  tiles:\n    - { label: Notes, aggregate: count }\n`;
    const extra = "pages: { Costs: costs.md }\n";
    const { files, tabs } = load(extra, { "costs.md": page });
    files.set(".lares/views/s-cost.view.yaml" as VaultPath, stat);
    const costs = areaTabs(buildSnapshot(files), "car").find((t) => t.slug === "costs") as AreaTab;
    expect(tabs.length).toBeGreaterThan(0);
    const [layout, ...rest] = areaPageBlocks(costs, files) ?? [];
    expect(rest).toEqual([]);
    expect(layout).toMatchObject({
      kind: "columns",
      ratio: "2:1",
      columns: [
        [
          { kind: "text", label: "Left" },
          { kind: "views", columns: 2, views: [{ name: "a-cost" }] },
        ],
        [{ kind: "card", stat: { name: "s-cost" }, table: { name: "b-cost" } }],
      ],
    });
    files.set("areas/car/pages/costs.md" as VaultPath, `---\nprivate: true\n---\n${page}`);
    expect(areaPageBlocks(costs, files)).toBeUndefined();
  });

  test("a text-only tab composes its text alone", () => {
    const { files, tabs } = load("pages: { Notes: notes.md }\n", { "notes.md": "Just words.\n" });
    const tab = tabs.find((t) => t.slug === "notes");
    expect(tab?.views).toEqual([]);
    expect(areaPageBlocks(tab as NonNullable<typeof tab>, files)).toEqual([
      { kind: "text", label: "Notes", text: "Just words." },
    ]);
  });
});

describe("areaPageBlocks never shows a page the context rules withhold", () => {
  const SECRET = "Secret words";
  const withFence = (front: string) => `${front}# Costs\n\n${SECRET}\n\n${FENCE}lares-view\nb-cost\n${FENCE}\n`;
  const blocksOf = (page: string, key = "Costs") => {
    const { files, tabs } = load(`pages: { ${key}: costs.md }\n`, { "costs.md": page });
    const tab = tabs.find((t) => t.page !== undefined) as (typeof tabs)[number];
    return { tab, blocks: areaPageBlocks(tab, files), files };
  };

  test("a readable page is composed (the control for the cases below)", () => {
    const { blocks } = blocksOf(withFence("---\nprivate: false\naudience: shareable\n---\n"));
    expect(blocks?.some((b) => b.kind === "text" && b.text.includes(SECRET))).toBe(true);
  });

  test("private, restricted and non-standard frontmatter fall back to the tab's own views", () => {
    for (const front of ["private: true", "private: yes", "PRIVATE: 1", "audience: me", "processing: restricted"]) {
      const { tab, blocks } = blocksOf(withFence(`---\n${front}\n---\n`));
      // The page is declared and the file exists, yet nothing of it is composed: the caller shows the legacy tab.
      expect(tab.page?.file).toBe("costs.md");
      expect(blocks).toBeUndefined();
      expect(tab.views.map((v) => v.name)).toEqual(["a-cost", "b-cost"]);
    }
  });

  test("invalid, unterminated and look-alike frontmatter is never embedded", () => {
    for (const page of [
      withFence("---\nprivate: [true\n"),
      withFence("---\nprivate: true\n"),
      withFence("---\n- private\n---\n"),
      withFence("---\nprivate: false\nprivate: true\n---\n"),
      withFence("--- \nprivate: true\n---\n"),
      withFence("\n---\nprivate: true\n---\n"),
    ]) {
      expect(blocksOf(page).blocks).toBeUndefined();
    }
  });

  test("a page-only tab or Overview whose page is refused composes nothing", () => {
    const only = blocksOf(withFence("---\nprivate: true\n---\n"), "Notes");
    expect(only.tab.views).toEqual([]);
    expect(only.blocks).toBeUndefined();
    const { files, tabs } = load("pages: { Overview: home.md }\n", {
      "home.md": withFence("---\naudience: me\n---\n"),
    });
    expect(areaPageBlocks(tabs[0] as (typeof tabs)[number], files)).toBeUndefined();
  });

  test("a page under a hidden folder or named like an agent file is never read", () => {
    for (const area of ["private", "restricted", "local-only"]) {
      const files = new Map<VaultPath, string>([
        [".lares/schemas/types/status.schema.json" as VaultPath, STATUS_SCHEMA],
        [
          `areas/${area}/status.md` as VaultPath,
          `---\ntype: status\narea: ${area}\nupdated: 2026-11-20\nsummary: T.\npages: { Notes: notes.md }\n---\n`,
        ],
        [`areas/${area}/pages/notes.md` as VaultPath, SECRET],
      ]);
      const tab = areaTabs(buildSnapshot(files), area).find((t) => t.slug === "notes") as AreaTab;
      expect(tab.page?.path).toBe(`areas/${area}/pages/notes.md`);
      expect(areaPageBlocks(tab, files)).toBeUndefined();
    }
    const { files, tabs } = load("pages: { Costs: AGENTS.md }\n", { "AGENTS.md": SECRET });
    expect(areaPageBlocks(tabs.find((t) => t.slug === "costs") as AreaTab, files)).toBeUndefined();
  });

  test("a tab that points outside areas/<area>/pages/ is not looked up", () => {
    const { files, tabs } = load("pages: { Costs: costs.md }\n", { "costs.md": SECRET });
    const tab = tabs.find((t) => t.slug === "costs") as AreaTab;
    files.set("areas/car/status.md" as VaultPath, SECRET);
    files.set("areas/car/pages/sub/costs.md" as VaultPath, SECRET);
    files.set("secrets/costs.md" as VaultPath, SECRET);
    for (const path of [
      "areas/car/status.md",
      "areas/car/pages/sub/costs.md",
      "secrets/costs.md",
      "areas/car/pages/../status.md",
    ]) {
      const forged: AreaTab = { ...tab, page: { file: "costs.md", path: path as VaultPath } };
      expect(areaPageBlocks(forged, files)).toBeUndefined();
    }
    const data: AreaTab = { ...tab, kind: "data" };
    expect(areaPageBlocks(data, files)).toBeUndefined();
    expect(areaPageBlocks(tab, files)).toBeDefined();
  });

  test("a declared page whose file is missing gives no blocks and keeps the tab's own views", () => {
    const { files, tabs } = load("pages: { Costs: gone.md, Notes: gone-too.md }\n", {});
    const costs = tabs.find((t) => t.slug === "costs") as AreaTab;
    const notes = tabs.find((t) => t.slug === "notes") as AreaTab;
    expect([costs.page, notes.page]).toEqual([undefined, undefined]);
    expect(costs.views.map((v) => v.name)).toEqual(["a-cost", "b-cost"]);
    expect([areaPageBlocks(costs, files), areaPageBlocks(notes, files)]).toEqual([undefined, undefined]);
  });
});

describe("routeParam", () => {
  test("drops the leading #/", () => {
    expect(routeParam("#/areas/car/costs")).toBe("areas/car/costs");
    expect(routeParam("#/views/a-cost")).toBe("views/a-cost");
    expect(routeParam("areas/car")).toBe("areas/car");
  });
});

describe("pageLinkBase", () => {
  test("a composed page's links resolve from the page file; everything else from status.md", () => {
    const { files, tabs } = load("pages: { Costs: costs.md }\n", { "costs.md": "[Policy](policy.pdf)" });
    const costs = tabs.find((t) => t.slug === "costs") as NonNullable<(typeof tabs)[number]>;
    const blocks = areaPageBlocks(costs, files);
    expect(pageLinkBase(costs, blocks, "areas/car/status.md")).toBe("areas/car/pages/costs.md");
    // A page the dashboard cannot show falls back to the tab's usual layout, which is status.md's text.
    expect(pageLinkBase(costs, areaPageBlocks(costs, new Map()), "areas/car/status.md")).toBe("areas/car/status.md");
    const plain = tabs.find((t) => t.slug !== "costs") as NonNullable<(typeof tabs)[number]>;
    expect(pageLinkBase(plain, areaPageBlocks(plain, files), "areas/car/status.md")).toBe("areas/car/status.md");
    expect(pageLinkBase(undefined, undefined, "areas/car/status.md")).toBe("areas/car/status.md");
  });
});
