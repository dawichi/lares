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

  test("property: never throws", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        parseMarkdown(P, `---\n${text}\n---\n`);
        parseMarkdown(P, text);
      }),
    );
  });
});
