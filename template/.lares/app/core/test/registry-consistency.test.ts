import { describe, expect, test } from "bun:test";
import { agenda, buildSnapshot, type VaultPath, viewRows } from "../src/index.ts";

const read = (path: string) => Bun.file(new URL(`../../../schemas/${path}`, import.meta.url)).text();
const SCHEMA = await read("registries/reminders.schema.json");
const VIEW_SCHEMA = await read("framework/view.schema.json");

const HEADERS = ["id", "date", "title", "status", "area", "source"];
const ROW: Record<string, string> = { date: "2026-12-10", status: "pending", area: "home", source: "Letter" };
const registry = (ids: readonly string[], headers = HEADERS) =>
  [
    "---\ntype: registry\nschema: reminders\n---\n",
    `| ${headers.join(" | ")} |`,
    `|${headers.map(() => "---").join("|")}|`,
    ...ids.map((id) => `| ${headers.map((h) => (h === "id" ? id : (ROW[h] ?? id))).join(" | ")} |`),
    "",
  ].join("\n");

function load(files: Record<string, string>) {
  const snapshot = buildSnapshot(
    new Map(
      Object.entries({
        ".lares/schemas/registries/reminders.schema.json": SCHEMA,
        ".lares/schemas/framework/view.schema.json": VIEW_SCHEMA,
        ".lares/views/open.view.yaml":
          "title: Open\nsource: { registry: reminders }\nplacement: page\ntable:\n  columns: [{ field: id }, { field: title }]\n",
        ...files,
      }) as [VaultPath, string][],
    ),
  );
  const view = snapshot.views[0];
  if (view === undefined) throw new Error(JSON.stringify(snapshot.issues));
  const dates = { today: "2026-12-01", from: "2026-12-01", to: "2026-12-31" };
  return {
    agenda: agenda(snapshot, dates).items.map((i) => `${i.path}:${i.id}`),
    view: viewRows(view, snapshot).length,
    codes: snapshot.issues.map((i) => i.code),
  };
}

describe("the agenda reads the registry rows views read", () => {
  test("a repeated id, in one file or across files, counts once", () => {
    const result = load({
      "areas/home/reminders.md": registry(["R-001", "R-002", "R-001"]),
      "reminders.md": registry(["R-002", "R-003"]),
    });
    expect(result.agenda).toEqual([
      "areas/home/reminders.md:R-001",
      "areas/home/reminders.md:R-002",
      "reminders.md:R-003",
    ]);
    expect(result.view).toBe(3);
    expect(result.codes.filter((c) => c === "registry.duplicate-id")).toHaveLength(2);
  });

  for (const column of ["id", "area", "source"]) {
    test(`a file without the ${column} column is not read; other files are`, () => {
      const result = load({
        "areas/home/reminders.md": registry(
          ["R-001"],
          HEADERS.filter((h) => h !== column),
        ),
        "reminders.md": registry(["R-002"]),
      });
      expect(result.agenda).toEqual(["reminders.md:R-002"]);
      expect(result.view).toBe(1);
      expect(result.codes).toContain("registry.missing-column");
    });
  }
});
