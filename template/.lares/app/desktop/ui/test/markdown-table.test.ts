import { describe, expect, test } from "bun:test";
import { COMPACT_CELL_MAX, isCompactCell, visibleCellText } from "../src/lib/markdown-table.ts";

describe("which table cells stay on one line", () => {
  test("a date, a file name and a short sentence are compact", () => {
    expect(isCompactCell("2026-03-14")).toBe(true);
    expect(isCompactCell("invoice-2026-q1-final.pdf")).toBe(true);
    expect(isCompactCell("Pay the bill")).toBe(true);
    expect(isCompactCell("")).toBe(true);
  });

  test("a description is not", () => {
    expect(isCompactCell("Settled with the bank after two calls, then a letter")).toBe(false);
  });

  test("the limit is in visible characters, not in markup", () => {
    const edge = "x".repeat(COMPACT_CELL_MAX);
    expect(isCompactCell(edge)).toBe(true);
    expect(isCompactCell(`${edge}y`)).toBe(false);
    expect(visibleCellText("**bold** and `code`")).toBe("bold and code");
    expect(isCompactCell(`**${edge}**`)).toBe(true);
    expect(isCompactCell(`[Budget](areas/car/budget-notes-for-the-whole-year.md)`)).toBe(true);
  });

  test("what the reader sees is what counts: strike, nested marks, names with underscores, https chips", () => {
    const edge = "x".repeat(COMPACT_CELL_MAX);
    expect(visibleCellText("~~old~~ and ~30")).toBe("old and ~30");
    expect(isCompactCell(`~~${edge}~~`)).toBe(true);
    expect(isCompactCell(`**[${edge}](notes/a.md)**`)).toBe(true);
    expect(isCompactCell(`*${edge}* \`z\``)).toBe(false);
    // An underscore inside a name is text and counts; the marks around a word do not.
    expect(visibleCellText("invoice_2026_q1.pdf")).toBe("invoice_2026_q1.pdf");
    expect(isCompactCell(`${"a_".repeat(16)}b`)).toBe(false);
    // A link to a service is its words and the chip's short label, not its address.
    expect(visibleCellText("[Ticket](https://github.com/example-org/example-repo/issues/12)")).toBe(
      "Ticket example-org/example-repo#12",
    );
    expect(isCompactCell("https://github.com/example-org/example-repo/issues/12")).toBe(true);
  });

  test("characters outside the basic plane count once", () => {
    expect(isCompactCell("🙂".repeat(COMPACT_CELL_MAX))).toBe(true);
  });
});
