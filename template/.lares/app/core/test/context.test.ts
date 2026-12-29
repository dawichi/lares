import { describe, expect, test } from "bun:test";
import { buildSnapshot, contextEntries, findContext, unreadableDatasets, vaultPath } from "../src/index.ts";

function vault(files: Record<string, string>) {
  const map = new Map(Object.entries(files).map(([path, text]) => [vaultPath(path), text]));
  return contextEntries(buildSnapshot(map), map);
}

const where = (hits: ReturnType<typeof findContext>) => hits.map((h) => `${h.path}:${h.line}`);

const registry = (schema: string, header: string, ...rows: string[]) =>
  [
    "---",
    "type: registry",
    `schema: ${schema}`,
    "---",
    "",
    header,
    header.replace(/[^|]+/g, " --- "),
    ...rows,
    "",
  ].join("\n");

const SCHEMAS = {
  ".lares/schemas/registries/loops.schema.json": '{"type":"object"}',
  ".lares/schemas/datasets/jobs.resource.json": JSON.stringify({
    name: "jobs",
    path: "areas/car/data/jobs.csv",
    schema: {
      fields: [
        { name: "id", type: "string" },
        { name: "cost", type: "number" },
        { name: "what", type: "string" },
        { name: "private", type: "boolean" },
      ],
      primaryKey: "id",
    },
  }),
};

test("search bridges topics across files, citing physical lines and omitting private material", () => {
  const entries = vault({
    "areas/car/status.md": "# Car\nReview motor cover.",
    "knowledge/car.md": "---\naudience: shareable\n---\n# Notes\nMotor cover · revisión",
    "private/car.md": "Motor cover",
    "knowledge/hidden.md": "---\naudience: private\n---\nMotor cover",
    "sources/_drop/log.md": "Motor cover",
    "AGENTS.md": "Motor cover",
  });
  expect(where(findContext(entries, "cover motor"))).toEqual(["areas/car/status.md:2", "knowledge/car.md:5"]);
  expect(findContext(entries, "REVISION")[0]?.line).toBe(5);
  expect(findContext(entries, "missing")).toEqual([]);
});

describe("privacy", () => {
  test("private paths and frontmatter are omitted, and unreadable frontmatter counts as private", () => {
    const hidden = {
      "areas/x/Private/a.md": "needle",
      "areas/x/restricted/a.md": "needle",
      "local-only/a.md": "needle",
      "areas/x/CLAUDE.md": "needle",
      "derived/a.md": "needle",
      "a.md": "---\nprivate: true\n---\nneedle",
      "b.md": "---\nprivate: yes\n---\nneedle",
      "c.md": "---\nPrivate: true\n---\nneedle",
      "d.md": "---\nprocessing: local\n---\nneedle",
      "e.md": "---\nsummary: needle\naudience:\n---\n",
      "f.md": "---\nprivate: [unclosed\n---\nneedle",
      "g.md": "---\nprivate: true\nneedle",
    };
    expect(findContext(vault(hidden), "needle")).toEqual([]);
    expect(findContext(vault({ "ok.md": "---\nprivate: false\n---\nneedle" }), "needle")).toHaveLength(1);
  });

  test("registry and dataset rows marked private are omitted, and so is a private registry", () => {
    const entries = vault({
      ...SCHEMAS,
      "loops.md": registry(
        "loops",
        "| id | title | private |",
        "| L-001 | needle open | false |",
        "| L-002 | needle hidden | true |",
      ),
      "areas/car/data/jobs.csv":
        "id,cost,what,private\nJ-1,10,needle open,false\nJ-2,10,needle hidden,true\nJ-3,x,needle broken,true\n",
    });
    expect(where(findContext(entries, "needle"))).toEqual(["loops.md:8", "areas/car/data/jobs.csv:2"]);
    const marked = vault({
      ...SCHEMAS,
      "loops.md": registry("loops", "| id | title |", "| L-001 | needle |").replace(
        "schema: loops",
        "schema: loops\nprivate: true",
      ),
    });
    expect(findContext(marked, "needle")).toEqual([]);
  });

  test("aliases from private notes and rows do not widen a search", () => {
    const entries = vault({
      "about/secret.md": "---\nprivate: true\naliases: [Nightjar]\n---\n# Sam Ortega\n",
      "about/people.md": "| Name | Aliases | private |\n|---|---|---|\n| Ines Duarte | Wren | true |\n",
      "notes.md": "Lunch with Sam Ortega and Ines Duarte.",
    });
    expect(findContext(entries, "Nightjar")).toEqual([]);
    expect(findContext(entries, "Wren")).toEqual([]);
    expect(findContext(entries, "Ines").map((h) => h.path)).toEqual([vaultPath("notes.md")]);
  });
});

