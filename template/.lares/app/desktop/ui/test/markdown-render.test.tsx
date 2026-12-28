import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { pathLinks } from "../src/lib/path-links.ts";

// ipc.ts decides desktop or web from the page's origin when it loads: stand in for the desktop app's origin.
interface Stub {
  window?: unknown;
}
const stub = globalThis as Stub;
const before = stub.window;
beforeAll(() => {
  stub.window = {
    location: { protocol: "tauri:", host: "localhost", hash: "" },
    __TAURI__: { core: { invoke: () => Promise.resolve([]) } },
  };
});
afterAll(() => {
  if (before === undefined) delete stub.window;
  else stub.window = before;
});

const NOTES = {
  notes: new Set(["areas/example/status.md", "areas/example/notes/follow-up.md", "areas/example/notes/notes_(v2).md"]),
  tables: new Map(),
};
const DOCS = new Set(["areas/example/files/report.pdf"]);
const links = pathLinks("areas/example/status.md", NOTES, DOCS);

async function html(text: string) {
  const { Markdown } = await import("../src/markdown.tsx");
  return renderToStaticMarkup(<Markdown text={text} links={links} />);
}

describe("nested marks render", () => {
  test("a link inside bold is an anchor inside <strong>, with no raw markup", async () => {
    const out = await html("**Reference diagram: [Main picture](https://example.com/diagram)** (shared)");
    expect(out).toMatch(/<strong>Reference diagram: <span>Main picture <\/span><a [^>]*data-external-link="web"/);
    expect(out).not.toContain("](");
    expect(out).not.toContain("**");
  });

  test("a vault link inside emphasis, code inside emphasis, a document inside strike", async () => {
    const out = await html(
      "*see [the follow-up](notes/follow-up.md)* and *run `lares doctor`* and ~~[report](files/report.pdf)~~",
    );
    expect(out).toContain('<em>see <a href="#/notes/areas/example/notes/follow-up.md"');
    expect(out).toContain("<em>run <code");
    expect(out).toMatch(
      /<del class="[^"]*text-muted-foreground[^"]*"><span>report <\/span><button[^>]*data-local-document=/,
    );
  });

  test("strike is a muted <del>; a single tilde and an unclosed pair stay as written", async () => {
    const out = await html("~~€40~~ €35, about ~30 and ~~unclosed");
    expect(out).toMatch(/<del class="[^"]*text-muted-foreground[^"]*">€40<\/del> €35, about ~30 and ~~unclosed/);
    expect(out.match(/<del/g)?.length).toBe(1);
  });

  test("a link's words never hold another anchor", async () => {
    const out = await html("[see https://example.com/x here](notes/follow-up.md)");
    expect(out.match(/<a /g)?.length).toBe(1);
    expect(out).toContain("see https://example.com/x here");
  });
});

describe("block quotes render", () => {
  test("a <blockquote> with no > marker, holding bold, a link and a list", async () => {
    const out = await html(
      "> **Last update: 2026-12-21**, after the [follow-up](notes/follow-up.md).\n> - one\n> - two",
    );
    expect(out).toContain("<blockquote");
    expect(out).toContain("border-l-2");
    expect(out).toContain("<strong>Last update: 2026-12-21</strong>");
    expect(out).toContain('<a href="#/notes/areas/example/notes/follow-up.md"');
    expect(out).toContain("<ul");
    expect(out).not.toContain("&gt;");
  });

  test("a quoted table is a table; a quote with text keeps the reading measure, one with a table does not", async () => {
    const text = await html("> just words");
    expect(text).toMatch(/<blockquote class="[^"]*max-w-\(--md-measure\)/);
    const table = await html("> | a | b |\n> |---|---|\n> | **1** | [n](notes/follow-up.md) |");
    expect(table).toContain("<table");
    expect(table).toContain("<strong>1</strong>");
    expect(table).toMatch(/<blockquote class="[^"]*max-w-full/);
    expect(table).not.toMatch(/<blockquote class="[^"]*max-w-\(--md-measure\)/);
  });
});

describe("a wrapped list item renders as one item (v0.5.4)", () => {
  test("hard-wrapped bullets are two items, each one paragraph of text, with their marks across the wrap", async () => {
    const out = await html(
      [
        "- Check the **garden",
        "  gate** while a",
        "  [follow-up](notes/follow-up.md) is open.",
        "- Walk to the shed",
        "through the orchard.",
      ].join("\n"),
    );
    expect(out.match(/<ul/g)?.length).toBe(1);
    expect(out.match(/<li/g)?.length).toBe(2);
    expect(out).toContain("<strong>garden gate</strong>");
    expect(out).toContain('<a href="#/notes/areas/example/notes/follow-up.md"');
    expect(out).toContain("Walk to the shed through the orchard.");
    expect(out).not.toContain("<p");
  });

  test("an ordered item and a task item join their wrapped lines, and the task keeps its box", async () => {
    const ordered = await html("1. first step and\n   its second line\n2. next");
    expect(ordered).toContain("<ol");
    expect(ordered.match(/<li/g)?.length).toBe(2);
    expect(ordered).toContain("first step and its second line");
    const task = await html("- [x] done and\n  checked\n- [ ] open");
    expect(task.match(/<li/g)?.length).toBe(2);
    expect(task).toContain('aria-label="done"');
    expect(task).toContain("done and checked");
  });

  test("a heading after a wrapped item is not part of it", async () => {
    const out = await html("- one\n  wrapped\n## Next");
    expect(out.match(/<li/g)?.length).toBe(1);
    expect(out).toContain("<h3");
    expect(out).toContain("one wrapped");
  });
});

