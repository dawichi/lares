/**
 * A record sheet stays open across a refresh and shows the record's new values (issue 22). A row number alone can
 * point at another record after an outside edit, so the sheet finds its record again or closes. Fictional data.
 */
import { describe, expect, test } from "bun:test";
import { buildSnapshot, type VaultPath, type ViewRecordRow, vaultPath, viewRecords } from "@lares/core";
import { refreshedRecord } from "../src/lib/open-record.ts";

const read = (path: string) => Bun.file(new URL(`../../../../schemas/${path}`, import.meta.url)).text();
const VIEW_SCHEMA = await read("framework/view.schema.json");
const LOOPS_SCHEMA = await read("registries/loops.schema.json");

const HEADER = "| id | title | status | opened | review | area | source | cost |\n|---|---|---|---|---|---|---|---|\n";
const row = (id: string, title: string, cost = "10") =>
  `| ${id} | ${title} | open | 2026-11-01 | 2026-12-01 | home | chat | ${cost} |\n`;
const loops = (...rows: string[]) => `---\ntype: registry\nschema: loops\n---\n\n${HEADER}${rows.join("")}`;

/** The view's records for one version of loops.md. */
function records(file: string, extra: Record<string, string> = {}): ViewRecordRow[] {
  const all: Record<string, string> = {
    ".lares/schemas/framework/view.schema.json": VIEW_SCHEMA,
    ".lares/schemas/registries/loops.schema.json": LOOPS_SCHEMA,
    ".lares/views/loops.view.yaml":
      "title: Loops\nplacement: page\nsource:\n  registry: loops\ntable:\n  columns:\n    - { field: title }\n",
    "loops.md": file,
    ...extra,
  };
  const files = new Map(Object.entries(all).map(([p, t]) => [vaultPath(p), t])) as Map<VaultPath, string>;
  const snapshot = buildSnapshot(files);
  const view = snapshot.views.find((v) => v.name === "loops");
  if (view === undefined) throw new Error("no view");
  return viewRecords(view, snapshot);
}

const open = (list: ViewRecordRow[], title: string) => {
  const found = list.find((r) => r.values["title"] === title);
  if (found === undefined) throw new Error(`no record ${title}`);
  return found;
};

describe("refreshedRecord", () => {
  const before = records(loops(row("L-001", "Gate"), row("L-002", "Shed", "30"), row("L-003", "Pond")));

  test("nothing open stays closed", () => {
    expect(refreshedRecord(null, before, "title", false)).toBeNull();
  });

  test("an unchanged record is the same row", () => {
    const sheet = open(before, "Shed");
    const after = records(loops(row("L-001", "Gate"), row("L-002", "Shed", "30"), row("L-003", "Pond")));
    expect(refreshedRecord(sheet, after, "title", false)).toBe(open(after, "Shed"));
  });

  test("an edited value shows the new value in the same sheet", () => {
    const sheet = open(before, "Shed");
    const after = records(loops(row("L-001", "Gate"), row("L-002", "Shed", "45"), row("L-003", "Pond")));
    const found = refreshedRecord(sheet, after, "title", false);
    expect(found?.values["cost"]).toBe(45);
    expect(found?.line).toBe(sheet.line);
  });

  test("a row inserted above moves the record: the sheet follows it, not the row number", () => {
    const sheet = open(before, "Shed");
    const after = records(loops(row("L-000", "Roof"), row("L-001", "Gate"), row("L-002", "Shed", "30")));
    const found = refreshedRecord(sheet, after, "title", false);
    expect(found?.values["title"]).toBe("Shed");
    expect(found?.line).toBe(sheet.line + 1);
  });

  test("a moved and edited record is found by its title", () => {
    const sheet = open(before, "Shed");
    const after = records(loops(row("L-000", "Roof"), row("L-001", "Gate"), row("L-002", "Shed", "99")));
    const found = refreshedRecord(sheet, after, "title", false);
    expect([found?.values["title"], found?.values["cost"]]).toEqual(["Shed", 99]);
  });

  test("a replacement with the same title and line cannot take over an open id", () => {
    const sheet = open(before, "Shed");
    const after = records(loops(row("L-001", "Gate"), row("L-004", "Shed", "30")));
    expect(refreshedRecord(sheet, after, "title", false)).toBeNull();
    expect(refreshedRecord(sheet, [sheet, { ...sheet, line: sheet.line + 1 }], "title", false)).toBeNull();
  });

  test("a removed record closes the sheet instead of showing its neighbour", () => {
    const sheet = open(before, "Shed");
    const after = records(loops(row("L-001", "Gate"), row("L-003", "Pond")));
    expect(refreshedRecord(sheet, after, "title", false)).toBeNull();
  });

  test("a registry record is followed by its id, even when its title is edited and rows move", () => {
    const sheet = open(before, "Shed");
    const after = records(loops(row("L-000", "Roof"), row("L-001", "Gate"), row("L-002", "Shed roof", "30")));
    const found = refreshedRecord(sheet, after, "title", false);
    expect([found?.values["id"], found?.values["title"]]).toEqual(["L-002", "Shed roof"]);
  });

  test("a record without an id that can't be told from a row of the same title closes", () => {
    const at = (line: number, cost: number) => ({
      path: vaultPath("log.csv"),
      line,
      values: { title: "Coffee", cost },
    });
    const sheet = at(3, 4);
    // The open row's line now holds no row of that title, and two edited rows have it: which is which is unknown.
    expect(refreshedRecord(sheet, [at(2, 5), at(4, 7)], "title", false)).toBeNull();
    // The same line with the same title is the same record, edited in place.
    expect(refreshedRecord(sheet, [at(2, 5), at(3, 6), at(4, 7)], "title", false)).toEqual(at(3, 6));
    // Without the edit, the open record is still recognised wherever it moved.
    expect(refreshedRecord(sheet, [at(2, 9), at(3, 8), at(4, 4)], "title", false)).toEqual(at(4, 4));
  });

  test("a file that can no longer be read closes the sheet", () => {
    const sheet = open(before, "Shed");
    expect(refreshedRecord(sheet, [], "title", false)).toBeNull();
  });

  test("a typed note is identified by its file, whatever its title or values become", () => {
    const note = { path: vaultPath("notes/idea.md"), line: 1, values: { title: "Idea", path: "notes/idea.md" } };
    const edited = { path: note.path, line: 1, values: { title: "A better idea", path: "notes/idea.md" } };
    const other = { path: vaultPath("notes/other.md"), line: 1, values: { title: "Idea", path: "notes/other.md" } };
    expect(refreshedRecord(note, [other, edited], "title", true)).toBe(edited);
    expect(refreshedRecord(note, [other], "title", true)).toBeNull();
  });
});