describe("matching", () => {
  test("folds case, diacritics, width and special letters on both sides", () => {
    const entries = vault({ "a.md": "Zoë Nuñez met Søren on Straße 5, Łódź: ﬁnal ΟΔΟΣ." });
    for (const query of ["zoe nunez", "ZOË", "soren", "strasse", "lodz", "final", "οδος", "οδοσ", "Zoe\u200b"])
      expect(findContext(entries, query)).toHaveLength(1);
  });

  test("ignores punctuation around words and possessives, and keeps IDs exact", () => {
    const entries = vault({ "a.md": "Sam signed for L-001.", "b.md": "See L-0012." });
    expect(where(findContext(entries, "Sam's (L-001)?"))).toEqual(["a.md:1"]);
    expect(where(findContext(entries, "L-001"))).toEqual(["a.md:1"]);
    expect(where(findContext(entries, "L-00"))).toEqual(["a.md:1", "b.md:1"]);
  });

  test("typographic and straight apostrophes are the same", () => {
    const entries = vault({ "a.md": "Lunch with O’Brien." });
    for (const query of ["O'Brien", "o’brien’s"]) expect(findContext(entries, query)).toHaveLength(1);
  });

  test("very short words match the start of a word, not its middle", () => {
    const entries = vault({ "a.md": "A rain day.", "b.md": "Ask about AI tools." });
    expect(where(findContext(entries, "ai"))).toEqual(["b.md:1"]);
  });

  test("odd queries do not throw", () => {
    const entries = vault({ "a.md": "text (with) [brackets] *stars*" });
    for (const query of ["(", "[a-", "*", "\\", "__proto__", "constructor", "x".repeat(10_000)])
      expect(() => findContext(entries, query)).not.toThrow();
  });

  test("a declared alias finds the other names, below the words that were typed", () => {
    const entries = vault({
      "about/samuel.md": "---\naliases:\n  - Sammy\n---\n# Sam Ortega\nShares the flat.",
      "about/people.md": "| Name | Aliases |\n|---|---|\n| Theo Brandt | the landlord, TB |\n",
      "a.md": "Sam Ortega pays the rent.",
      "b.md": "Sammy pays the rent.",
      "c.md": "Theo Brandt called about the fan.",
      "d.md": "A sample of rent figures.",
    });
    expect(where(findContext(entries, "sammy rent"))).toEqual(["b.md:1", "a.md:1"]);
    expect(findContext(entries, "Sam Ortega").map((h) => h.path)).toContain(vaultPath("b.md"));
    expect(findContext(entries, "the landlord fan").map((h) => h.path)).toEqual([vaultPath("c.md")]);
  });
});

