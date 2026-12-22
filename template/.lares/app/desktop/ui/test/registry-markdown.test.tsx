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

/** The made-up vault of the built-app check (src/markdown-rich-self-test.tsx), read as the dashboard reads a vault. */
async function fixture() {
  const rich = await import("../src/markdown-rich-self-test.tsx");
  const { VaultContext } = await import("../src/vault.tsx");
  const { EMPTY_SETTINGS, SettingsProvider } = await import("../src/settings.tsx");
  const { ViewBody } = await import("../src/views/ViewKinds.tsx");
  const state = rich.richVault("areas/example/report.pdf");
  if (state.kind !== "ready") throw new Error("the made-up vault is not ready");
  const table = (view: typeof rich.REGISTRY_VIEW) =>
    renderToStaticMarkup(
      <VaultContext.Provider value={{ state, reload: () => {} }}>
        <SettingsProvider initial={EMPTY_SETTINGS} brainScope={null}>
          <ViewBody view={view} snapshot={state.snapshot} />
        </SettingsProvider>
      </VaultContext.Provider>,
    );
  return { rich, state, table };
}

describe("a registry's table", () => {
  test("draws bold, strike, code and links, resolved from the registry's file", async () => {
    const { rich, table } = await fixture();
    const out = table(rich.REGISTRY_VIEW);
    expect(out).toContain("<strong>QR on the templates:</strong>");
    // A relative link: the registry is areas/example/log.md, the note areas/example/notes/follow-up.md.
    expect(out).toMatch(/<a href="#\/notes\/areas\/example\/notes\/follow-up\.md"[^>]*>follow-up 2026-12-17<\/a>/);
    expect(out).toMatch(/<del class="[^"]*text-muted-foreground[^"]*">€40<\/del> €35 a sheet, about ~30 sheets/);
    expect(out).toContain('data-local-document="areas/example/report.pdf"');
    expect(out).toContain("<code");
    expect(out).toContain("<em>emphasis</em>");
    // https values and a link inside bold are chips; a link to a page that is not there is its words only.
    expect(out).toContain('data-external-link="github"');
    expect(out).toMatch(
      /<strong>Read <span>the spec <\/span><a [^>]*data-external-link="web"[^>]*>.*?<\/a> first<\/strong>/,
    );
    expect(out).toContain("no such page");
    expect(out).not.toContain("notes/missing.md");
    expect(out).not.toMatch(/\*\*|\]\(|`code`/);
  });

  test("the first column, which is a button, holds no link; bold still shows", async () => {
    const { rich, table } = await fixture();
    const buttons = [...table(rich.REGISTRY_VIEW).matchAll(/<button[^>]*data-open-record[^>]*>(.*?)<\/button>/g)];
    expect(buttons.length).toBe(4);
    for (const [, inner] of buttons) expect(inner).not.toMatch(/<a |<button/);
    expect(buttons.map((b) => b[1]).join("")).toContain("<strong>QR on the templates:</strong>");
    expect(buttons.map((b) => b[1]).join("")).toContain("Spec with a link inside");
  });

  test("sorts by the raw values, newest first, and keeps the status badges", async () => {
    const { rich, table } = await fixture();
    const out = table(rich.REGISTRY_VIEW);
    const order = [...out.matchAll(/data-open-record[^>]*>(.*?)<\/button>/g)].map((m) => m[1]?.replace(/<[^>]+>/g, ""));
    expect(order.map((t) => t?.slice(0, 8))).toEqual(["code and", "€40 €35 ", "Spec wit", "QR on th"]);
    expect(out.match(/data-status-tone/g)?.length).toBe(4);
    expect(out).not.toMatch(/data-status-tone[^>]*>[^<]*<(strong|a|del)/);
  });
});

describe("a dataset's table", () => {
  test("keeps the same characters as data", async () => {
    const { rich, table } = await fixture();
    const out = table(rich.DATASET_VIEW);
    expect(out).toContain("**not bold** and [not a link](notes/follow-up.md)");
    expect(out).toContain("~~not struck~~ and `not code`");
    expect(out).not.toMatch(/<(strong|del|code|em)[ >]/);
    expect(out).not.toContain("<a ");
  });
});

describe("the field of an item's record", () => {
  test("is Markdown for a registry row, data for a dataset row and a note", async () => {
    const { FieldText } = await import("../src/views/ItemSheet.tsx");
    const links = pathLinks(
      "areas/example/log.md",
      { notes: new Set(["areas/example/notes/follow-up.md"]), tables: new Map() },
      new Set(),
    );
    const value = "**bold** [source](notes/follow-up.md) ~~old~~";
    const registry = renderToStaticMarkup(<FieldText kind="registry" value={value} links={links} />);
    expect(registry).toContain("<strong>bold</strong>");
    expect(registry).toContain('<a href="#/notes/areas/example/notes/follow-up.md"');
    expect(registry).toContain("<del");
    for (const kind of ["dataset", "note"] as const)
      expect(renderToStaticMarkup(<FieldText kind={kind} value={value} links={links} />)).toBe(value);
  });
});

describe("links relative to the row's file", () => {
  test("the same target means another page from another file, and nothing from a file without it", () => {
    const targets = {
      notes: new Set(["areas/example/notes/follow-up.md", "areas/other/notes/follow-up.md"]),
      tables: new Map(),
    };
    const docs = new Set(["areas/example/files/report.pdf"]);
    const here = pathLinks("areas/example/log.md", targets, docs);
    const there = pathLinks("areas/other/log.md", targets, docs);
    expect(here("notes/follow-up.md")).toBe("#/notes/areas/example/notes/follow-up.md");
    expect(there("notes/follow-up.md")).toBe("#/notes/areas/other/notes/follow-up.md");
    expect(here("../other/notes/follow-up.md")).toBe("#/notes/areas/other/notes/follow-up.md");
    expect(here.document?.("files/report.pdf")).toBe("areas/example/files/report.pdf");
    expect(there.document?.("files/report.pdf")).toBeNull();
    expect(here("../../../escape.md")).toBeNull();
  });
});
