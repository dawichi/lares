import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { parseFirstTable, splitTableLine } from "../src/registry-table.ts";
import { vaultPath } from "../src/vault-path.ts";

const P = vaultPath("loops.md");

describe("splitTableLine", () => {
  test("handles optional outer pipes and escaped pipes", () => {
    expect(splitTableLine("| a | b \\| c | d |")).toEqual(["a", "b | c", "d"]);
    expect(splitTableLine("a | b")).toEqual(["a", "b"]);
  });
});

describe("parseFirstTable", () => {
  const doc = [
    "# Loops", // 1
    "", // 2
    "```", // 3
    "| not | a | table |", // 4
    "|---|---|---|", // 5
    "```", // 6
    "| id | title | status |", // 7
    "|:---|---|---:|", // 8
    "| L-001 | First \\| pipe | open |", // 9
    "| L-002 |  | done | extra |", // 10
    "| L-003 | Short |", // 11
    "", // 12
    "| after | blank |", // 13
  ].join("\n");

  test("skips fenced code, keys cells by header, applies GFM cell rules", () => {
    const { table, issues } = parseFirstTable(P, doc);
    expect(issues).toEqual([]);
    expect(table?.headerLine).toBe(7);
    expect(table?.headers).toEqual(["id", "title", "status"]);
    expect(table?.rows).toEqual([
      { line: 9, cells: { id: "L-001", title: "First | pipe", status: "open" } },
      { line: 10, cells: { id: "L-002", status: "done" } },
      { line: 11, cells: { id: "L-003", title: "Short" } },
    ]);
  });

  test("line numbers can be offset (body after frontmatter)", () => {
    expect(parseFirstTable(P, "| a |\n|---|\n| 1 |\n", 6).table?.rows[0]?.line).toBe(8);
  });

  test("no table and duplicate columns are issues", () => {
    expect(parseFirstTable(P, "# Nothing\n\nNo table here.\n").issues.map((i) => i.code)).toEqual([
      "registry.no-table",
    ]);
    expect(parseFirstTable(P, "| a | a |\n|---|---|\n").issues.map((i) => i.code)).toEqual([
      "registry.duplicate-column",
    ]);
  });

  test("a pipe line without a delimiter row is not a table", () => {
    expect(parseFirstTable(P, "| a | b |\n| c | d |\n").table).toBeNull();
  });

  test("property: never throws", () => {
    fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom("|", "-", ":", "a", " ", "\n", "\\", "`") }), (text) => {
        parseFirstTable(P, text);
      }),
    );
  });
});