describe("ranking and citations", () => {
  test("titles beat summaries, summaries beat prose, and an ID's own row beats mentions of it", () => {
    const entries = vault({
      ...SCHEMAS,
      "areas/a/notes.md": "# Other\nThe boiler was mentioned.",
      "areas/b/status.md": "---\nsummary: Boiler quote pending.\n---\n# Home",
      "knowledge/boiler.md": "# Boiler\nAnnual service.",
      "loops.md": registry("loops", "| id | title |", "| L-001 | Chase the quote |", "| L-002 | Reply after L-001 |"),
    });
    expect(where(findContext(entries, "boiler"))).toEqual([
      "knowledge/boiler.md:2",
      "areas/b/status.md:2",
      "areas/a/notes.md:2",
    ]);
    expect(where(findContext(entries, "L-001"))).toEqual(["loops.md:8", "loops.md:9"]);
    expect(where(findContext(entries, "quote"))).toEqual(["loops.md:8", "areas/b/status.md:2"]);
  });

  test("the order is the same whatever order the files and entries arrive in", () => {
    const files = { "b.md": "same words", "a.md": "same words", "c/status.md": "same words" };
    const forward = vault(files);
    const backward = vault(Object.fromEntries(Object.entries(files).reverse()));
    const expected = ["c/status.md:1", "a.md:1", "b.md:1"];
    expect(where(findContext(forward, "words"))).toEqual(expected);
    expect(where(findContext(backward, "words"))).toEqual(expected);
    expect(where(findContext([...forward].reverse(), "words"))).toEqual(expected);
    // Filtering (as the dashboard's folder filter does) keeps the relative order.
    expect(
      where(
        findContext(
          forward.filter((e) => e.path !== "a.md"),
          "words",
        ),
      ),
    ).toEqual(["c/status.md:1", "b.md:1"]);
    expect(where(findContext(forward, ""))).toEqual(expected);
  });

  test("cites the line with most of the query, preferring text to headings", () => {
    const entries = vault({
      "a.md": "# Garden\n\n## Fence repair\n\nThe fence needs work.\nFence repair quoted by Theo.",
    });
    const [hit] = findContext(entries, "fence repair");
    expect(hit).toMatchObject({ line: 6, excerpt: "Fence repair quoted by Theo." });
    expect(findContext(entries, "garden")[0]).toMatchObject({ line: 5, excerpt: "The fence needs work." });
  });

  test("frontmatter summaries, tags and aliases are searchable at their own lines", () => {
    const entries = vault({
      "a.md": "---\nsummary: >\n  Rented flat.\n  Renewal pending.\ntags:\n  - lease\n---\n# Home\nBody.",
    });
    expect(findContext(entries, "renewal")[0]).toMatchObject({ line: 4, excerpt: "Renewal pending." });
    expect(findContext(entries, "lease")[0]).toMatchObject({ line: 6, excerpt: "lease" });
    expect(findContext(entries, "home")[0]).toMatchObject({ line: 3, excerpt: "Rented flat." });
  });

  test("frontmatter keys that are not searched do not leak into the field above them", () => {
    const entries = vault({ "a.md": "---\nsummary: Fine.\nmy notes: zebra\nconstructor: zebra\n---\nBody." });
    expect(findContext(entries, "zebra")).toEqual([]);
  });

  test("line numbers hold with CRLF, a BOM and multi-line CSV fields, and invalid rows are still found", () => {
    const entries = vault({
      ...SCHEMAS,
      "a.md": "\ufeff---\r\ntitle: Windows\r\n---\r\n\r\nalpha\r\n",
      "areas/car/data/jobs.csv": 'id,cost,what,private\nJ-1,10,"first\nsecond brakes",false\nJ-2,oops,clutch,false\n',
    });
    expect(where(findContext(entries, "alpha"))).toEqual(["a.md:5"]);
    // A record is cited where it starts; the excerpt comes from the line that matched.
    expect(findContext(entries, "brakes")[0]).toMatchObject({
      line: 2,
      excerpt: "second brakes · false",
      title: "jobs",
    });
    expect(where(findContext(entries, "clutch"))).toEqual(["areas/car/data/jobs.csv:4"]);
    expect(where(findContext(entries, "J-2"))).toEqual(["areas/car/data/jobs.csv:4"]);
  });

  test("excerpts are bounded, centered on the match and free of control characters", () => {
    const long = `${"ß ".repeat(200)}needle ${"😀".repeat(200)}`;
    const entries = vault({
      "a.md": `# T\u001b[2J\u202eitle\n${long}`,
      "b.md": "needle\u001b]0;x\u0007 \u009b31m end\u2028fake.md:1\u200b",
    });
    const hits = findContext(entries, "needle");
    expect(hits).toHaveLength(2);
    for (const hit of hits) {
      expect(hit.excerpt).toContain("needle");
      expect(hit.excerpt.length).toBeLessThanOrEqual(222);
      expect(`${hit.title}${hit.excerpt}`).not.toMatch(/[\p{Cc}\u2028\u2029\u202e\u200b]/u);
      expect(hit.excerpt).not.toMatch(/\p{Surrogate}/u);
    }
  });
});

