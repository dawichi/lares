import { describe, expect, test } from "bun:test";
import { parseBlocks } from "../src/lib/markdown-blocks.ts";
import { closesFence, openingFence, readFencedCode } from "../src/lib/markdown-fence.ts";

const pre = (text: string) => ({ kind: "pre", text });

describe("opening and closing a fence", () => {
  test("backticks and tildes open, up to three spaces in", () => {
    expect(openingFence("```ts")).toEqual({ char: "`", length: 3, indent: 0 });
    expect(openingFence("   ~~~~")).toEqual({ char: "~", length: 4, indent: 3 });
  });
  test("four spaces, two marks and a backtick in a backtick info are not fences", () => {
    expect(openingFence("    ```")).toBeUndefined();
    expect(openingFence("``")).toBeUndefined();
    expect(openingFence("``` a`b")).toBeUndefined();
    expect(openingFence("~~~ a`b")).toBeDefined();
  });
  test("a closing line has the same mark, at least as long, and only blanks after it", () => {
    const fence = { char: "`", length: 4, indent: 0 };
    expect(closesFence("````", fence)).toBe(true);
    expect(closesFence("`````  \t", fence)).toBe(true);
    expect(closesFence("   ````", fence)).toBe(true);
    expect(closesFence("```", fence)).toBe(false);
    expect(closesFence("~~~~", fence)).toBe(false);
    expect(closesFence("```` x", fence)).toBe(false);
    expect(closesFence("    ````", fence)).toBe(false);
  });
});

describe("reading fenced code", () => {
  test("a line that opens nothing reads nothing", () => {
    expect(readFencedCode(["text"], 0)).toBeUndefined();
  });
  test("an empty fence is empty code", () => {
    expect(readFencedCode(["```", "```"], 0)).toEqual({ text: "", next: 2, closed: true });
  });
  test("the opening's indent is removed from the code, no more", () => {
    expect(readFencedCode(["  ```", "   a", " b", "c", "  ```"], 0)?.text).toBe(" a\nb\nc");
  });
  test("an unclosed fence is the whole rest, opening line included", () => {
    expect(readFencedCode(["x", "```", "a", "", "b"], 1)).toEqual({ text: "```\na\n\nb", next: 5, closed: false });
  });
});

describe("fenced code in blocks", () => {
  test("a shorter or different mark inside does not close the fence", () => {
    const md = ["````md", "```lares-view", "net-worth", "```", "````", "after"].join("\n");
    expect(parseBlocks(md)).toEqual([pre("```lares-view\nnet-worth\n```"), { kind: "paragraph", text: "after" }]);
    expect(parseBlocks("~~~\n```\nstill code\n```\n~~~")).toEqual([pre("```\nstill code\n```")]);
    expect(parseBlocks("```\n~~~\nx\n~~~\n```")).toEqual([pre("~~~\nx\n~~~")]);
  });
  test("a closing line with text after it is code, and a longer closing line closes", () => {
    expect(parseBlocks("```\na\n``` b\nc\n`````\nd")).toEqual([pre("a\n``` b\nc"), { kind: "paragraph", text: "d" }]);
  });
  test("an unclosed fence keeps the rest as literal code, never as blocks", () => {
    expect(parseBlocks("intro\n```lares-view\n# not a heading\n- not a list")).toEqual([
      { kind: "paragraph", text: "intro" },
      pre("```lares-view\n# not a heading\n- not a list"),
    ]);
  });
  test("a fence ends a paragraph and a list, and a list item's own marks stay a list", () => {
    expect(parseBlocks("text\n```\ncode\n```\nmore")).toEqual([
      { kind: "paragraph", text: "text" },
      pre("code"),
      { kind: "paragraph", text: "more" },
    ]);
    expect(parseBlocks("- a\n- b\n~~~\ncode\n~~~\n- c")).toEqual([
      { kind: "list", ordered: false, items: ["a", "b"] },
      pre("code"),
      { kind: "list", ordered: false, items: ["c"] },
    ]);
    expect(parseBlocks("- ```x```")).toEqual([{ kind: "list", ordered: false, items: ["```x```"] }]);
  });
  test("an indented-by-four or one-line triple backtick is text, not a fence", () => {
    expect(parseBlocks("a\n    ```\nb")).toEqual([{ kind: "paragraph", text: "a     ``` b" }]);
    expect(parseBlocks("``` code ```")).toEqual([{ kind: "paragraph", text: "``` code ```" }]);
  });
  test("malformed input always ends", () => {
    for (const md of ["```", "~~~~~", "````\n```", "```\n", "a\n```x`\n```", "|\n```\n|", "\n\n```\n\n"]) {
      expect(parseBlocks(md).length).toBeGreaterThan(0);
    }
  });
});
