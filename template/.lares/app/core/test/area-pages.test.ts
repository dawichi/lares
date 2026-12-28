import { describe, expect, test } from "bun:test";
import {
  areaTabs,
  buildSnapshot,
  composePage,
  type PageBlock,
  parsePageBody,
  readPageFile,
  readPages,
  sectionLabel,
  type VaultPath,
} from "../src/index.ts";

const schema = (name: string) => new URL(`../../../schemas/${name}`, import.meta.url);
const STATUS_SCHEMA = await Bun.file(schema("types/status.schema.json")).text();
const VIEW_SCHEMA = await Bun.file(schema("framework/view.schema.json")).text();

const view = (placement: string) =>
  `title: A view\nplacement: ${placement}\nsource:\n  notes: { type: status }\ntable:\n  columns: [{ field: title }]\n`;

const FENCE = "```";

/** Area `car` with the given views (`name -> placement`), pages (`file -> text`) and status frontmatter. */
function vault(views: Record<string, string>, extra: string, pages: Record<string, string> = {}) {
  const files = new Map<VaultPath, string>([
    [".lares/schemas/types/status.schema.json" as VaultPath, STATUS_SCHEMA],
    [".lares/schemas/framework/view.schema.json" as VaultPath, VIEW_SCHEMA],
    [
      "areas/car/status.md" as VaultPath,
      `---\ntype: status\narea: car\nupdated: 2026-11-20\nsummary: Test.\n${extra}---\n\n# Car\n`,
    ],
  ]);
  for (const [name, placement] of Object.entries(views)) {
    // A value with a line break is a whole view file; otherwise it is the placement of a table view.
    files.set(`.lares/views/${name}.view.yaml` as VaultPath, placement.includes("\n") ? placement : view(placement));
  }
  for (const [file, text] of Object.entries(pages)) files.set(`areas/car/pages/${file}` as VaultPath, text);
  return files;
}

const VIEWS = {
  "a-cost": "{ area: car, tab: Costs }",
  "b-cost": "{ area: car, tab: Costs }",
  "c-cost": "{ area: car, tab: Costs }",
  "a-home": "{ area: car }",
  "b-home": "{ area: car }",
  "x-other": "{ area: home }",
  "z-page": "page",
};

const fence = (names: string[], info = "lares-view") => `${FENCE}${info}\n${names.join("\n")}\n${FENCE}`;
const pageIssues = (snapshot: ReturnType<typeof buildSnapshot>) =>
  snapshot.issues.filter((i) => i.code.startsWith("framework.page-"));
const viewNames = (blocks: readonly PageBlock[]) =>
  blocks.map((b) => (b.kind === "views" ? b.views.map((v) => v.name) : b.kind === "text" ? b.label : `<${b.kind}>`));

describe("readPages", () => {
  test("reads valid entries in order and skips what is not a safe file name", () => {
    const { pages, problems } = readPages({
      pages: { Budget: "budget.md", Bad: "../x.md", Other: "notes.txt", Num: 3, "": "a.md", "Q&A": "q-a_1.md" },
    });
    expect(pages).toEqual([
      { key: "Budget", slug: "budget", file: "budget.md" },
      { key: "Q&A", slug: "q-a", file: "q-a_1.md" },
    ]);
    expect(problems).toEqual([]);
  });

  test("Data is reserved and a tab written twice counts at its first place", () => {
    const { pages, problems } = readPages({ pages: { Data: "d.md", Budget: "a.md", budget: "b.md" } });
    expect(pages.map((p) => p.file)).toEqual(["a.md"]);
    expect(problems.map((p) => p.key)).toEqual(["Data", "budget"]);
  });

  test("anything that is not a mapping gives nothing", () => {
    for (const pages of [undefined, null, "a.md", ["a.md"], 3]) {
      expect(readPages({ pages })).toEqual({ pages: [], problems: [] });
    }
    expect(readPages(undefined)).toEqual({ pages: [], problems: [] });
  });

  test("a label of more than 40 characters is skipped, 40 is kept", () => {
    const long = "L".repeat(41);
    const fits = "F".repeat(40);
    const { pages, problems } = readPages({ pages: { [long]: "a.md", [fits]: "b.md", [`${"é".repeat(40)}`]: "c.md" } });
    expect(pages.map((p) => p.file)).toEqual(["b.md", "c.md"]);
    expect(problems.map((p) => p.key)).toEqual([long]);
    expect(problems[0]?.message).toContain("at most 40");
  });

  test("labels that share one address name both tabs, and the first keeps the page", () => {
    const { pages, problems } = readPages({ pages: { "Car costs": "a.md", "Car-costs": "b.md" } });
    expect(pages.map((p) => [p.key, p.file])).toEqual([["Car costs", "a.md"]]);
    expect(problems.map((p) => p.message)).toEqual([
      'Tabs "Car costs" and "Car-costs" share one address (car-costs): the page of "Car costs" is used',
    ]);
  });

  test("a file two tabs name stays with the first, in any letter case", () => {
    const { pages, problems } = readPages({ pages: { A: "Same.md", B: "same.md", C: "other.md" } });
    expect(pages.map((p) => p.key)).toEqual(["A", "C"]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ key: "B" });
    expect(problems[0]?.message).toContain('Tabs "A" and "B" name the same file');
  });
});

