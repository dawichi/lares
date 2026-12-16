import { describe, expect, test } from "bun:test";
import {
  boardModel,
  buildSnapshot,
  statModel,
  tableModel,
  type VaultPath,
  vaultPath,
  viewRecords,
  viewRows,
} from "../src/index.ts";

const VIEW_SCHEMA = await Bun.file(new URL("../../../schemas/framework/view.schema.json", import.meta.url)).text();

const TICKET_SCHEMA = JSON.stringify({
  type: "object",
  required: ["type"],
  properties: {
    type: { const: "ticket" },
    status: { enum: ["open", "waiting", "done"] },
    due: { type: "string", format: "date" },
    labels: { type: "array", items: { type: "string" } },
  },
});
const CLIENT_SCHEMA = JSON.stringify({ type: "object", required: ["type"], properties: { type: { const: "client" } } });

const note = (front: string) => `---\n${front}\n---\n# Body\nNever shown.\n`;

function vault(views: Record<string, string>, extra: Record<string, string> = {}) {
  const files: Record<string, string> = {
    ".lares/schemas/framework/view.schema.json": VIEW_SCHEMA,
    ".lares/schemas/types/ticket.schema.json": TICKET_SCHEMA,
    ".lares/schemas/types/client.schema.json": CLIENT_SCHEMA,
    "areas/work/eng-1.md": note(
      "type: ticket\ntitle: Fix export\nstatus: open\nlabels: [api, urgent]\nlink: { key: ENG-1, url: 'https://example.atlassian.net/browse/ENG-1' }",
    ),
    "areas/work/eng-2.md": note("type: ticket\nstatus: waiting\ndue: 2026-12-20\nlabels: [api]"),
    "areas/work/eng-3.md": note("type: ticket\nstatus: done"),
    "areas/other/eng-4.md": note("type: ticket\nstatus: open"),
    "areas/work/private/eng-5.md": note("type: ticket\nstatus: open"),
    "areas/work/eng-6.md": note("type: ticket\nstatus: open\nprivate: true"),
    "areas/work/eng-7.md": note("type: ticket\nstatus: open\naudience: team"),
    "clients/acme.md": note(
      "type: client\ntitle: Acme\nsite: 'javascript:alert(1)'\nlink: { url: 'http://insecure.example/x' }",
    ),
    ...extra,
    ...views,
  };
  const snapshot = buildSnapshot(
    new Map(Object.entries(files).map(([p, t]) => [vaultPath(p), t])) as Map<VaultPath, string>,
  );
  return { ...snapshot, issues: snapshot.issues.filter((i) => i.code.startsWith("view.")) };
}

const view = (source: string, kind: string) => `title: T\nplacement: page\nsource:\n${source}\n${kind}\n`;
const TICKETS = "  notes: { type: ticket }";

