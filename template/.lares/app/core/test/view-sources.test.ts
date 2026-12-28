/**
 * Which rows a view reads (issues #12 and #17): every registry file of its schema, only valid rows, registry numbers
 * as numbers, and a source that can't be read told apart from an empty one. Fictional data only.
 */
import { expect, test } from "bun:test";
import {
  buildSnapshot,
  statModel,
  tableModel,
  type VaultPath,
  type ViewRecord,
  vaultPath,
  viewRecords,
  viewRows,
  viewSourceHealth,
} from "../src/index.ts";

const read = (path: string) => Bun.file(new URL(`../../../schemas/${path}`, import.meta.url)).text();
const VIEW_SCHEMA = await read("framework/view.schema.json");
const LOOPS_SCHEMA = await read("registries/loops.schema.json");

const HEADER = "| id | title | status | opened | review | area | source | cost |\n|---|---|---|---|---|---|---|---|\n";
const loops = (rows: string) => `---\ntype: registry\nschema: loops\n---\n\n# Loops\n\n${HEADER}${rows}`;
const row = (id: string, title: string, cost: string, review = "2026-12-01", status = "open") =>
  `| ${id} | ${title} | ${status} | 2026-11-01 | ${review} | home | chat | ${cost} |\n`;

const GAMES = JSON.stringify({
  name: "games",
  path: "games.csv",
  schema: {
    fields: [
      { name: "title", type: "string" },
      { name: "played", type: "date" },
      { name: "hours", type: "number" },
    ],
  },
});

function vault(files: Record<string, string>) {
  const all: Record<string, string> = {
    ".lares/schemas/framework/view.schema.json": VIEW_SCHEMA,
    ".lares/schemas/registries/loops.schema.json": LOOPS_SCHEMA,
    ".lares/schemas/datasets/games.resource.json": GAMES,
    ".lares/views/loops-table.view.yaml":
      "title: Loops\nplacement: page\nsource:\n  registry: loops\ntable:\n  columns:\n    - { field: title }\n    - { field: cost }\n  sort: [{ field: cost, order: desc }]\n",
    ".lares/views/loops-cost.view.yaml":
      "title: Cost\nplacement: page\nsource:\n  registry: loops\nstat:\n  tiles:\n    - { label: Total, aggregate: sum, field: cost }\n    - { label: Most, aggregate: max, field: cost }\n    - { label: Mean, aggregate: average, field: cost }\n",
    ".lares/views/games-hours.view.yaml":
      "title: Hours\nplacement: page\nsource:\n  dataset: games\nstat:\n  tiles:\n    - { label: Hours, aggregate: sum, field: hours }\n",
    ...files,
  };
  return buildSnapshot(new Map(Object.entries(all).map(([p, t]) => [vaultPath(p), t])) as Map<VaultPath, string>);
}

const viewOf = (s: ReturnType<typeof vault>, name: string): ViewRecord => {
  const v = s.views.find((x) => x.name === name);
  if (v === undefined)
    throw new Error(`no view ${name}: ${JSON.stringify(s.issues.filter((i) => i.code.startsWith("view.")))}`);
  return v;
};

test("a registry view reads every file of its schema, each row keeping its own file and line", () => {
  const s = vault({
    "loops.md": loops(row("L-001", "Fix the gate", "20")),
    "areas/home/loops.md": loops(row("L-002", "Paint the shed", "100")),
  });
  const records = viewRecords(viewOf(s, "loops-table"), s);
  expect(records.map((r) => [r.path, r.line, r.values["title"]])).toEqual([
    ["areas/home/loops.md", 10, "Paint the shed"],
    ["loops.md", 10, "Fix the gate"],
  ]);
});

test("registry numbers are numbers: sums, maxima and averages count them, and 100 sorts after 20", () => {
  const s = vault({
    "loops.md": loops(row("L-001", "Gate", "20") + row("L-002", "Shed", "100") + row("L-003", "Tap", "7.5")),
  });
  const table = viewOf(s, "loops-table");
  expect(viewRows(table, s).map((r) => r["cost"])).toEqual([20, 100, 7.5]);
  const sorted = tableModel(table.table ?? { columns: [] }, viewRecords(table, s)).rows.map((r) => r.values["title"]);
  expect(sorted).toEqual(["Shed", "Gate", "Tap"]);
  const stat = viewOf(s, "loops-cost");
  expect(statModel(stat.stat ?? { tiles: [] }, viewRows(stat, s), "2026-12-27").map((t) => t.value)).toEqual([
    127.5, 100, 42.5,
  ]);
  // Ids and dates stay text; a column with a value that is not a plain number stays text too.
  expect(viewRows(table, s)[0]?.["id"]).toBe("L-001");
  const mixed = vault({ "loops.md": loops(row("L-001", "Gate", "20") + row("L-002", "Shed", "007")) });
  expect(viewRows(viewOf(mixed, "loops-table"), mixed).map((r) => r["cost"])).toEqual(["20", "007"]);
});