describe("readPageFile", () => {
  const PATH = "areas/car/pages/costs.md";

  test("gives the body of plain Markdown and of a closed frontmatter mapping, with the body's first line", () => {
    expect(readPageFile(PATH, "# Costs\n\ntext")).toEqual({ ok: true, body: "# Costs\n\ntext", bodyStartLine: 1 });
    expect(readPageFile(PATH, "---\ntitle: Costs\nprivate: false\n---\nbody")).toEqual({
      ok: true,
      body: "body",
      bodyStartLine: 5,
    });
    expect(readPageFile(PATH, "---\n---\nbody")).toMatchObject({ ok: true, body: "body" });
    expect(readPageFile(PATH, "Intro\n\n---\n\nafter")).toMatchObject({ ok: true });
  });

  test("refuses what context and search withhold, whatever the case or the BOM", () => {
    for (const front of [
      "private: true",
      "private: yes",
      "Private: 1",
      "private: restricted",
      "audience: me",
      "audience: team",
      "processing: local",
      "Processing: restricted",
    ]) {
      expect(readPageFile(PATH, `---\n${front}\n---\nbody`)).toEqual({ ok: false });
      expect(readPageFile(PATH, `\uFEFF---\n${front}\n---\nbody`)).toEqual({ ok: false });
    }
    expect(readPageFile(PATH, "---\naudience: shareable\nprocessing: standard\n---\nbody")).toMatchObject({ ok: true });
  });

  test("refuses frontmatter that cannot be read: invalid, never closed, not a mapping, a repeated key", () => {
    for (const text of [
      "---\nprivate: [true\n---\nbody",
      "---\nprivate: true\nbody never closed",
      "---\n- private\n---\nbody",
      "---\nprivate: false\nprivate: true\n---\nbody",
      "---\n: :\n---\nbody",
    ]) {
      expect(readPageFile(PATH, text)).toEqual({ ok: false });
    }
  });

  test("refuses a first line that only looks like the edge of frontmatter", () => {
    expect(readPageFile(PATH, "--- \nprivate: true\n---\nbody")).toEqual({ ok: false });
    expect(readPageFile(PATH, "\n\n---\nprivate: true\n---\nbody")).toEqual({ ok: false });
  });

  test("refuses a path that is not a page, or is hidden by the context rules", () => {
    for (const path of [
      "areas/car/pages/AGENTS.md",
      "areas/car/pages/claude.md",
      "areas/private/pages/costs.md",
      "areas/restricted/pages/costs.md",
      "areas/local-only/pages/costs.md",
      "private/areas/car/pages/costs.md",
      "areas/car/pages/costs.txt",
      "areas/car/pages/sub/costs.md",
      "areas/car/pages/../status.md",
      "areas/car/status.md",
      "areas/Car/pages/costs.md",
      "areas//pages/costs.md",
      "areas/car/pages/.hidden.md",
      "areas/car/pages/costs.md/",
    ]) {
      expect(readPageFile(path, "plain text")).toEqual({ ok: false });
    }
  });
});