describe("typed notes as a view source", () => {
  test("rows are the visible notes of the type, with title, path and frontmatter, never private ones", () => {
    const s = vault({
      ".lares/views/t.view.yaml": view(TICKETS, "table:\n  columns: [{ field: title }, { field: status }]"),
    });
    expect(s.issues).toEqual([]);
    const v = s.views[0];
    if (v === undefined) throw new Error("no view");
    expect(viewRecords(v, s).map((r) => String(r.path))).toEqual([
      "areas/other/eng-4.md",
      "areas/work/eng-1.md",
      "areas/work/eng-2.md",
      "areas/work/eng-3.md",
    ]);
    const first = viewRecords(v, s)[1];
    expect(first?.values).toMatchObject({
      title: "Fix export",
      status: "open",
      type: "ticket",
      path: "areas/work/eng-1.md",
      labels: ["api", "urgent"],
    });
    // Without a title the file name is the title; the body is never read.
    expect(viewRecords(v, s)[2]?.values["title"]).toBe("eng 2");
    expect(JSON.stringify(viewRecords(v, s))).not.toContain("Never shown");
  });

  test("path limits the rows to a folder; a bad path is invalid", () => {
    const folder = vault({
      ".lares/views/t.view.yaml": view(
        "  notes: { type: ticket, path: areas/work/ }",
        "table:\n  columns: [{ field: title }]",
      ),
    });
    const v = folder.views[0];
    expect(v && viewRecords(v, folder).map((r) => String(r.path))).toEqual([
      "areas/work/eng-1.md",
      "areas/work/eng-2.md",
      "areas/work/eng-3.md",
    ]);
    for (const path of ["../outside/", "/abs/", "a\\\\b", "areas//work", "areas/./work"]) {
      const bad = vault({
        ".lares/views/t.view.yaml": view(
          `  notes: { type: ticket, path: '${path}' }`,
          "table:\n  columns: [{ field: title }]",
        ),
      });
      expect(bad.views).toEqual([]);
      expect([...new Set(bad.issues.map((i) => i.code))]).toEqual(["view.invalid"]);
    }
  });

  test("an unknown note type or field is reported; schema properties are known fields", () => {
    const s = vault({
      ".lares/views/a.view.yaml": view("  notes: { type: nothing }", "table:\n  columns: [{ field: title }]"),
      ".lares/views/b.view.yaml": view(TICKETS, "table:\n  columns: [{ field: colour }]"),
      ".lares/views/c.view.yaml": view(TICKETS, "table:\n  columns: [{ field: due }, { field: labels }]"),
    });
    expect(s.issues.map((i) => `${i.code} ${i.path}`).sort()).toEqual([
      "view.unknown-field .lares/views/b.view.yaml",
      "view.unknown-source .lares/views/a.view.yaml",
    ]);
    expect(s.views.map((v) => v.name)).toEqual(["c"]);
  });

  test("lists are filtered, grouped and counted by item; stats and charts get comma-separated text", () => {
    const s = vault({ ".lares/views/t.view.yaml": view(TICKETS, "board:\n  group: labels\n  title: title") });
    const v = s.views[0];
    if (v === undefined || v.board === undefined) throw new Error("no board");
    const board = boardModel(v.board, viewRecords(v, s));
    expect(board.columns.map((c) => [c.value, c.rows.length])).toEqual([
      ["", 2],
      ["api", 2],
      ["urgent", 1],
    ]);
    const table = tableModel(
      { columns: [{ field: "title" }], filter: [{ field: "labels", equals: "urgent" }] },
      viewRecords(v, s),
    );
    expect(table.rows.map((r) => String(r.path))).toEqual(["areas/work/eng-1.md"]);
    expect(
      tableModel({ columns: [{ field: "title" }], filter: [{ field: "labels", empty: true }] }, viewRecords(v, s))
        .matching,
    ).toBe(2);
    expect(viewRows(v, s)[1]?.["labels"]).toBe("api, urgent");
    const tiles = statModel(
      { tiles: [{ label: "Open", aggregate: "count", filter: [{ field: "status", equals: "open" }] }] },
      viewRows(v, s),
      "2026-12-16",
    );
    expect(tiles[0]?.value).toBe(2);
  });

  test("an object's url is kept only when it is an allowed https link; other objects are dropped", () => {
    const s = vault({
      ".lares/views/c.view.yaml": view(
        "  notes: { type: client }",
        "table:\n  columns: [{ field: title }, { field: link }, { field: site }]",
      ),
    });
    const v = s.views[0];
    if (v === undefined) throw new Error("no view");
    expect(s.issues).toEqual([]);
    expect(viewRecords(v, s)[0]?.values).toMatchObject({ title: "Acme", link: null, site: "javascript:alert(1)" });
    const tickets = vault({ ".lares/views/t.view.yaml": view(TICKETS, "table:\n  columns: [{ field: link }]") });
    const t = tickets.views[0];
    expect(t && viewRecords(t, tickets).find((r) => String(r.path) === "areas/work/eng-1.md")?.values["link"]).toBe(
      "https://example.atlassian.net/browse/ENG-1",
    );
  });

  test("keys that could shadow prototypes are not fields", () => {
    const s = vault(
      { ".lares/views/t.view.yaml": view("  notes: { type: client }", "table:\n  columns: [{ field: title }]") },
      { "clients/evil.md": note("type: client\n__proto__: { polluted: yes }\nconstructor: x") },
    );
    const v = s.views[0];
    if (v === undefined) throw new Error("no view");
    const row = viewRecords(v, s).find((r) => String(r.path) === "clients/evil.md")?.values;
    expect(Object.getPrototypeOf(row)).toBe(Object.prototype);
    expect(Object.keys(row ?? {})).not.toContain("__proto__");
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });
});
