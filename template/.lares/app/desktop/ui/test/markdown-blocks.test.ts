import { describe, expect, test } from "bun:test";
import { MAX_QUOTE_DEPTH, parseBlocks } from "../src/lib/markdown-blocks.ts";

describe("block quotes", () => {
  test("consecutive > lines are one quote, markers removed", () => {
    expect(parseBlocks("> **Updated: 2026-12-21**, after the meeting.\n> Rewritten after each meeting.")).toEqual([
      {
        kind: "quote",
        blocks: [
          { kind: "paragraph", text: "**Updated: 2026-12-21**, after the meeting. Rewritten after each meeting." },
        ],
      },
    ]);
  });

  test("the marker may follow up to three spaces and needs no space after it", () => {
    expect(parseBlocks("   >tight")).toEqual([{ kind: "quote", blocks: [{ kind: "paragraph", text: "tight" }] }]);
    // Four spaces is not a quote.
    expect(parseBlocks("    > deep")).toEqual([{ kind: "paragraph", text: "    > deep" }]);
  });

  test("a quote ends the paragraph before it and the paragraph after it starts after a blank line", () => {
    expect(parseBlocks("Intro\n> one\n\nAfter")).toEqual([
      { kind: "paragraph", text: "Intro" },
      { kind: "quote", blocks: [{ kind: "paragraph", text: "one" }] },
      { kind: "paragraph", text: "After" },
    ]);
  });

  test("a line without the marker ends the quote, there is no lazy continuation", () => {
    expect(parseBlocks("> quoted\nnot quoted")).toEqual([
      { kind: "quote", blocks: [{ kind: "paragraph", text: "quoted" }] },
      { kind: "paragraph", text: "not quoted" },
    ]);
  });

  test("an empty > line splits paragraphs inside the quote, a blank line ends it", () => {
    expect(parseBlocks("> one\n>\n> two\n\n> three")).toEqual([
      {
        kind: "quote",
        blocks: [
          { kind: "paragraph", text: "one" },
          { kind: "paragraph", text: "two" },
        ],
      },
      { kind: "quote", blocks: [{ kind: "paragraph", text: "three" }] },
    ]);
  });

  test("a quote holds a list, a table, a heading and code", () => {
    const md = [
      "> ## Title",
      "> - one",
      "> - two",
      ">",
      "> | a | b |",
      "> |---|---|",
      "> | 1 | 2 |",
      ">",
      "> ```",
      "> > not nested",
      "> ```",
    ].join("\n");
    expect(parseBlocks(md)).toEqual([
      {
        kind: "quote",
        blocks: [
          { kind: "heading", level: 2, text: "Title" },
          { kind: "list", ordered: false, items: ["one", "two"] },
          {
            kind: "table",
            rows: [
              ["a", "b"],
              ["1", "2"],
            ],
          },
          { kind: "pre", text: "> not nested" },
        ],
      },
    ]);
  });

  test("a > inside a line is text, and a fenced block outside a quote keeps its > lines", () => {
    expect(parseBlocks("a > b")).toEqual([{ kind: "paragraph", text: "a > b" }]);
    expect(parseBlocks("```\n> code\n```")).toEqual([{ kind: "pre", text: "> code" }]);
  });

  test("quotes nest, and the nesting is bounded", () => {
    expect(parseBlocks("> > inner")).toEqual([
      { kind: "quote", blocks: [{ kind: "quote", blocks: [{ kind: "paragraph", text: "inner" }] }] },
    ]);
    const deep = `${"> ".repeat(MAX_QUOTE_DEPTH + 3)}text`;
    let block = parseBlocks(deep)[0];
    let levels = 0;
    while (block?.kind === "quote") {
      levels++;
      block = block.blocks[0];
    }
    expect(levels).toBe(MAX_QUOTE_DEPTH);
    // What is past the limit is text, as typed.
    expect(block).toEqual({ kind: "paragraph", text: "> > > text" });
  });

  test("an enormous run of markers returns", () => {
    expect(parseBlocks(`${">".repeat(100000)} x`).length).toBe(1);
    expect(parseBlocks(Array.from({ length: 5000 }, () => "> a").join("\n")).length).toBe(1);
  });
});