describe("parsePageBody", () => {
  test("splits text and fences, with the columns and the views of each", () => {
    const body = `# T\n\nIntro\n\n${fence(["a-home", "b-home"], "lares-view 1")}\n\nMore`;
    const { segments, problems } = parsePageBody(body);
    expect(problems).toEqual([]);
    expect(segments.map((s) => s.kind)).toEqual(["text", "views", "text"]);
    expect(segments[1]).toMatchObject({
      kind: "views",
      columns: 1,
      refs: [
        { name: "a-home", line: 6 },
        { name: "b-home", line: 7 },
      ],
    });
  });

  test("no number is the area page's own grid (auto), and `2` is two side by side", () => {
    const [a, b] = parsePageBody(`${fence(["a"])}\n${fence(["b"], "lares-view 2")}`).segments;
    expect([a, b].map((s) => (s?.kind === "views" ? s.columns : 0))).toEqual(["auto", 2]);
  });

  test("a bad column count, a bad name, a third name and an empty block are reported and skipped", () => {
    const { segments, problems } = parsePageBody(
      `${fence(["a", "b", "c"], "lares-view 3")}\n${fence(["Bad Name", "a"])}\n${fence([""])}`,
    );
    expect(segments.flatMap((s) => (s.kind === "views" ? [s.refs.map((r) => r.name)] : []))).toEqual([
      ["a", "b"],
      ["a"],
      [],
    ]);
    expect(problems.map((p) => p.line)).toEqual([1, 4, 7, 10]);
  });

  test("a lares-view example inside a longer or another fence is text, not a fence", () => {
    const body = [
      "````markdown",
      "```lares-view",
      "a-home",
      "```",
      "````",
      "",
      "~~~lares-view",
      "a-home",
      "~~~",
      "",
      "```text",
      "~~~lares-view",
      "```",
    ].join("\n");
    const { segments, problems } = parsePageBody(body);
    expect(problems).toEqual([]);
    expect(segments.map((s) => s.kind)).toEqual(["text", "views", "text"]);
    // The tilde fence at the top level is a real fence; only the nested examples stayed text.
    expect(segments[0]).toMatchObject({ kind: "text", line: 1 });
    expect(segments[2]).toMatchObject({ kind: "text" });
  });

  test("a fence closes only on a line of the same mark that is at least as long", () => {
    const body = ["````lares-view", "a-home", "```", "b-home", "````", "after"].join("\n");
    const { segments, problems } = parsePageBody(body);
    // The shorter "```" inside is a line of the block, not its end: it names no view, "b-home" is the second one.
    expect(segments[0]?.kind === "views" ? segments[0].refs.map((r) => r.name) : []).toEqual(["a-home", "b-home"]);
    expect(problems.map((p) => p.line)).toEqual([3]);
    expect(segments[1]).toMatchObject({ kind: "text", text: "after" });
  });

  test("a lares-view fence that never closes stays text, together with the rest of the page", () => {
    const { segments, problems } = parsePageBody("Intro\n\n```lares-view\na-home\n\nstill text");
    expect(segments).toHaveLength(1);
    expect(segments[0]).toMatchObject({ kind: "text" });
    expect(problems).toHaveLength(1);
    expect(problems[0]?.line).toBe(3);
  });

  test("an info word that only starts like the fence is ordinary code", () => {
    const { segments } = parsePageBody("```lares-views\na-home\n```");
    expect(segments.map((s) => s.kind)).toEqual(["text"]);
  });

  test("tolerates CRLF and a text without fences", () => {
    expect(parsePageBody("a\r\nb").segments).toEqual([{ kind: "text", text: "a\nb", line: 1 }]);
    expect(parsePageBody("").segments).toEqual([{ kind: "text", text: "", line: 1 }]);
  });
});

describe("sectionLabel", () => {
  test("is the first heading, without marks, ignoring headings inside code", () => {
    expect(sectionLabel("```\n# Not this\n```\n\n## The **budget** [plan](x.md) ##\n# Later")).toBe("The budget plan");
    expect(sectionLabel("just text")).toBe("Notes");
    expect(sectionLabel("")).toBe("Notes");
  });
});

describe("composePage", () => {
  const tab = (extra = "", pages: Record<string, string> = {}, views: Record<string, string> = VIEWS) => {
    const snapshot = buildSnapshot(vault(views, extra, pages));
    return { snapshot, tabs: areaTabs(snapshot, "car") };
  };
  const costs = () => tab().tabs.find((t) => t.slug === "costs")?.views ?? [];

  test("keeps text and fences in the written order, then appends the unreferenced views in tab order", () => {
    const body = `## Intro\n\ntext\n\n${fence(["c-cost"])}\n\n## After\n\n${fence(["a-cost"], "lares-view 1")}`;
    const blocks = composePage(body, costs());
    expect(viewNames(blocks)).toEqual(["Intro", ["c-cost"], "After", ["a-cost"], ["b-cost"]]);
    expect(blocks.map((b) => (b.kind === "views" ? b.columns : 0))).toEqual([0, "auto", 0, 1, "auto"]);
  });

  test("the appended views follow view_order", () => {
    const { tabs } = tab("view_order:\n  Costs: [c-cost, b-cost]\n");
    const blocks = composePage(fence(["a-cost"]), tabs.find((t) => t.slug === "costs")?.views ?? []);
    expect(viewNames(blocks)).toEqual([["a-cost"], ["c-cost", "b-cost"]]);
  });

  test("a view is shown once, at its first place, and a broken name shows nothing", () => {
    const blocks = composePage(
      `${fence(["a-cost", "x-other"])}\n${fence(["a-cost", "b-cost"])}\n${fence(["nope"])}\n${fence(["z-page"])}`,
      costs(),
    );
    expect(viewNames(blocks)).toEqual([["a-cost"], ["b-cost"], ["c-cost"]]);
  });

  test("a page with no fence and no text still shows every view", () => {
    expect(viewNames(composePage("", costs()))).toEqual([["a-cost", "b-cost", "c-cost"]]);
  });

  test("a page without views is text only", () => {
    expect(viewNames(composePage("# Only text\n", []))).toEqual(["Only text"]);
  });
});