// v0.5.3: an area's `status.md` is the current state and its optional `history.md` says how it got there. Search
// nudges the current state ahead on a tie, and never drops a hit. All data below is fictional.
describe("current status and area history", () => {
  const STATUS = [
    "---",
    "type: status",
    "area: garden",
    "updated: 2026-12-01",
    "summary: The garden plan.",
    "---",
    "# Garden",
    "",
    "Raised cedar beds along the south fence.",
    "",
    "Dated changes: [history.md](history.md).",
    "",
  ].join("\n");
  const HISTORY = [
    "# History",
    "",
    "2026-11-02: Considered ground beds along the south fence.",
    "2026-11-20: Chose raised cedar beds; ground beds dropped.",
    "",
  ].join("\n");
  const garden = (history = HISTORY, historyPath = "areas/garden/history.md") =>
    vault({ "areas/garden/status.md": STATUS, [historyPath]: history });
  const paths = (hits: ReturnType<typeof findContext>): string[] => hits.map((h) => `${h.path}`);

  test("the current state leads a tie, and the dated past is still listed after it", () => {
    const hits = findContext(garden(), "cedar beds");
    expect(paths(hits)).toEqual(["areas/garden/status.md", "areas/garden/history.md"]);
    expect(hits[0]?.score).toBeGreaterThan(hits[1]?.score ?? Number.POSITIVE_INFINITY);
    // The same text under another file name scores exactly the 6 points more that the history note gives up.
    const control = findContext(garden(HISTORY, "areas/garden/log.md"), "cedar beds");
    const plain = control.find((h) => h.path === "areas/garden/log.md")?.score ?? 0;
    expect(plain - (hits[1]?.score ?? 0)).toBe(6);
    expect(control.find((h) => h.path === "areas/garden/status.md")?.score).toBe(hits[0]?.score);
  });

  test("an explicit history question keeps the dated past in the results and the current state beside it", () => {
    // A query that names the history file puts it first.
    expect(paths(findContext(garden(), "history"))).toEqual(["areas/garden/history.md", "areas/garden/status.md"]);
    // The status note links to its history and both match the words, so both are returned, none lost.
    expect(paths(findContext(garden(), "garden history"))).toEqual([
      "areas/garden/history.md",
      "areas/garden/status.md",
    ]);
    // A dated fact exists only in history; a query for it finds it, with its own line.
    expect(where(findContext(garden(), "2026-11-02"))).toEqual(["areas/garden/history.md:3"]);
    expect(paths(findContext(garden(), "ground beds"))).toEqual(["areas/garden/history.md"]);
  });

  test("a clearly better match in history outranks a weak one in the current status", () => {
    const status = STATUS.replace("Dated changes", "Ground beds were discussed. Dated changes");
    const history = HISTORY.replace("# History", "# Ground beds");
    const hits = findContext(
      vault({ "areas/garden/status.md": status, "areas/garden/history.md": history }),
      "ground beds",
    );
    expect(paths(hits)).toEqual(["areas/garden/history.md", "areas/garden/status.md"]);
  });

  test("the nudge only reorders: the same hits come back with and without a history file name", () => {
    const set = (entries: ReturnType<typeof vault>, query: string) =>
      findContext(entries, query)
        .map((h) => `${h.path.replace(/history\.md$|log\.md$/, "X")}:${h.line}`)
        .sort();
    for (const query of ["cedar beds", "beds", "south", "fence", "dropped", "raised cedar", "2026-11-20", "garden"]) {
      expect(set(garden(), query)).toEqual(set(garden(HISTORY, "areas/garden/log.md"), query));
    }
  });

  test("a history hit with only a weak match is kept, never scored away", () => {
    const history = "# Notes\n\nSomething about a pergola was once discussed.\n";
    const hits = findContext(garden(history), "pergola");
    expect(where(hits)).toEqual(["areas/garden/history.md:3"]);
    expect(hits[0]?.score).toBeGreaterThanOrEqual(1);
  });

  test("only an area's own history note is nudged", () => {
    const text = "# Notes\n\nCedar beds along the south fence.\n";
    const entries = vault({
      "areas/garden/status.md": `${STATUS}`,
      "areas/garden/history.md": text,
      "areas/garden/pages/history.md": text,
      "areas/garden/archive/history.md": text,
      "knowledge/history.md": text,
      "history.md": text,
    });
    const scores = new Map<string, number>(findContext(entries, "cedar beds").map((h) => [`${h.path}`, h.score]));
    expect(scores.size).toBe(6);
    const plain = scores.get("knowledge/history.md") ?? 0;
    expect(scores.get("areas/garden/pages/history.md")).toBe(plain);
    expect(scores.get("areas/garden/archive/history.md")).toBe(plain);
    expect(scores.get("history.md")).toBeGreaterThanOrEqual(plain);
    expect(scores.get("areas/garden/history.md")).toBeLessThan(plain);
  });

  test("a registry row is found beside the history note and keeps its own, higher score", () => {
    const entries = vault({
      ...SCHEMAS,
      "areas/garden/status.md": STATUS,
      "areas/garden/history.md": HISTORY,
      "loops.md": registry("loops", "| id | title |", "| L-001 | Cedar beds quote |"),
    });
    const hits = findContext(entries, "cedar beds");
    expect(paths(hits)).toContain("loops.md");
    expect(paths(hits)).toContain("areas/garden/history.md");
    expect(hits.find((h) => h.path === "areas/garden/history.md")?.score).toBeLessThan(
      hits.find((h) => h.path === "loops.md")?.score ?? 0,
    );
  });

  test("the order is stable whatever order the entries arrive in", () => {
    const forward = garden();
    const backward = [...forward].reverse();
    expect(where(findContext(backward, "cedar beds"))).toEqual(where(findContext(forward, "cedar beds")));
  });
});

