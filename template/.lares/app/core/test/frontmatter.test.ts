import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { parseMarkdown } from "../src/frontmatter.ts";
import { vaultPath } from "../src/vault-path.ts";

const P = vaultPath("areas/home/status.md");

describe("parseMarkdown", () => {
  test("parses frontmatter with the core schema: dates stay strings", () => {
    const result = parseMarkdown(P, "---\ntype: status\nupdated: 2026-01-01\ncount: 3\n---\n\n# Home\n");
    expect(result.frontmatter).toEqual({ type: "status", updated: "2026-01-01", count: 3 });
    expect(result.body).toBe("\n# Home\n");
    expect(result.bodyStartLine).toBe(6);
    expect(result.issues).toEqual([]);
  });

  test("files without frontmatter are prose", () => {
    expect(parseMarkdown(P, "# Just prose\n")).toMatchObject({ frontmatter: null, bodyStartLine: 1, issues: [] });
  });

  test("CRLF files parse the same", () => {
    expect(parseMarkdown(P, "---\r\ntype: status\r\n---\r\nbody\r\n").frontmatter).toEqual({ type: "status" });
  });

  test("invalid YAML, unclosed frontmatter, duplicate keys and non-mappings are issues", () => {
    expect(parseMarkdown(P, "---\nsummary: [unclosed\n---\n").issues.map((i) => i.code)).toEqual([
      "frontmatter.invalid-yaml",
    ]);
    expect(parseMarkdown(P, "---\ntype: status\n").issues.map((i) => [i.code, i.line])).toEqual([
      ["frontmatter.invalid-yaml", 1],
    ]);
    expect(parseMarkdown(P, "---\na: 1\na: 2\n---\n").issues.map((i) => i.code)).toEqual(["frontmatter.invalid-yaml"]);
    expect(parseMarkdown(P, "---\n- a\n- b\n---\n").issues.map((i) => i.code)).toEqual(["frontmatter.not-mapping"]);
  });

  test("invalid YAML reports the file line", () => {
    const [found] = parseMarkdown(P, "---\ntype: status\nsummary: [unclosed\nx: 1\n---\n").issues;
    expect(found?.line).toBeGreaterThanOrEqual(3);
  });

  test("empty frontmatter is an empty mapping", () => {
    expect(parseMarkdown(P, "---\n---\nbody").frontmatter).toEqual({});
  });

  test("an alias to no anchor is invalid YAML, not an exception (#5)", () => {
    for (const text of ["---\ntags: *important*\n---\n", "---\ntitle: *foo\n---\n"]) {
      const result = parseMarkdown(P, text);
      expect(result.frontmatter).toBeNull();
      expect(result.issues.map((i) => i.code)).toEqual(["frontmatter.invalid-yaml"]);
      expect(result.issues[0]?.message).not.toContain("important");
    }
    expect(parseMarkdown(P, "---\na: &x 1\nb: *x\n---\n").frontmatter).toEqual({ a: 1, b: 1 });
  });

  test("malformed frontmatter edges fail closed: an issue, never a file without frontmatter", () => {
    const loose = [
      "--- \nprivate: true\n---\nSecret\n",
      " ---\nprivate: true\n---\nSecret\n",
      "\t---\t\nprivate: true\n---\nSecret\n",
      "\n---\nprivate: true\n---\nSecret\n",
      "\n\n  \n---\nprivate: true\n---\nSecret\n",
      "\u200b---\nprivate: true\n---\nSecret\n",
      "\ufeff\ufeff---\nprivate: true\n---\nSecret\n",
      "---\nprivate: true\n--- \nSecret\n",
      "---\nprivate: true\n ...\nSecret\n",
      "---\r\nprivate: true\r\n---  \r\nSecret\r\n",
    ];
    for (const text of loose) {
      const result = parseMarkdown(P, text);
      expect({ text, frontmatter: result.frontmatter, codes: result.issues.map((i) => i.code) }).toEqual({
        text,
        frontmatter: null,
        codes: ["frontmatter.invalid-yaml"],
      });
    }
  });

  test("an indented --- inside a block scalar is text, not a closing edge", () => {
    expect(parseMarkdown(P, "---\nnotes: |\n  ---\n  kept\n---\nBody\n")).toMatchObject({
      frontmatter: { notes: "---\nkept\n" },
      issues: [],
    });
  });

  test("ordinary prose and thematic breaks are not frontmatter edges", () => {
    for (const text of ["# Title\n\n---\n\nMore\n", "Intro\n---\n", "----\nlonger rule\n", "...\nthinking\n", ""]) {
      expect(parseMarkdown(P, text)).toMatchObject({ frontmatter: null, issues: [] });
    }
  });

  test("property: never throws", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        parseMarkdown(P, `---\n${text}\n---\n`);
        parseMarkdown(P, text);
      }),
    );
  });
});