describe("areaTabs with pages", () => {
  test("without pages the tabs are exactly as before", () => {
    const snapshot = buildSnapshot(vault(VIEWS, ""));
    const tabs = areaTabs(snapshot, "car");
    expect(tabs.map((t) => t.slug)).toEqual(["overview", "costs"]);
    expect(tabs.some((t) => t.page !== undefined)).toBe(false);
    expect(pageIssues(snapshot)).toEqual([]);
  });

  test("a page on Overview and on a views tab is attached only when its file exists", () => {
    const snapshot = buildSnapshot(
      vault(VIEWS, "pages:\n  overview: home.md\n  Costs: costs.md\n", { "home.md": "# Home\n" }),
    );
    const tabs = areaTabs(snapshot, "car");
    expect(tabs.map((t) => [t.slug, t.page?.path])).toEqual([
      ["overview", "areas/car/pages/home.md"],
      ["costs", undefined],
    ]);
    expect(pageIssues(snapshot).map((i) => i.code)).toEqual(["framework.page-missing"]);
  });

  test("a text-only tab exists with no views, after the tabs the views name and before Data", () => {
    const snapshot = buildSnapshot(vault(VIEWS, "pages:\n  Budget: budget.md\n", { "budget.md": "Plain text\n" }));
    const tabs = areaTabs(snapshot, "car");
    expect(tabs.map((t) => t.slug)).toEqual(["overview", "costs", "budget"]);
    expect(tabs[2]).toMatchObject({ kind: "views", views: [], page: { file: "budget.md" } });
    expect(pageIssues(snapshot)).toEqual([]);
  });

  test("tabs: places a text-only tab where it is declared", () => {
    const snapshot = buildSnapshot(
      vault(VIEWS, "tabs: [Budget, Overview, Costs]\npages: { Budget: budget.md }\n", { "budget.md": "x" }),
    );
    expect(areaTabs(snapshot, "car").map((t) => t.slug)).toEqual(["budget", "overview", "costs"]);
  });

  test("Data is reserved: no page, and a warning", () => {
    const files = vault(VIEWS, "pages: { Data: data.md }\n", { "data.md": "x" });
    files.set("areas/car/data/rows.csv" as VaultPath, "id\n1\n");
    const snapshot = buildSnapshot(files);
    expect(areaTabs(snapshot, "car").every((t) => t.page === undefined)).toBe(true);
    expect(pageIssues(snapshot).map((i) => [i.code, i.severity, i.field])).toEqual([
      ["framework.page-invalid", "warning", "pages.Data"],
    ]);
  });

  test("a text-only tab whose file is missing stays, empty, with a warning and no page", () => {
    const snapshot = buildSnapshot(vault(VIEWS, "pages:\n  Budget: budget.md\n"));
    const tabs = areaTabs(snapshot, "car");
    expect(tabs.map((t) => t.slug)).toEqual(["overview", "costs", "budget"]);
    expect(tabs[2]).toMatchObject({ kind: "views", views: [] });
    expect(tabs[2]?.page).toBeUndefined();
    expect(pageIssues(snapshot).map((i) => [i.code, i.severity, i.path, i.field])).toEqual([
      ["framework.page-missing", "warning", "areas/car/status.md", "pages.Budget"],
    ]);
  });

  test("a text-only tab whose file is withheld stays with its page entry, and the doctor says so generically", () => {
    const snapshot = buildSnapshot(
      vault(VIEWS, "pages:\n  Budget: budget.md\n", { "budget.md": "---\nprivate: true\n---\nWords\n" }),
    );
    const tab = areaTabs(snapshot, "car").find((t) => t.slug === "budget");
    expect(tab?.views).toEqual([]);
    expect(pageIssues(snapshot).map((i) => i.code)).toEqual(["framework.page-withheld"]);
  });

  test("a longer label, a shared address and a shared file are warned about on the status note", () => {
    const long = "T".repeat(41);
    const files = vault(
      VIEWS,
      `tabs: [Car costs]\npages:\n  Car costs: a.md\n  Car-costs: b.md\n  ${long}: c.md\n  Costs: shared.md\n  Other: SHARED.md\n`,
      { "a.md": "x", "b.md": "x", "c.md": "x", "shared.md": "x" },
    );
    const snapshot = buildSnapshot(files);
    const messages = pageIssues(snapshot).map((i) => [i.code, i.path, i.message]);
    expect(messages.map((m) => m[0])).toEqual([
      "framework.page-invalid",
      "framework.page-invalid",
      "framework.page-invalid",
    ]);
    expect(messages.every((m) => m[1] === "areas/car/status.md")).toBe(true);
    expect(messages[0]?.[2]).toContain('Tabs "Car costs" and "Car-costs" share one address');
    expect(messages[1]?.[2]).toContain("at most 40");
    expect(messages[2]?.[2]).toContain('Tabs "Costs" and "Other" name the same file');
  });

  test("the legacy tab layout is intact when a status note has a page for another tab", () => {
    const snapshot = buildSnapshot(vault(VIEWS, "pages: { Costs: costs.md }\n", { "costs.md": "# C\n" }));
    const tabs = areaTabs(snapshot, "car");
    expect(tabs[0]?.views.map((v) => v.name)).toEqual(["a-home", "b-home"]);
    expect(tabs[1]?.views.map((v) => v.name)).toEqual(["a-cost", "b-cost", "c-cost"]);
  });
});

