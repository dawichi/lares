import { describe, expect, test } from "bun:test";
import { buildSnapshot, contextEntries, vaultPath } from "@lares/core";
import { browseNotes, folderOptions, inFolder, ofKind, searchHits, stripMarkdown } from "../src/lib/knowledge-model.ts";

const files = new Map([
  [vaultPath("knowledge/craft/paper.md"), "# **Paper** proofs\n\n- [ ] Check the [muted green](proof.md) _twice_"],
  [vaultPath("about/profile.md"), "# Profile\n<!--\nhidden\n-->\n```text\n```\nDraws at home."],
  [vaultPath("knowledge/private/secret.md"), "# Secret\nmuted green"],
  [vaultPath("sources/_drop/raw.md"), "muted green"],
]);
const entries = contextEntries(buildSnapshot(files), files);

describe("readable text", () => {
  test("Markdown syntax is removed and words are kept", () => {
    expect(stripMarkdown("> - **bold** `code` [label](a_(b).md) ![alt](x.png)")).toBe("bold code label alt");
    expect(stripMarkdown("## [[target|shown]] and <https://example.org>")).toBe("shown and https://example.org");
    expect(stripMarkdown("| one | two |")).toBe("one · two");
    expect(stripMarkdown("| --- | :---: |")).toBe("");
    expect(stripMarkdown("keep snake_case_name and 2 * 3 * 4")).toBe("keep snake_case_name and 2 * 3 * 4");
  });
});

describe("knowledge list", () => {
  test("browsing lists eligible notes, knowledge first, with a line of body text", () => {
    expect(browseNotes(entries).map((h) => [h.path, h.title, h.excerpt])).toEqual([
      ["knowledge/craft/paper.md", "Paper proofs", "Check the muted green twice"],
      ["about/profile.md", "Profile", "Draws at home."],
    ]);
  });

  test("a search keeps the physical line and omits private and raw material", () => {
    expect(searchHits(entries, "muted green").map((h) => [h.path, h.line, h.excerpt])).toEqual([
      ["knowledge/craft/paper.md", 3, "Check the muted green twice"],
    ]);
    expect(searchHits(entries, "  ")).toEqual([]);
  });

  test("a match beyond the start of a long line is inside the snippet", () => {
    const long = new Map([[vaultPath("knowledge/long.md"), `# Long\n${"filler ".repeat(60)}needle`]]);
    const [hit] = searchHits(contextEntries(buildSnapshot(long), long), "needle");
    expect(hit?.excerpt.startsWith("…")).toBe(true);
    expect(hit?.excerpt).toContain("needle");
  });

  test("folders and kinds", () => {
    expect(folderOptions(entries)).toEqual([
      { folder: "about", count: 1 },
      { folder: "knowledge", count: 1 },
      { folder: "knowledge/craft", count: 1 },
    ]);
    expect(inFolder("knowledge/craft/paper.md", "knowledge")).toBe(true);
    expect(inFolder("knowledge-old/x.md", "knowledge")).toBe(false);
    expect(ofKind(entries, "records")).toEqual([]);
    expect(ofKind(entries, "notes")).toHaveLength(2);
  });
});