describe("table cells measure by what is visible", () => {
  test("a bold or linked cell that is short to read stays on one line", async () => {
    const out = await html(
      [
        "| Name | Note |",
        "|---|---|",
        "| **bold** and `code` | [A short name](notes/follow-up.md) |",
        "| [A long visible phrase that cannot stay on one line](notes/follow-up.md) | x |",
      ].join("\n"),
    );
    const cells = [...out.matchAll(/<td class="([^"]*)"/g)].map((m) => m[1] ?? "");
    expect(cells[0]).toContain("whitespace-nowrap");
    expect(cells[1]).toContain("whitespace-nowrap");
    expect(cells[2]).toContain("wrap-break-word");
    expect(cells[3]).toContain("whitespace-nowrap");
  });
});

describe("ordered lists show their numbers (issue 22)", () => {
  test("a list that starts at 3 or at a year carries start", async () => {
    expect(await html("3. three\n4. four")).toMatch(/<ol start="3"/);
    expect(await html("2026. Was a good year")).toMatch(/<ol start="2026"/);
    expect(await html("1. one\n2. two")).not.toContain("start=");
    expect(await html("- one\n- two")).not.toContain("start=");
  });

  test("steps separated by blank lines are one list with every item, not three lists that each show 1", async () => {
    const out = await html("1. First\n\n2. Second\n\n3. Third");
    expect(out.match(/<ol/g)?.length).toBe(1);
    expect(out.match(/<li/g)?.length).toBe(3);
    expect(out).not.toContain("start=");
  });

  test("after a step's own paragraph the next list resumes at its own number", async () => {
    const out = await html("1. One\n\nA note on step one.\n\n2. Two");
    expect(out.match(/<ol/g)?.length).toBe(2);
    expect(out).toMatch(/<ol start="2"/);
  });

  test("a task item keeps its box in a numbered list", async () => {
    const out = await html("3. [x] done\n4. [ ] open");
    expect(out).toMatch(/<ol start="3"/);
    expect(out).toContain('aria-label="done"');
  });
});

describe("links with parentheses render whole (issue 22)", () => {
  test("a vault note with parentheses in its name is an anchor to that note, with no raw markup left", async () => {
    const out = await html("See [the notes](notes/notes_(v2).md) today.");
    expect(out).toContain('<a href="#/notes/areas/example/notes/notes_(v2).md"');
    expect(out).toContain("the notes</a>");
    expect(out).not.toContain("](");
    expect(out).toContain("today.");
  });

  test("a Wikipedia address in a link or bare is one chip to the whole address", async () => {
    const address = "https://en.wikipedia.org/wiki/Rust_(programming_language)";
    for (const text of [`[Rust](${address}) is`, `${address} is`, `<${address}> is`]) {
      const out = await html(text);
      expect(out.match(/data-external-link/g)?.length).toBe(1);
      expect(out).toContain(`href="${address}"`);
      expect(out).not.toContain("programming_language)</");
      expect(out).toMatch(/ is<\/p><\/div>$/);
    }
  });

  test("a link in parentheses keeps the closing one outside the anchor", async () => {
    const out = await html("(see [follow-up](notes/follow-up.md))");
    expect(out).toContain('<a href="#/notes/areas/example/notes/follow-up.md"');
    expect(out).toContain("follow-up</a>)");
  });
});

describe("inline code is its own style (issue 22)", () => {
  test("inline code carries md-code and none of the old utility classes", async () => {
    const out = await html("Run `lares doctor` now");
    expect(out).toContain('<code class="md-code">lares doctor</code>');
    expect(out).not.toContain("bg-muted");
  });

  test("code keeps its place inside links, bold, emphasis, strike and a table cell", async () => {
    const out = await html(
      "**`a`** *`b`* ~~`c`~~ [`d`](notes/follow-up.md)\n\n| Name | Note |\n|---|---|\n| `e` | `f` and **g** |",
    );
    expect(out.match(/<code class="md-code">/g)?.length).toBe(6);
    expect(out).toMatch(/<strong><code class="md-code">a<\/code><\/strong>/);
    expect(out).toMatch(/<del [^>]*><code class="md-code">c<\/code><\/del>/);
    expect(out).toMatch(/<a [^>]*><code class="md-code">d<\/code><\/a>/);
    expect(out).toMatch(/<td [^>]*><code class="md-code">e<\/code><\/td>/);
  });

  test("a fenced block is a <pre> with no md-code, even when it holds backticks, and nothing in it is parsed", async () => {
    const out = await html("```\nrun `x` and **y**\n```\n\nthen `z`");
    expect(out).toMatch(/<pre class="[^"]*">run `x` and \*\*y\*\*<\/pre>/);
    expect(out.match(/md-code/g)?.length).toBe(1);
    expect(out).not.toMatch(/<pre[^>]*md-code/);
    expect(out).not.toMatch(/<pre[^>]*><code/);
  });

  test("a chip and a document chip never hold md-code", async () => {
    const out = await html("[Ticket](https://github.com/example-org/example-repo/issues/12) [r](files/report.pdf)");
    expect(out).toContain("data-external-link");
    expect(out).toContain("data-local-document");
    expect(out).not.toContain("md-code");
  });

  test("table widths are unchanged: a short cell with code stays on one line", async () => {
    const out = await html("| Name | Note |\n|---|---|\n| `short` | `x` |");
    const cells = [...out.matchAll(/<td class="([^"]*)"/g)].map((m) => m[1] ?? "");
    expect(cells).toHaveLength(2);
    for (const cell of cells) expect(cell).toContain("whitespace-nowrap");
  });
});