describe("doctor warnings for pages", () => {
  const issuesOf = (page: string, extra = "pages: { Costs: costs.md }\n"): (string | number | undefined)[][] =>
    pageIssues(buildSnapshot(vault(VIEWS, extra, { "costs.md": page }))).map((i) => [i.code, i.path, i.line]);

  test("a clean page has none, and every issue is a warning", () => {
    expect(issuesOf(`# Costs\n\n${fence(["a-cost", "b-cost"])}\n`)).toEqual([]);
    const snapshot = buildSnapshot(vault(VIEWS, "pages: { Costs: costs.md }\n", { "costs.md": fence(["nope"]) }));
    expect(snapshot.issues.filter((i) => i.severity === "error")).toEqual([]);
  });

  test("unknown, misplaced and repeated views are reported on their line of the file", () => {
    const page = `${fence(["nope", "x-other"])}\n${fence(["z-page", "a-cost"])}\n${fence(["a-cost"])}\n`;
    expect(issuesOf(page)).toEqual([
      ["framework.page-view-unknown", "areas/car/pages/costs.md", 2],
      ["framework.page-view-misplaced", "areas/car/pages/costs.md", 3],
      ["framework.page-view-misplaced", "areas/car/pages/costs.md", 6],
      ["framework.page-view-duplicate", "areas/car/pages/costs.md", 10],
    ]);
  });

  test("lines count from the file start when the page has frontmatter", () => {
    const page = `---\ntitle: Costs\n---\n\n${fence(["nope"])}\n`;
    expect(issuesOf(page)).toEqual([["framework.page-view-unknown", "areas/car/pages/costs.md", 6]]);
  });

  test("a block that cannot be used as written is reported", () => {
    expect(issuesOf("```lares-view\na-cost\n")).toEqual([
      ["framework.page-block-invalid", "areas/car/pages/costs.md", 1],
    ]);
    expect(issuesOf(`${fence(["a-cost"], "lares-view 7")}`).map((i) => i[0])).toEqual(["framework.page-block-invalid"]);
  });

  describe("a page the dashboard does not show", () => {
    const SECRET = "secret-view-name";
    const warned = (page: string, extra = "pages: { Costs: costs.md }\n") => {
      const snapshot = buildSnapshot(vault(VIEWS, extra, { "costs.md": page }));
      return pageIssues(snapshot);
    };
    const body = `\n# Hidden heading\n\n${fence([SECRET, "nope"], "lares-view 9")}\n${fence(["a-cost"])}\n${fence(["a-cost"])}\n`;

    test("gets one generic warning on the status note, with nothing from the page", () => {
      const pages = [
        `---\nprivate: true\nsecretfield: leaked\n---${body}`,
        `---\naudience: me\n---${body}`,
        `---\nprocessing: restricted\n---${body}`,
        `---\nprivate: [true\nsecretfield: leaked\n---${body}`,
        `---\nprivate: true\nsecretfield: leaked${body}`,
        `--- \nprivate: true\nsecretfield: leaked\n---${body}`,
      ];
      for (const page of pages) {
        const issues = warned(page);
        expect(issues).toHaveLength(1);
        expect(issues[0]).toMatchObject({
          code: "framework.page-withheld",
          severity: "warning",
          path: "areas/car/status.md",
          field: "pages.Costs",
        });
        const text = JSON.stringify(issues);
        for (const leak of [SECRET, "secretfield", "leaked", "Hidden heading", "nope", "costs.md", "lares-view"]) {
          expect(text).not.toContain(leak);
        }
      }
    });

    test("a page in a hidden folder or named like an agent file is not read either", () => {
      const files = vault(VIEWS, "pages: { Costs: AGENTS.md }\n", { "AGENTS.md": body });
      files.set(
        "areas/private/status.md" as VaultPath,
        "---\ntype: status\narea: private\nupdated: 2026-11-20\nsummary: T.\npages: { Costs: costs.md }\n---\n",
      );
      files.set("areas/private/pages/costs.md" as VaultPath, body);
      const issues = pageIssues(buildSnapshot(files));
      expect(issues.map((i) => [i.code, i.path as string])).toEqual([
        ["framework.page-withheld", "areas/car/status.md"],
        ["framework.page-withheld", "areas/private/status.md"],
      ]);
      expect(JSON.stringify(issues)).not.toContain(SECRET);
    });

    test("a readable page next to it is still checked", () => {
      const files = vault(VIEWS, "pages: { Costs: costs.md, Overview: home.md }\n", {
        "costs.md": `---\nprivate: true\n---${body}`,
        "home.md": fence(["nope"]),
      });
      expect(pageIssues(buildSnapshot(files)).map((i) => i.code)).toEqual([
        "framework.page-withheld",
        "framework.page-view-unknown",
      ]);
    });
  });

  test("a label that opens the tab of another label is warned about", () => {
    const snapshot = buildSnapshot(vault(VIEWS, "tabs: [Car costs]\npages: { Car-costs: a.md }\n", { "a.md": "x" }));
    expect(pageIssues(snapshot).map((i) => [i.code, i.message])).toEqual([
      [
        "framework.page-invalid",
        'Tab "Car-costs" opens the same tab as "Car costs" (address car-costs): the page is used there',
      ],
    ]);
    // Only letter case apart: the same tab by the owner's own rule, no warning.
    expect(
      pageIssues(buildSnapshot(vault(VIEWS, "tabs: [Budget]\npages: { budget: a.md }\n", { "a.md": "x" }))),
    ).toEqual([]);
  });

  test("a view named from the page of another tab is misplaced there", () => {
    expect(issuesOf(fence(["a-home"])).map((i) => i[0])).toEqual(["framework.page-view-misplaced"]);
    expect(issuesOf(fence(["a-home"]), "pages: { Overview: costs.md }\n")).toEqual([]);
  });

  test("a missing file names the status note and the tab", () => {
    const snapshot = buildSnapshot(vault(VIEWS, "pages: { Costs: gone.md }\n"));
    const [only] = pageIssues(snapshot);
    expect(pageIssues(snapshot)).toHaveLength(1);
    expect(only).toMatchObject({
      code: "framework.page-missing",
      path: "areas/car/status.md",
      field: "pages.Costs",
      severity: "warning",
    });
  });

  test("a file name that is not safe is the status schema's error, not a page", () => {
    const snapshot = buildSnapshot(vault(VIEWS, 'pages: { Costs: "../costs.md", Other: notes.txt }\n'));
    expect(pageIssues(snapshot)).toEqual([]);
    const errors = snapshot.issues.filter((i) => i.severity === "error" && i.path === "areas/car/status.md");
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.every((i) => i.code === "note.schema-violation" && i.field === "pages")).toBe(true);
    expect(areaTabs(snapshot, "car").every((t) => t.page === undefined)).toBe(true);
  });

  test("a page that is a typed note is validated as one", () => {
    const files = vault(VIEWS, "pages: { Costs: costs.md }\n", { "costs.md": "---\ntype: nothing\n---\n# C\n" });
    const snapshot = buildSnapshot(files);
    expect(snapshot.issues.some((i) => i.code === "note.unknown-type" && i.path === "areas/car/pages/costs.md")).toBe(
      true,
    );
  });
});

