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
  notes: new Set(["areas/example/status.md", "areas/example/notes/follow-up.md"]),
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
