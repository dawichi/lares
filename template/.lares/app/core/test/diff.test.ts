import { expect, test } from "bun:test";
import { parseAddedLines, unquoteGitPath } from "../src/index.ts";

test("added lines carry new-file line numbers across hunks and files", () => {
  const diff = [
    "diff --git a/notes/a.md b/notes/a.md",
    "index 1111111..2222222 100644",
    "--- a/notes/a.md",
    "+++ b/notes/a.md",
    "@@ -2,0 +3,2 @@ heading",
    "+third",
    "+fourth",
    "@@ -10 +12 @@",
    "-old",
    "+++ not a header inside a hunk",
    "diff --git a/old.md b/old.md",
    "deleted file mode 100644",
    "--- a/old.md",
    "+++ /dev/null",
    "@@ -1 +0,0 @@",
    "-gone",
    'diff --git "a/sources/caf\\303\\251.md" "b/sources/caf\\303\\251.md"',
    "new file mode 100644",
    "--- /dev/null",
    '+++ "b/sources/caf\\303\\251.md"',
    "@@ -0,0 +1 @@",
    "+x",
  ].join("\n");
  expect(parseAddedLines(diff)).toEqual([
    {
      path: "notes/a.md",
      lines: [
        { line: 3, text: "third" },
        { line: 4, text: "fourth" },
        { line: 12, text: "++ not a header inside a hunk" },
      ],
    },
    { path: "sources/café.md", lines: [{ line: 1, text: "x" }] },
  ]);
});

test("unquoteGitPath decodes C-style escapes and UTF-8 octal bytes", () => {
  expect(unquoteGitPath('"a\\tb\\"c\\\\d"')).toBe('a\tb"c\\d');
  expect(unquoteGitPath('"\\342\\202\\254 receipt"')).toBe("€ receipt");
  expect(unquoteGitPath("plain")).toBe("plain");
});
