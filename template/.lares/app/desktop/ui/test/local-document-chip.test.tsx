import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { resolveLocalDocument } from "../src/lib/local-documents.ts";
import { resolveLink } from "../src/lib/vault-links.ts";

// ipc.ts decides desktop or web from the page's origin when it loads: stand in for the desktop app's origin.
interface Stub {
  window?: unknown;
}
const stub = globalThis as Stub;
const before = stub.window;
let listing: Record<string, { path: string; kind: "file" | "directory"; size: number }[]> = {};
beforeAll(() => {
  stub.window = {
    location: { protocol: "tauri:", host: "localhost", hash: "" },
    __TAURI__: {
      core: {
        invoke: (_command: string, args?: Record<string, unknown>) =>
          Promise.resolve(listing[String(args?.["path"])] ?? []),
      },
    },
  };
});
afterAll(() => {
  if (before === undefined) delete stub.window;
  else stub.window = before;
});

const DOCS = new Set(["areas/car/pages/costs.pdf", "areas/car/files/policy.pdf", "areas/car/files/photo.webp"]);
const NOTES = { notes: new Set(["areas/car/status.md", "areas/car/pages/detail.md"]), tables: new Map() };

/** The links of the Markdown in the file at `from`, the way the views build them. */
const linksFor = (from: string, documents: ReadonlySet<string> = DOCS) =>
  Object.assign((target: string) => resolveLink(from, target, NOTES), {
    document: (target: string) => resolveLocalDocument(from, target, documents),
  });

async function render(text: string, from: string, documents?: ReadonlySet<string>) {
  const { Markdown } = await import("../src/markdown.tsx");
  return renderToStaticMarkup(<Markdown text={text} links={linksFor(from, documents)} />);
}

describe("a local document link", () => {
  test("is a button with the real file name, a file icon and an accessible name", async () => {
    const out = await render("See [the policy](../files/policy.pdf) now.", "areas/car/pages/costs.md");
    expect(out).toContain('data-local-document="areas/car/files/policy.pdf"');
    expect(out).toContain('aria-label="Open policy.pdf"');
    expect(out).toContain('type="button"');
    expect(out).toContain("<svg");
    expect(out).toContain("policy.pdf</span>");
    // The author's words stay in front; the raw target is not shown.
    expect(out).toContain("the policy");
    expect(out).not.toContain("../files");
    expect(out).not.toContain("<a ");
    expect(out).not.toContain("data-document-checked");
  });

  test("resolves from the page file in a paragraph, a list, a task, a table cell and a heading", async () => {
    const md = [
      "## Files [scan](photo.webp)",
      "",
      "- [a](costs.pdf)",
      "- [ ] [b](costs.pdf)",
      "",
      "| What | File |",
      "| --- | --- |",
      "| Costs | [c](costs.pdf) |",
    ].join("\n");
    const out = await render(md.replace("photo.webp", "../files/photo.webp"), "areas/car/pages/costs.md");
    expect(out.match(/data-local-document="areas\/car\/pages\/costs\.pdf"/g)?.length).toBe(3);
    expect(out).toContain('data-local-document="areas/car/files/photo.webp"');
    expect(out).toMatch(/<td[^>]*><span>c <\/span><button[^>]*data-local-document="areas\/car\/pages\/costs\.pdf"/);
  });

  test("the same link means another file from the status note's folder: a composed page does not read status.md's", async () => {
    const status = await render("[costs](costs.pdf)", "areas/car/status.md");
    expect(status).not.toContain("data-local-document");
    expect(status).toContain("<span>costs</span>");
    const page = await render("[costs](costs.pdf)", "areas/car/pages/costs.md");
    expect(page).toContain('data-local-document="areas/car/pages/costs.pdf"');
  });

  test("a chip shows the file name alone when the link text is the name", async () => {
    const out = await render("[costs.pdf](costs.pdf)", "areas/car/pages/costs.md");
    expect(out).toContain('aria-label="Open costs.pdf"');
    expect(out).not.toContain("<span>costs.pdf </span>");
  });

  test("a missing, unsupported, absolute or escaping link stays plain text", async () => {
    const md =
      "[a](missing.pdf) [b](notes.docx) [c](/etc/hosts.txt) [d](../../../../x.pdf) [e](C:\\x.pdf) [f](../../../sources/a.pdf)";
    const out = await render(md, "areas/car/pages/costs.md");
    expect(out).not.toContain("data-local-document");
    expect(out).not.toContain("<button");
    expect(out).not.toContain("<a ");
    for (const word of ["a", "b", "c", "d", "e", "f"]) expect(out).toContain(`<span>${word}</span>`);
  });

  test("web mode lists no documents, so a link to a PDF stays plain text", async () => {
    const out = await render("[costs](costs.pdf)", "areas/car/pages/costs.md", new Set());
    expect(out).not.toContain("data-local-document");
    expect(out).toContain("<span>costs</span>");
  });

  test("existing links keep working: a page opens in the dashboard, https is the external chip", async () => {
    const out = await render("[detail](detail.md) and <https://example.com/x>", "areas/car/pages/costs.md");
    expect(out).toContain('<a href="#/notes/areas/car/pages/detail.md"');
    expect(out).toContain("data-external-link=");
    expect(out).not.toContain("data-local-document");
  });
});

describe("the desktop listing", () => {
  test("keeps the paths of documents only: no protected folder, no unsupported file, no content", async () => {
    listing = {
      "": [
        { path: "areas", kind: "directory", size: 0 },
        { path: "private", kind: "directory", size: 0 },
        { path: "sources", kind: "directory", size: 0 },
        { path: "scan.PNG", kind: "file", size: 10 },
        { path: "budget.docx", kind: "file", size: 10 },
        { path: "manifest.md", kind: "file", size: 10 },
      ],
      areas: [
        { path: "areas/car", kind: "directory", size: 0 },
        { path: "areas/.cache", kind: "directory", size: 0 },
      ],
      "areas/car": [
        { path: "areas/car/policy.pdf", kind: "file", size: 20 },
        { path: "areas/car/local-only", kind: "directory", size: 0 },
        { path: "areas/car/notes.txt", kind: "file", size: 20 },
        { path: "areas/car/status.md", kind: "file", size: 20 },
      ],
      "areas/car/local-only": [{ path: "areas/car/local-only/id.png", kind: "file", size: 20 }],
      "areas/.cache": [{ path: "areas/.cache/a.pdf", kind: "file", size: 1 }],
      private: [{ path: "private/a.pdf", kind: "file", size: 1 }],
      sources: [{ path: "sources/receipts", kind: "directory", size: 0 }],
      "sources/receipts": [
        { path: "sources/receipts/sample.pdf", kind: "file", size: 1 },
        { path: "sources/receipts/export.csv", kind: "file", size: 1 },
      ],
    };
    const { TauriVaultReader } = await import("../src/tauri-reader.ts");
    const reader = new TauriVaultReader();
    const files = await reader.listFiles();
    expect([...reader.documents].sort()).toEqual(["areas/car/policy.pdf", "scan.PNG", "sources/receipts/sample.pdf"]);
    // The notes the dashboard reads are unchanged: Markdown only, and no document among them.
    expect([...files].sort()).toEqual(["areas/car/status.md", "manifest.md"]);
  });
});