test("a note whose frontmatter edges are malformed is left out of search: its keys may mark it private", () => {
  const entries = vault({
    "knowledge/open.md": "# Open\nHarbour visit on Friday.",
    "knowledge/space.md": "--- \nprivate: true\n---\nHarbour visit, private.",
    "knowledge/blank.md": "\n---\nprivate: true\n---\nHarbour visit, private.",
    "knowledge/closing.md": "---\nprivate: true\n--- \nHarbour visit, private.",
  });
  expect(where(findContext(entries, "harbour visit"))).toEqual(["knowledge/open.md:2"]);
});

describe("datasets with a header that does not match their schema", () => {
  const JOBS = { ...SCHEMAS, "areas/car/data/jobs.csv": "id,cost,what,private\nJ-1,5,brake pads needle,false\n" };
  const mismatch = (csv: string, path = "areas/car/data/jobs.csv") => ({ ...JOBS, [path]: csv });
  const snapshotOf = (files: Record<string, string>) =>
    buildSnapshot(new Map(Object.entries(files).map(([path, text]) => [vaultPath(path), text])));

  test("are named, with a stable reason, and a readable dataset is not", () => {
    expect(unreadableDatasets(snapshotOf(JOBS))).toEqual([]);
    const bad = snapshotOf(mismatch("id,cost,whatt,private\nJ-1,5,brake pads needle,false\n"));
    expect(unreadableDatasets(bad)).toEqual([
      { path: vaultPath("areas/car/data/jobs.csv"), reason: "header-mismatch" },
    ]);
  });

  test("their rows are never indexed, so a query finds nothing in them", () => {
    const files = mismatch("id,cost,whatt,private\nJ-1,5,brake pads needle,false\n");
    const map = new Map(Object.entries(files).map(([path, text]) => [vaultPath(path), text]));
    expect(findContext(contextEntries(buildSnapshot(map), map), "needle")).toEqual([]);
  });

  test("a path the search may not read, and the names of the columns, are not leaked", () => {
    const hidden = {
      ...SCHEMAS,
      ".lares/schemas/datasets/jobs.resource.json": JSON.stringify({
        name: "jobs",
        path: "areas/car/private/jobs.csv",
        schema: { fields: [{ name: "id", type: "string" }], primaryKey: "id" },
      }),
      "areas/car/private/jobs.csv": "id,SECRET-COLUMN\nJ-1,x\n",
    };
    const bad = snapshotOf(hidden);
    expect(bad.issues.some((i) => i.code === "dataset.header-mismatch")).toBe(true);
    expect(unreadableDatasets(bad)).toEqual([]);
    const visible = snapshotOf(mismatch("id,cost,what,private,SECRET-COLUMN\n"));
    expect(JSON.stringify(unreadableDatasets(visible))).not.toContain("SECRET");
  });
});
