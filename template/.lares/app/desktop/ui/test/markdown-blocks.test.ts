import { describe, expect, test } from "bun:test";
import { type Block, MAX_QUOTE_DEPTH, parseBlocks } from "../src/lib/markdown-blocks.ts";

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

describe("list items wrapped over several lines (v0.5.4)", () => {
  const list = (items: string[], ordered = false): Block => ({ kind: "list", ordered, items });

  test("an indented hard wrap joins its item, and the next marker starts the next item", () => {
    const md = [
      "- Water the **raised beds** before sunrise and",
      "  check the soil after lunch.",
      "- Keep the spare watering can beside the",
      "  garden gate until autumn.",
    ].join("\n");
    expect(parseBlocks(md)).toEqual([
      list([
        "Water the **raised beds** before sunrise and check the soil after lunch.",
        "Keep the spare watering can beside the garden gate until autumn.",
      ]),
    ]);
    expect(parseBlocks("- one\n  two\n- three")).toEqual([list(["one two", "three"])]);
  });

  test("a lazy continuation without indent joins too, and any marker works", () => {
    expect(parseBlocks("- one\ntwo")).toEqual([list(["one two"])]);
    expect(parseBlocks("* one\n    two\n    three\n+ four")).toEqual([list(["one two three", "four"])]);
  });

  test("an ordered item joins its wrapped lines, with either marker", () => {
    expect(parseBlocks("1. one\n   two")).toEqual([list(["one two"], true)]);
    expect(parseBlocks("1) one\n   two\n2) three\n   four")).toEqual([list(["one two", "three four"], true)]);
  });

  test("a task item keeps its box and joins its wrapped lines", () => {
    expect(parseBlocks("- [x] done and\n  checked\n- [ ] open\n  still")).toEqual([
      list(["[x] done and checked", "[ ] open still"]),
    ]);
    // An item that starts on the next line is joined without a leading space.
    expect(parseBlocks("- \n  text")).toEqual([list(["text"])]);
  });

  test("marks, strike and links that span the wrap are joined into one run", () => {
    expect(parseBlocks("- a **bold\n  phrase** and ~~struck\n  out~~ and [a\n  link](notes/x.md)")).toEqual([
      list(["a **bold phrase** and ~~struck out~~ and [a link](notes/x.md)"]),
    ]);
  });

  test("trailing spaces and extra indent do not leave gaps", () => {
    expect(parseBlocks("- one   \n      two  \n  three")).toEqual([list(["one two three"])]);
  });

  test("a blank line ends the list, and the text after it is a paragraph", () => {
    expect(parseBlocks("- one\n\nAfter")).toEqual([list(["one"]), { kind: "paragraph", text: "After" }]);
    // A blank line between two items keeps them two lists, as before.
    expect(parseBlocks("- one\n  two\n\n- three")).toEqual([list(["one two"]), list(["three"])]);
  });

  test("a heading, a table row, a fence and a quote end the list", () => {
    expect(parseBlocks("- one\n## Heading")).toEqual([list(["one"]), { kind: "heading", level: 2, text: "Heading" }]);
    expect(parseBlocks("- one\n  wrapped\n| a |")).toEqual([list(["one wrapped"]), { kind: "pre", text: "| a |" }]);
    expect(parseBlocks("- one\n| a | b |\n|---|---|\n| 1 | 2 |")).toEqual([
      list(["one"]),
      {
        kind: "table",
        rows: [
          ["a", "b"],
          ["1", "2"],
        ],
      },
    ]);
    expect(parseBlocks("- one\n```\ncode\n```")).toEqual([list(["one"]), { kind: "pre", text: "code" }]);
    expect(parseBlocks("- one\n> quoted")).toEqual([
      list(["one"]),
      { kind: "quote", blocks: [{ kind: "paragraph", text: "quoted" }] },
    ]);
  });

  test("sub-items stay in the same flat list, each joined with its own wrapped lines", () => {
    expect(parseBlocks("- one\n  wrapped\n  - sub\n    wrapped\n- two")).toEqual([
      list(["one wrapped", "sub wrapped", "two"]),
    ]);
  });

  test("inside a quote the list joins its wrapped lines, and an unmarked line still ends the quote", () => {
    expect(parseBlocks("> - one\n>   two\n> - three\n> four")).toEqual([
      { kind: "quote", blocks: [list(["one two", "three four"])] },
    ]);
    expect(parseBlocks("> - one\nnot quoted")).toEqual([
      { kind: "quote", blocks: [list(["one"])] },
      { kind: "paragraph", text: "not quoted" },
    ]);
    // A `>` line inside a quote's list is a nested quote, as it is after a paragraph.
    expect(parseBlocks("> - one\n> > deeper")).toEqual([
      { kind: "quote", blocks: [list(["one"]), { kind: "quote", blocks: [{ kind: "paragraph", text: "deeper" }] }] },
    ]);
  });

  test("past the quote limit a > line is text, so it joins the item as typed", () => {
    const deep = `${"> ".repeat(MAX_QUOTE_DEPTH)}- one\n${"> ".repeat(MAX_QUOTE_DEPTH)}> two`;
    let block = parseBlocks(deep)[0];
    while (block?.kind === "quote") block = block.blocks[0];
    expect(block).toEqual(list(["one > two"]));
  });

  test("a long wrapped list returns", () => {
    const lines = Array.from({ length: 5000 }, (_, n) => (n % 2 === 0 ? "- item" : "  wrapped"));
    expect(parseBlocks(lines.join("\n")).length).toBe(1);
  });
});
