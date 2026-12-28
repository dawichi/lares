import { describe, expect, test } from "bun:test";
import {
  areaTabs,
  buildSnapshot,
  isStartRoute,
  readPages,
  SIDEBAR_ROUTE,
  sidebarRouteStatus,
  tabSlug,
  type VaultPath,
} from "../src/index.ts";

const schema = (name: string) => new URL(`../../../schemas/${name}`, import.meta.url);
const STATUS_SCHEMA = await Bun.file(schema("types/status.schema.json")).text();
const VIEW_SCHEMA = await Bun.file(schema("framework/view.schema.json")).text();

const view = (placement: string) =>
  `title: A view\nplacement: ${placement}\nsource:\n  notes: { type: status }\ntable:\n  columns: [{ field: title }]\n`;

/** One area `garden` whose views are `name -> placement` (a YAML flow value), with the given status frontmatter. */
function vault(views: Record<string, string>, extra: string) {
  const files = new Map<VaultPath, string>([
    [".lares/schemas/types/status.schema.json" as VaultPath, STATUS_SCHEMA],
    [".lares/schemas/framework/view.schema.json" as VaultPath, VIEW_SCHEMA],
    [
      "areas/garden/status.md" as VaultPath,
      `---\ntype: status\narea: garden\nupdated: 2026-11-20\nsummary: Test.\n${extra}---\n\n# Garden\n`,
    ],
  ]);
  for (const [name, placement] of Object.entries(views)) {
    files.set(`.lares/views/${name}.view.yaml` as VaultPath, view(placement));
  }
  return files;
}

const ROUTE_SEGMENT = /^[a-z0-9_-]{1,64}$/;

describe("tabSlug", () => {
  test("labels in Latin letters keep the addresses they always had", () => {
    expect(tabSlug("Costs")).toBe("costs");
    expect(tabSlug("COSTS")).toBe("costs");
    expect(tabSlug("Costs & Fees")).toBe("costs-fees");
    expect(tabSlug("Café")).toBe("cafe");
    expect(tabSlug("Crème brûlée")).toBe("cre-me-bru-le-e");
    expect(tabSlug("Overview")).toBe("overview");
    expect(tabSlug("Data")).toBe("data");
    expect(tabSlug("Home 🏠")).toBe("home");
    expect(tabSlug("---")).toBe("tab");
    expect(tabSlug("")).toBe("tab");
  });

  test("labels in other alphabets get distinct, fixed ASCII addresses", () => {
    // The fixed values guard against a change of hash: a changed address breaks saved links.
    expect(tabSlug("Идеи")).toBe("tab_chpwrsjw");
    expect(tabSlug("Расходы")).toBe("tab_asll1maq");
    expect(tabSlug("日本")).toBe("tab_0gq2ir8g");
    expect(tabSlug("中国")).toBe("tab_4vf3mr9b");
    const labels = [
      "Идеи",
      "Расходы",
      "日本",
      "中国",
      "日本語",
      "हिन्दी",
      "Ελληνικά",
      "עברית",
      "عربي",
      "한국어",
      "🏠",
      "💰",
    ];
    const slugs = labels.map(tabSlug);
    expect(new Set(slugs).size).toBe(labels.length);
    for (const slug of slugs) {
      expect(slug).toMatch(ROUTE_SEGMENT);
      expect(slug.startsWith("tab_")).toBe(true);
    }
  });

  test("mixed labels keep their Latin part and are told apart by the rest", () => {
    const a = tabSlug("Ideas Идеи");
    const b = tabSlug("Ideas Расходы");
    expect(a).not.toBe(b);
    expect(a).toMatch(/^ideas_[a-z0-9]{8}$/);
    expect(b).toMatch(/^ideas_[a-z0-9]{8}$/);
    expect(tabSlug("Straße")).toMatch(/^stra-e_[a-z0-9]{8}$/);
    expect(tabSlug("Straße")).not.toBe(tabSlug("Stra e"));
  });

  test("letter case, width and punctuation runs do not change a non-Latin address", () => {
    expect(tabSlug("идеи")).toBe(tabSlug("Идеи"));
    expect(tabSlug("ИДЕИ")).toBe(tabSlug("Идеи"));
    expect(tabSlug(" Идеи! ")).toBe(tabSlug("Идеи"));
    expect(tabSlug("Идеи и планы")).toBe(tabSlug("Идеи, и  планы"));
    expect(tabSlug("ｶﾀｶﾅ")).toBe(tabSlug("カタカナ"));
    // A dropped letter is text: й and и are different letters, not one letter with an accent.
    expect(tabSlug("Мой")).not.toBe(tabSlug("Мои"));
  });

  test("a new address cannot equal a Latin one, and fits every route grammar", () => {
    const long = `${"x".repeat(40)}Ж`;
    const slug = tabSlug(long);
    expect(slug).toMatch(ROUTE_SEGMENT);
    expect(slug.length).toBeLessThanOrEqual(49);
    for (const label of ["Идеи", "Ideas Идеи", long, "🏠"]) {
      const s = tabSlug(label);
      expect(s).toContain("_");
      expect(SIDEBAR_ROUTE.test(`areas/garden/${s}`)).toBe(true);
      expect(isStartRoute(`areas/garden/${s}`)).toBe(true);
    }
    // No Latin label gives an underscore.
    for (const label of ["Costs", "a_b", "x__y", "Café_bar"]) expect(tabSlug(label)).not.toContain("_");
  });
});

describe("area tabs with non-Latin labels", () => {
  const VIEWS = {
    "idea-list": "{ area: garden, tab: Идеи }",
    "spend-list": "{ area: garden, tab: Расходы }",
    "jp-list": "{ area: garden, tab: 日本 }",
    "cn-list": "{ area: garden, tab: 中国 }",
    "home-list": "{ area: garden }",
  };

  test("each label is its own tab, with its own views and address", () => {
    const snapshot = buildSnapshot(vault(VIEWS, "tabs: [Идеи, Расходы, 日本, 中国]\n"));
    const tabs = areaTabs(snapshot, "garden");
    expect(tabs.map((t) => t.label)).toEqual(["Overview", "Идеи", "Расходы", "日本", "中国"]);
    expect(tabs.map((t) => t.views.map((v) => v.name))).toEqual([
      ["home-list"],
      ["idea-list"],
      ["spend-list"],
      ["jp-list"],
      ["cn-list"],
    ]);
    expect(new Set(tabs.map((t) => t.slug)).size).toBe(tabs.length);
    for (const tab of tabs) expect(sidebarRouteStatus(snapshot, `areas/garden/${tab.slug}`)).toBe("ok");
    // The address every such tab used to share opens none of them now.
    expect(sidebarRouteStatus(snapshot, "areas/garden/tab")).toBe("unknown-tab");
  });

  test("a placement in another letter case lands on the declared tab", () => {
    const snapshot = buildSnapshot(vault({ "idea-list": "{ area: garden, tab: ИДЕИ }" }, "tabs: [Идеи]\n"));
    const tabs = areaTabs(snapshot, "garden");
    expect(tabs.map((t) => t.label)).toEqual(["Overview", "Идеи"]);
    expect(tabs[1]?.views.map((v) => v.name)).toEqual(["idea-list"]);
  });

  test("pages of different non-Latin tabs are all kept", () => {
    const { pages, problems } = readPages({ pages: { Идеи: "a.md", Расходы: "b.md", 日本: "c.md", 中国: "d.md" } });
    expect(pages.map((p) => p.file)).toEqual(["a.md", "b.md", "c.md", "d.md"]);
    expect(problems).toEqual([]);
  });
});