test("invalid registry rows are left out and counted once, however many problems they have", () => {
  const s = vault({
    "loops.md": loops(
      row("L-001", "Gate", "20") +
        row("L-002", "Shed", "30", "someday", "maybe") + // a bad date and a bad status: two issues, one row
        row("L-003", "Tap", "5"),
    ),
  });
  expect(s.issues.filter((i) => i.code === "registry.row-invalid" && i.line === 11)).toHaveLength(2);
  const view = viewOf(s, "loops-cost");
  expect(viewRows(view, s).map((r) => r["id"])).toEqual(["L-001", "L-003"]);
  expect(viewSourceHealth(view, s)).toEqual({ unreadable: [], skipped: 1 });
});

test("an id repeated in a second file of the schema is that row's problem, as doctor reports it", () => {
  const s = vault({
    "loops.md": loops(row("L-001", "Gate", "20")),
    "areas/home/loops.md": loops(row("L-001", "Shed", "100") + row("L-002", "Tap", "5")),
  });
  const doctor = s.issues.filter((i) => i.code === "registry.duplicate-id").map((i) => `${i.path}:${i.line}`);
  const view = viewOf(s, "loops-table");
  const kept = viewRecords(view, s).map((r) => `${r.path}:${r.line}`);
  expect(doctor).toHaveLength(1);
  expect(kept).not.toContain(doctor[0]);
  expect(kept).toHaveLength(2);
  expect(viewSourceHealth(view, s).skipped).toBe(1);
});

test("a registry without a required column can't be read: no rows, and the view says why", () => {
  const broken =
    "---\ntype: registry\nschema: loops\n---\n\n| id | title | cost |\n|---|---|---|\n| L-009 | Fence | 12 |\n";
  const s = vault({ "loops.md": loops(row("L-001", "Gate", "20")), "areas/home/loops.md": broken });
  const view = viewOf(s, "loops-table");
  expect(viewRows(view, s).map((r) => r["id"])).toEqual(["L-001"]);
  expect(viewSourceHealth(view, s)).toEqual({ unreadable: [vaultPath("areas/home/loops.md")], skipped: 0 });
});

test("a view may name a column that only a second file of the schema has", () => {
  const plain =
    "---\ntype: registry\nschema: loops\n---\n\n| id | title | status | opened | review | area | source |\n|---|---|---|---|---|---|---|\n| L-001 | Gate | open | 2026-11-01 | 2026-12-01 | home | chat |\n";
  const s = vault({ "loops.md": plain, "areas/home/loops.md": loops(row("L-002", "Shed", "100")) });
  expect(s.issues.filter((i) => i.code === "view.unknown-field")).toEqual([]);
  expect(viewRows(viewOf(s, "loops-table"), s).map((r) => r["cost"])).toEqual([100, null]);
});

test("a dataset with an undeclared column can't be read, which is not the same as having no rows", () => {
  const extra = vault({ "games.csv": "title,played,hours,mood\nTidewright,2026-11-02,3.5,calm\n" });
  const view = viewOf(extra, "games-hours");
  expect(viewRows(view, extra)).toEqual([]);
  expect(viewSourceHealth(view, extra)).toEqual({ unreadable: [vaultPath("games.csv")], skipped: 0 });
  const empty = vault({ "games.csv": "title,played,hours\n" });
  expect(viewSourceHealth(viewOf(empty, "games-hours"), empty)).toEqual({ unreadable: [], skipped: 0 });
});

test("a dataset row with a bad date is skipped once and the view's total says it is short", () => {
  const s = vault({
    "games.csv": "title,played,hours\nTidewright,2026-11-02,3.5\nPaper Comets,someday,lots\nLanternfall,2026-11-09,2\n",
  });
  const view = viewOf(s, "games-hours");
  expect(statModel(view.stat ?? { tiles: [] }, viewRows(view, s), "2026-12-27")[0]?.value).toBe(5.5);
  expect(viewSourceHealth(view, s)).toEqual({ unreadable: [], skipped: 1 });
});

test("a typed-notes source reports nothing it leaves out, so a withheld note is never counted", () => {
  const s = vault({
    ".lares/schemas/types/ticket.schema.json": JSON.stringify({
      type: "object",
      properties: { status: { type: "string" } },
    }),
    ".lares/views/tickets.view.yaml":
      "title: Tickets\nplacement: page\nsource:\n  notes: { type: ticket }\ntable:\n  columns:\n    - { field: title }\n",
    "areas/work/one.md": "---\ntype: ticket\nstatus: open\n---\n",
    "areas/work/two.md": "---\ntype: ticket\nstatus: open\nprivate: true\n---\n",
  });
  const view = viewOf(s, "tickets");
  expect(viewRows(view, s)).toHaveLength(1);
  expect(viewSourceHealth(view, s)).toEqual({ unreadable: [], skipped: 0 });
});