describe("page layout (v0.6.0): lares-columns and lares-card", () => {
  const STAT = (placement: string) =>
    `title: Fill-ups\nplacement: ${placement}\nsource:\n  notes: { type: status }\nstat:\n  tiles:\n    - { label: Notes, aggregate: count }\n`;
  const LAYOUT_VIEWS = {
    ...VIEWS,
    "s-cost": STAT("{ area: car, tab: Costs }"),
    "s-other": STAT("{ area: home }"),
  };
  const costsOf = () =>
    areaTabs(buildSnapshot(vault(LAYOUT_VIEWS, "")), "car").find((t) => t.slug === "costs")?.views ?? [];
  const COLS = "````";
  const columns = (info: string, first: string, second: string) => `${COLS}${info}\n${first}\n:::\n${second}\n${COLS}`;
  const issuesOf = (page: string) =>
    pageIssues(buildSnapshot(vault(LAYOUT_VIEWS, "pages: { Costs: costs.md }\n", { "costs.md": page }))).map((i) => [
      i.code,
      i.line,
    ]);

  test("a legacy page reads exactly as before: no new block kind appears", () => {
    const body = `## Intro\n\n${fence(["s-cost", "a-cost"])}\n\nText`;
    const blocks = composePage(body, costsOf());
    expect(blocks.map((b) => b.kind)).toEqual(["text", "views", "text", "views"]);
    expect(blocks[1]).toMatchObject({ kind: "views", columns: "auto" });
  });

  test("two columns hold text, a lares-view block and a card, in reading order", () => {
    const body = columns(
      "lares-columns 1:2",
      `## Fuel\n\nNotes on fuel.\n\n${fence(["a-cost"], "lares-view 1")}`,
      `${fence(["s-cost", "b-cost"], "lares-card")}\n\nAfter the card.`,
    );
    const { problems } = parsePageBody(body);
    expect(problems).toEqual([]);
    const blocks = composePage(body, costsOf());
    expect(viewNames(blocks)).toEqual(["<columns>", ["c-cost"]]);
    const [layout] = blocks;
    if (layout?.kind !== "columns") throw new Error("expected columns");
    expect(layout.ratio).toBe("1:2");
    expect(viewNames(layout.columns[0])).toEqual(["Fuel", ["a-cost"]]);
    expect(viewNames(layout.columns[1])).toEqual(["<card>", "Notes"]);
    expect(layout.columns[1][0]).toMatchObject({ kind: "card", stat: { name: "s-cost" }, table: { name: "b-cost" } });
  });

  test("the widths default to equal, and other widths are warned about and ignored", () => {
    const parse = (info: string) => parsePageBody(columns(info, "a", "b"));
    expect(parse("lares-columns").segments[0]).toMatchObject({ kind: "columns", ratio: "1:1" });
    expect(parse("lares-columns 2:1").segments[0]).toMatchObject({ kind: "columns", ratio: "2:1" });
    const bad = parse("lares-columns 3:1");
    expect(bad.segments[0]).toMatchObject({ kind: "columns", ratio: "1:1" });
    expect(bad.problems.map((p) => p.line)).toEqual([1]);
  });

  test("a ::: inside fenced code is not the break, and a later ::: stays text", () => {
    const body = [`${COLS}lares-columns`, "```text", ":::", "```", "left", ":::", "right", ":::", "more", COLS].join(
      "\n",
    );
    const [layout] = parsePageBody(body).segments;
    if (layout?.kind !== "columns") throw new Error("expected columns");
    expect(layout.parts[0].map((s) => (s.kind === "text" ? s.text : s.kind))).toEqual(["```text\n:::\n```\nleft"]);
    expect(layout.parts[1].map((s) => (s.kind === "text" ? s.text : s.kind))).toEqual(["right\n:::\nmore"]);
  });

  test("columns without a break are one column, with a warning, and lose no view", () => {
    const body = `${COLS}lares-columns\n${fence(["a-cost"])}\n${COLS}`;
    const { segments, problems } = parsePageBody(body);
    expect(problems.map((p) => p.line)).toEqual([1]);
    expect(segments[0]).toMatchObject({ kind: "columns", parts: [[{ kind: "views" }], []] });
    expect(composePage(body, costsOf()).flatMap((b) => (b.kind === "columns" ? viewNames(b.columns[0]) : []))).toEqual([
      ["a-cost"],
    ]);
  });

  test("columns do not nest: an inner lares-columns is text, and its views follow after the page", () => {
    const inner = `${COLS}lares-columns\n${fence(["a-cost"])}\n:::\nx\n${COLS}`;
    const body = `\`\`\`\`\`lares-columns\n${inner}\n:::\nright\n\`\`\`\`\``;
    const { segments, problems } = parsePageBody(body);
    expect(problems).toHaveLength(1);
    expect(problems[0]?.message).toContain("cannot hold another one");
    const [layout] = segments;
    if (layout?.kind !== "columns") throw new Error("expected columns");
    expect(layout.parts[0].map((s) => s.kind)).toEqual(["text"]);
    const blocks = composePage(body, costsOf());
    expect(blocks.at(-1)).toMatchObject({ kind: "views", columns: "auto" });
    expect(viewNames(blocks).at(-1)).toContain("a-cost");
  });

  test("an outer fence no longer than the inner ones is warned about, with a hint, and stays safe", () => {
    const body = `${FENCE}lares-columns\n${fence(["a-cost"])}\n:::\nright\n${FENCE}`;
    const { problems } = parsePageBody(body);
    expect(problems.some((p) => p.message.includes("give the outer fence more marks"))).toBe(true);
    // Every view is still shown somewhere.
    const shown = composePage(body, costsOf()).flatMap(function names(b): string[] {
      if (b.kind === "views") return b.views.map((v) => v.name);
      if (b.kind === "card") return [b.stat.name, b.table.name];
      if (b.kind === "columns") return [...b.columns[0], ...b.columns[1]].flatMap(names);
      return [];
    });
    expect(shown.toSorted()).toEqual(["a-cost", "b-cost", "c-cost", "s-cost"]);
  });

  test("a card of the wrong kinds, of one view or with a broken name shows what it found as plain views", () => {
    const wrong = composePage(fence(["a-cost", "s-cost"], "lares-card"), costsOf());
    expect(wrong[0]).toMatchObject({ kind: "views", columns: "auto" });
    expect(viewNames(wrong)[0]).toEqual(["a-cost", "s-cost"]);
    const one = composePage(fence(["s-cost"], "lares-card"), costsOf());
    expect(viewNames(one)[0]).toEqual(["s-cost"]);
    const broken = composePage(fence(["s-other", "b-cost"], "lares-card"), costsOf());
    expect(viewNames(broken)[0]).toEqual(["b-cost"]);
    expect(viewNames(broken).at(-1)).toEqual(["a-cost", "c-cost", "s-cost"]);
  });

  test("a card is placed once: a repeat elsewhere is a duplicate", () => {
    const body = `${fence(["s-cost", "b-cost"], "lares-card")}\n${fence(["b-cost"])}`;
    expect(viewNames(composePage(body, costsOf()))).toEqual(["<card>", ["a-cost", "c-cost"]]);
  });

  test("explicit lares-view 2 keeps a stat beside a table", () => {
    const blocks = composePage(fence(["s-cost", "a-cost"], "lares-view 2"), costsOf());
    expect(blocks[0]).toMatchObject({ kind: "views", columns: 2 });
  });

  test("doctor reports layout problems on their line of the file, as warnings", () => {
    expect(issuesOf(columns("lares-columns", fence(["s-cost", "a-cost"], "lares-card"), "x"))).toEqual([]);
    const page = [
      columns("lares-columns 5:1", fence(["a-cost", "s-cost"], "lares-card"), fence(["nope", "x-other"], "lares-card")),
      fence(["s-cost", "b-cost", "c-cost"], "lares-card extra"),
      `${COLS}lares-columns\nno break\n${COLS}`,
    ].join("\n");
    expect(issuesOf(page)).toEqual([
      ["framework.page-block-invalid", 1], // widths 5:1
      ["framework.page-block-invalid", 12], // a card takes no options
      ["framework.page-block-invalid", 15], // a third name in a card
      ["framework.page-block-invalid", 17], // no ::: break
      ["framework.page-block-invalid", 2], // a table then a stat: plain views
      ["framework.page-view-unknown", 8],
      ["framework.page-view-misplaced", 9],
      ["framework.page-view-duplicate", 13], // s-cost is already placed by the first card
    ]);
    const snapshot = buildSnapshot(vault(LAYOUT_VIEWS, "pages: { Costs: costs.md }\n", { "costs.md": page }));
    expect(pageIssues(snapshot).every((i) => i.severity === "warning")).toBe(true);
  });

  test("a withheld page is never read for layout blocks either", () => {
    const page = `---\nprivate: true\n---\n${columns("lares-columns 9:9", fence(["nope"], "lares-card"), "")}`;
    expect(issuesOf(page)).toEqual([["framework.page-withheld", undefined]]);
  });
});
