/**
 * Self-test for rich Markdown in the built app (v0.5.3): nested marks, strike, block quotes, and the Markdown text of
 * a registry's rows in a table view and its record sheet. It renders the real components with React into a temporary,
 * isolated fixture in the live document (so the real stylesheet, fonts and themes apply), over a small made-up vault
 * built in memory (`richVault()`), clicks and measures them, and removes the fixture again. It writes nothing to the
 * brain; a click on a link asks the app to open nothing (`--self-test`).
 *
 * `checkRichMarkdown()` returns the same `{ name, ok, detail }` records as the other self-tests and is run by the
 * walkthrough (self-test.ts, `checkViews`). On desktop the registry links to the fictional PDF that
 * scripts/selftest-vault.ts creates, so a click on its chip is checked by the app's own opener, which opens nothing in a
 * self-test; the made-up registry is placed in that document's folder, in memory only. A click on a link anywhere in
 * the fixture, or in a sheet it opens, is stopped from navigating, so the walkthrough stays on its page.
 */
import {
  agendaRecords,
  buildSnapshot,
  type VaultPath,
  type VaultSnapshot,
  type ViewRecord,
  vaultPath,
} from "@lares/core";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "./components/ui/tooltip.tsx";
import { DESKTOP } from "./ipc.ts";
import { Markdown } from "./markdown.tsx";
import { EMPTY_SETTINGS, SettingsProvider } from "./settings.tsx";
import { TauriVaultReader } from "./tauri-reader.ts";
import { VaultContext, type VaultState } from "./vault.tsx";
import { ItemSheet } from "./views/ItemSheet.tsx";
import { ViewBody } from "./views/ViewKinds.tsx";

export interface RichMarkdownCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

// ---------------------------------------------------------------------------------------------------------------
// The made-up vault: one registry (Markdown text), one dataset (data) and the files the registry links to.
// ---------------------------------------------------------------------------------------------------------------

/** Where the made-up files live, and the document the registry links to. */
export interface RichLayout {
  /** The folder of the registry, the note it links to and the dataset. */
  readonly folder: string;
  /** The vault path of the document the registry links to, or null when it links to none that exists. */
  readonly document: string | null;
}

/** The layout around a document of the brain (the made-up files go in its folder) or, with none, a made-up folder. */
export function richLayout(document: string | null): RichLayout {
  return { folder: document === null ? "areas/example" : document.split("/").slice(0, -1).join("/"), document };
}

const at = (layout: RichLayout, path: string) => (layout.folder === "" ? path : `${layout.folder}/${path}`);

/** The vault path of the registry, the note it links to and the dataset's file. */
export function richPaths(layout: RichLayout) {
  return {
    registry: at(layout, "log.md"),
    note: at(layout, "notes/follow-up.md"),
    csv: at(layout, "data/costs.csv"),
    /** The dashboard address of the note, as a link in the registry resolves. */
    noteHref: `#/notes/${at(layout, "notes/follow-up.md")}`,
  };
}

function richFiles(layout: RichLayout): Readonly<Record<string, string>> {
  const paths = richPaths(layout);
  // A link to a document is the document's own name, as written from its folder; with none, a name that is not listed.
  const report = layout.document === null ? "files/report.pdf" : (layout.document.split("/").at(-1) ?? "");
  return {
    ".lares/schemas/registries/example-log.schema.json": JSON.stringify({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      $id: "lares:registries/example-log",
      title: "Example log row",
      type: "object",
      required: ["id", "date", "decision", "source", "status"],
      properties: {
        id: { type: "string" },
        date: {
          type: "string",
          format: "date",
          "lares:agenda": { label: "decision", status: "status", open: ["open"] },
        },
        decision: { type: "string", minLength: 1 },
        why: { type: "string" },
        source: { type: "string", minLength: 1 },
        status: { enum: ["open", "done"] },
      },
    }),
    ".lares/schemas/datasets/example-costs.resource.json": JSON.stringify({
      name: "example-costs",
      path: paths.csv,
      schema: {
        fields: [
          { name: "id", type: "string" },
          { name: "note", type: "string" },
          { name: "amount", type: "number" },
        ],
      },
    }),
    [paths.registry]: [
      "---",
      "type: registry",
      "schema: example-log",
      "---",
      "",
      "# Example log",
      "",
      "| id | date | decision | why | source | status |",
      "|---|---|---|---|---|---|",
      "| EX-001 | 2026-12-17 | **QR on the templates:** the QR carries the questionnaire ID | Scans read the ID | [follow-up 2026-12-17](notes/follow-up.md) | open |",
      `| EX-002 | 2026-12-19 | ~~€40~~ €35 a sheet, about ~30 sheets |  | [the report](${report}) | done |`,
      "| EX-003 | 2026-12-18 | **Spec with [a link](https://example.com/spec) inside** | **Read [the spec](https://example.com/spec) first** | [Ticket](https://github.com/example-org/example-repo/issues/12) | open |",
      "| EX-004 | 2026-12-20 | `code` and *emphasis* in a row | Keep the *old* layout | [no such page](notes/missing.md) | open |",
    ].join("\n"),
    [paths.note]: "# Follow-up\n\nA made-up note.\n",
    [paths.csv]: [
      "id,note,amount",
      "C-1,**not bold** and [not a link](notes/follow-up.md),12.5",
      "C-2,~~not struck~~ and `not code`,3",
    ].join("\n"),
  };
}

let made: { readonly state: VaultState; readonly layout: RichLayout } | undefined;
/** The made-up vault of this run: the fixtures and the views they show share it. */
const current = () => {
  if (made === undefined) throw new Error("the made-up vault was not made");
  return made;
};

/** The made-up vault as the dashboard holds it once read: a snapshot, its files and the documents the app lists. */
export function richVault(document: string | null = null): VaultState {
  const layout = richLayout(document);
  const files = new Map(Object.entries(richFiles(layout)).map(([path, text]) => [vaultPath(path), text])) as Map<
    VaultPath,
    string
  >;
  return {
    kind: "ready",
    snapshot: buildSnapshot(files),
    files,
    documents: new Set(document === null ? [] : [document]),
    name: "Example",
    today: "2026-12-22",
    checked: 0,
  };
}

/** Select the known good fixture. The same folder deliberately contains a renamed executable. */
async function liveDocument(): Promise<string | null> {
  if (!DESKTOP) return null;
  const reader = new TauriVaultReader();
  await reader.listFiles();
  const receipt = "areas/hobby/receipts/sample.pdf";
  return reader.documents.has(receipt) ? receipt : null;
}

const view = (name: string, source: ViewRecord["source"], table: NonNullable<ViewRecord["table"]>): ViewRecord => ({
  name,
  path: vaultPath(`.lares/views/${name}.view.yaml`),
  title: name,
  placement: "page",
  source,
  kind: "table",
  table,
});

/** The registry's table: Markdown in the first column too, sorted by date, newest first. */
export const REGISTRY_VIEW = view(
  "example-log",
  { registry: "example-log" },
  {
    columns: [{ field: "decision" }, { field: "why" }, { field: "source" }, { field: "status" }, { field: "date" }],
    sort: [{ field: "date", order: "desc" }],
  },
);

/** The dataset's table: the same characters, but they are data. */
export const DATASET_VIEW = view(
  "example-costs",
  { dataset: "example-costs" },
  { columns: [{ field: "note" }, { field: "id" }] },
);

// ---------------------------------------------------------------------------------------------------------------
// The fixture: real components, in the live document, out of sight.
// ---------------------------------------------------------------------------------------------------------------

interface Fixture {
  readonly host: HTMLElement;
  readonly stage: HTMLElement;
  /** A block of exactly 72ch in the stage's text size: the reading measure, in pixels. */
  readonly measure: number;
  readonly dispose: () => void;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function until<T>(probe: () => T | null | undefined | false): Promise<T | null> {
  for (let i = 0; i < 100; i++) {
    const value = probe();
    if (value !== null && value !== undefined && value !== false) return value;
    await sleep(30);
  }
  return null;
}

/** What a link click is stopped from following: the fixture, and the sheets it opens. */
const GUARDED = "[data-rich-markdown-fixture], [data-record-sheet], [data-item-sheet]";

/**
 * Mounts `node` in a stage `width` px wide. The host is laid out but out of sight and out of reach. The settings
 * provider applies the built-in preferences to the document while it is mounted; `dispose` puts the theme and the
 * density back as they were, so the walkthrough is left as it was.
 */
function mount(width: number, node: ReactNode): Fixture {
  const html = document.documentElement;
  const theme = html.dataset["theme"];
  const density = html.dataset["density"];
  const host = document.createElement("div");
  host.setAttribute("data-rich-markdown-fixture", "");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = "position:fixed;top:0;left:-20000px;visibility:hidden;";
  const stage = document.createElement("div");
  stage.className = "flex flex-col bg-background text-foreground";
  stage.style.width = `${width}px`;
  const probe = document.createElement("div");
  probe.style.cssText = "width:72ch;height:0;";
  host.append(stage, probe);
  document.body.append(host);
  // A click on a link must not take the walkthrough to another page: the default action is cancelled, after the
  // page's own handlers ran. A sheet is drawn outside the host, in the body, so the listener is on the document.
  const guard = (event: MouseEvent) => {
    const target = event.target;
    if (target instanceof Element && target.closest("a") && target.closest(GUARDED) !== null) event.preventDefault();
  };
  document.addEventListener("click", guard);
  const root = createRoot(stage);
  flushSync(() =>
    root.render(
      <VaultContext.Provider value={{ state: current().state, reload: () => {} }}>
        <SettingsProvider initial={EMPTY_SETTINGS} brainScope={null}>
          <TooltipProvider delayDuration={300}>{node}</TooltipProvider>
        </SettingsProvider>
      </VaultContext.Provider>,
    ),
  );
  return {
    host,
    stage,
    get measure() {
      return probe.getBoundingClientRect().width;
    },
    dispose: () => {
      flushSync(() => root.unmount());
      document.removeEventListener("click", guard);
      host.remove();
      if (theme === undefined) delete html.dataset["theme"];
      else html.dataset["theme"] = theme;
      if (density === undefined) delete html.dataset["density"];
      else html.dataset["density"] = density;
    },
  };
}

const all = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll<HTMLElement>(selector));
const text = (el: Element | null | undefined) => el?.textContent ?? "";
const px = (n: number) => `${Math.round(n)}px`;
/** Sub-pixel rounding and borders: a box this close to a limit is on it. */
const EPSILON = 1.5;
const sheet = () => document.querySelector<HTMLElement>("[data-record-sheet]");

function pressEscape() {
  const target = document.activeElement ?? document.body;
  target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
}

async function closeSheet(): Promise<boolean> {
  if (sheet() === null) return true;
  pressEscape();
  return (await until(() => sheet() === null)) !== null;
}

type Verdict = string | null;

async function run(
  name: string,
  width: number,
  node: ReactNode,
  check: (fixture: Fixture) => Verdict | Promise<Verdict>,
): Promise<RichMarkdownCheck> {
  let fixture: Fixture | null = null;
  try {
    fixture = mount(width, node);
    await document.fonts?.ready;
    await sleep(30);
    const problem = await check(fixture);
    return { name, ok: problem === null, detail: problem ?? `${width}px wide` };
  } catch (error) {
    return { name, ok: false, detail: error instanceof Error ? error.message : String(error) };
  } finally {
    await closeSheet();
    fixture?.dispose();
  }
}

const registryTable = (snapshot: VaultSnapshot) => <ViewBody view={REGISTRY_VIEW} snapshot={snapshot} />;
const datasetTable = (snapshot: VaultSnapshot) => <ViewBody view={DATASET_VIEW} snapshot={snapshot} />;

/** The row of a registry table by the id in its date-free first cell: the cells of `tr`, by column order. */
const rowWith = (root: ParentNode, needle: string): HTMLElement | undefined =>
  all(root, "[data-view-row]").find((tr) => text(tr).includes(needle));

/** The links an element holds that run an action: anchors and buttons. */
const controls = (el: ParentNode) => all(el, "a, button");

/** Relative luminance and contrast of two `rgb()`/`rgba()` colours (WCAG 2.x). */
function channels(color: string): [number, number, number, number] | null {
  const m = /rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+%?))?\s*\)/.exec(color);
  if (m === null) return null;
  const alpha = m[4] === undefined ? 1 : m[4].endsWith("%") ? Number.parseFloat(m[4]) / 100 : Number.parseFloat(m[4]);
  return [Number(m[1]), Number(m[2]), Number(m[3]), alpha];
}
function luminance([r, g, b]: [number, number, number, number]): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
function contrast(a: string, b: string): number | null {
  const ca = channels(a);
  const cb = channels(b);
  if (ca === null || cb === null) return null;
  const [hi, lo] = [luminance(ca), luminance(cb)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** The background a box actually sits on: the nearest ancestor with an opaque background. */
function backgroundOf(el: Element): string {
  for (let e: Element | null = el; e !== null; e = e.parentElement) {
    const c = channels(getComputedStyle(e).backgroundColor);
    if (c !== null && c[3] >= 1) return getComputedStyle(e).backgroundColor;
  }
  return "rgb(255, 255, 255)";
}

const NOTE = [
  "**Reference diagram: [Main picture](https://example.com/diagram)** (shared with the team).",
  "",
  "> **Last update: 2026-12-21**, after the [follow-up](notes/follow-up.md). ~~Rewritten~~ Kept after each meeting.",
  "> - a quoted item",
  "> - and another",
  "",
  "~~€40~~ €35, about ~30 items.",
].join("\n");

const WRAPPED_LIST = [
  "- Check the **garden",
  "  gate** while a",
  "  [follow-up](notes/follow-up.md) is open.",
  "- Walk through",
  "the orchard.",
  "- A third item.",
  "",
  "1. First step and",
  "   its second line",
  "2. Second step",
  "",
  "- [x] Done and",
  "  checked",
  "- [ ] Open and",
  "  waiting",
  "",
  "> - Quoted item",
  ">   that wraps",
  "> - Another one",
  "",
  "## After the list",
  "",
  "A paragraph after a blank line.",
].join("\n");

const QUOTED_TABLE = [
  "> | One | Two | Three | Four | Five |",
  "> |---|---|---|---|---|",
  "> | A first cell with some words | A second cell with some words | A third cell with some words | A fourth cell with some words | A fifth cell with some words |",
].join("\n");

const STRIKE_CELL = "Cancelled by the supplier";
const COMPACT_TABLE = [
  "| Item | Note |",
  "|---|---|",
  `| ~~${STRIKE_CELL}~~ | ${"A long description of what happened, written as a full sentence, so that it has to wrap. ".repeat(3)} |`,
].join("\n");

/** Light and dark, one after the other: the page's own switch (`data-theme`), as Settings sets it. */
async function inBothThemes<T>(measure: (theme: "light" | "dark") => T): Promise<Record<"light" | "dark", T>> {
  const html = document.documentElement;
  const before = html.dataset["theme"];
  try {
    const out = {} as Record<"light" | "dark", T>;
    for (const theme of ["light", "dark"] as const) {
      html.dataset["theme"] = theme;
      await sleep(30);
      out[theme] = measure(theme);
    }
    return out;
  } finally {
    if (before === undefined) delete html.dataset["theme"];
    else html.dataset["theme"] = before;
  }
}

/**
 * Renders rich Markdown in the built app and checks what only a browser can: the marks and links it draws, the
 * registry's cells and sheet, clicks on links against clicks on the row, nested controls, widths and both themes.
 */
export async function checkRichMarkdown(): Promise<RichMarkdownCheck[]> {
  const pageBefore = document.documentElement.scrollWidth;
  const results: RichMarkdownCheck[] = [];
  // On desktop the registry links to a real document of this brain, so the app's own opener can check the chip.
  const doc = await liveDocument().catch(() => null);
  const layout = richLayout(doc);
  const paths = richPaths(layout);
  made = { state: richVault(doc), layout };
  const { state } = made;
  const snapshot = state.kind === "ready" ? state.snapshot : null;
  if (snapshot === null) return [{ name: "the made-up vault is read", ok: false, detail: "no snapshot" }];
  const noteLink = `a[href="${paths.noteHref}"]`;
  const links = (target: string) => (target === "notes/follow-up.md" ? paths.noteHref : null);
  if (DESKTOP && doc === null)
    results.push({
      name: "the app lists a local document to check a document chip against",
      ok: false,
      detail: "no PDF or image in the brain",
    });

  // A note: bold around a link, a quotation, strike.
  results.push(
    await run(
      "a note: a link inside bold is a link; a quotation has no > and holds bold, a link and a list",
      900,
      <Markdown text={NOTE} links={links} />,
      (f) => {
        const strong = f.stage.querySelector("p strong");
        if (strong === null || !text(strong).startsWith("Reference diagram: "))
          return `the bold text is "${text(strong)}"`;
        if (strong.querySelector("a[data-external-link]") === null) return "no link chip inside the bold text";
        const quote = f.stage.querySelector("blockquote");
        if (quote === null) return "no block quote";
        if (text(quote).includes(">")) return `the quotation shows a ">": ${text(quote).slice(0, 40)}`;
        if (quote.querySelector("strong") === null) return "no bold text in the quotation";
        if (quote.querySelector(noteLink) === null) return "no link in the quotation";
        if (quote.querySelectorAll("li").length !== 2) return "the quoted list does not have two items";
        if (quote.querySelector("del") === null) return "no strike inside the quotation";
        const raw = /\*\*|~~~|\]\(|^>/m.exec(text(f.stage));
        if (raw !== null) return `raw markup left on the page: "${raw[0]}"`;
        if (!text(f.stage).includes("about ~30 items")) return "a single ~ was changed";
        return null;
      },
    ),
  );

  // A list item that is wrapped over several lines is one item (v0.5.4), in a note and in a quotation.
  results.push(
    await run(
      "a wrapped list item is one item with its marks and checkbox; blank lines and blocks end the list",
      900,
      <Markdown text={WRAPPED_LIST} links={links} />,
      (f) => {
        const lists = all(f.stage, "ul, ol");
        const bullets = lists.find((l) => l.tagName === "UL" && text(l).includes("garden"));
        if (bullets === undefined) return `no bulleted list among ${lists.length} lists`;
        const items = all(bullets, ":scope > li");
        if (items.length !== 3) return `the wrapped bullets are ${items.length} items, not 3`;
        if (text(items[0]).trim() !== "Check the garden gate while a follow-up is open.")
          return `the first bullet reads "${text(items[0])}"`;
        if (text(items[0]?.querySelector("strong")) !== "garden gate") return "bold does not span the wrap";
        if (items[0]?.querySelector(noteLink) === null) return "the link that spans the wrap is not a link";
        if (text(items[1]).trim() !== "Walk through the orchard.") return `the lazy line reads "${text(items[1])}"`;
        const steps = lists.find((l) => l.tagName === "OL");
        if (steps === undefined || all(steps, ":scope > li").length !== 2) return "the ordered list is not two items";
        if (text(all(steps, ":scope > li")[0]).trim() !== "First step and its second line")
          return `the first step reads "${text(all(steps, ":scope > li")[0])}"`;
        const tasks = lists.find((l) => l.querySelector('[role="img"]') !== null && l !== bullets);
        const boxes = tasks === undefined ? [] : all(tasks, '[role="img"]');
        if (
          boxes.length !== 2 ||
          boxes[0]?.getAttribute("aria-label") !== "done" ||
          boxes[1]?.getAttribute("aria-label") !== "not done"
        )
          return `the task list has ${boxes.length} boxes`;
        const taskItems = tasks === undefined ? [] : all(tasks, ":scope > li").map((li) => text(li).trim());
        if (taskItems.join("|") !== "Done and checked|Open and waiting")
          return `the task list reads "${taskItems.join("|")}"`;
        const quote = f.stage.querySelector("blockquote");
        const quoted = quote === null ? [] : all(quote, "li");
        if (
          quoted.length !== 2 ||
          text(quoted[0]).trim() !== "Quoted item that wraps" ||
          text(quoted[1]).trim() !== "Another one"
        )
          return `the quoted list is "${quoted.map((li) => text(li)).join(" | ")}"`;
        if (all(f.stage, "li").some((li) => li.parentElement?.parentElement?.closest("li")))
          return "an item is nested in another";
        const after = Array.from(f.stage.querySelectorAll("h2, h3, p")).map((e) => `${e.tagName}:${text(e).trim()}`);
        if (!after.includes("H3:After the list")) return `the heading after the list is missing: ${after.join(" | ")}`;
        if (!after.includes("P:A paragraph after a blank line."))
          return `the paragraph after the list is missing: ${after.join(" | ")}`;
        if (/(^|\s)[-*] |\*\*|\]\(/.test(text(f.stage))) return "raw list or mark syntax left on the page";
        return null;
      },
    ),
  );

  // The registry's table.
  results.push(
    await run(
      "a registry's table: bold, strike, code and links are drawn, and ~30 stays as written",
      1100,
      registryTable(snapshot),
      (f) => {
        const table = f.stage.querySelector("[data-view-table]");
        if (table === null) return "no table";
        const first = rowWith(table, "QR on the templates");
        const strike = rowWith(table, "a sheet");
        const spec = rowWith(table, "Spec with");
        const code = rowWith(table, "in a row");
        if (!first || !strike || !spec || !code) return "a row is missing";
        if (text(first.querySelector("strong")) !== "QR on the templates:")
          return `bold is "${text(first.querySelector("strong"))}"`;
        const source = first.querySelector<HTMLAnchorElement>(noteLink);
        if (source === null || text(source) !== "follow-up 2026-12-17")
          return `the source link is ${source === null ? "missing" : `"${text(source)}"`}`;
        if (text(strike.querySelector("del")) !== "€40") return `strike is "${text(strike.querySelector("del"))}"`;
        if (!text(strike).includes("about ~30 sheets")) return "a single ~ was changed in a cell";
        if (doc !== null && strike.querySelector(`[data-local-document="${doc}"]`) === null)
          return "a link to a local document is not a document chip";
        if (doc === null && strike.querySelector("[data-local-document], a") !== null)
          return "a link to a document that is not listed is drawn";
        if (!spec.querySelector("td:nth-child(2) strong a[data-external-link]"))
          return "a link inside bold is not a link chip";
        if (spec.querySelector('a[data-external-link="github"]') === null) return "the ticket is not a chip";
        if (code.querySelector("code") === null || code.querySelector("em") === null)
          return "code or emphasis not drawn";
        if (text(code).includes("no such page") === false || text(code).includes("notes/missing.md"))
          return "a link to a page that does not exist is not its words only";
        const raw = /\*\*|~~|\]\(|`/.exec(text(table).replace("about ~30", ""));
        if (raw !== null) return `raw markup left in the table: "${raw[0]}"`;
        return null;
      },
    ),
  );

  // Data stays data.
  results.push(
    await run("a dataset's table keeps its text literal", 900, datasetTable(snapshot), (f) => {
      const table = f.stage.querySelector("[data-view-table]");
      if (table === null) return "no table";
      if (table.querySelector("strong, del, code, em") !== null) return "a mark was drawn from a CSV value";
      if (controls(table).some((c) => !c.hasAttribute("data-open-record"))) return "a link was drawn from a CSV value";
      const literal = text(table);
      if (!literal.includes("**not bold** and [not a link](notes/follow-up.md)")) return "the text was changed";
      if (!literal.includes("~~not struck~~ and `not code`")) return "the second value was changed";
      return null;
    }),
  );

  // Sorting and badges are the registry's data, not its display.
  results.push(
    await run("a registry's table keeps its sort and status badges", 1100, registryTable(snapshot), (f) => {
      const ids = all(f.stage, "[data-view-row]").map(
        (tr) => /EX-\d+|QR on|a sheet|Spec with|code/.exec(text(tr))?.[0] ?? "",
      );
      const order = ids.join("|");
      if (order !== "code|a sheet|Spec with|QR on") return `rows are ${order}, not newest first`;
      const badges = all(f.stage, "[data-status-tone]").map(text);
      if (badges.length !== 4 || !badges.includes("open") || !badges.includes("done"))
        return `badges are ${badges.join(", ")}`;
      if (all(f.stage, "[data-status-tone] strong, [data-status-tone] a").length > 0) return "a badge holds markup";
      return null;
    }),
  );

  // No control inside a control.
  results.push(
    await run(
      "a registry's table and sheet have no control inside a control",
      1100,
      registryTable(snapshot),
      async (f) => {
        const nested = (root: ParentNode) =>
          controls(root).filter((c) => c.parentElement?.closest("a, button") !== null);
        let bad = nested(f.stage);
        if (bad.length > 0) return `${bad.length} controls inside a control, in the table`;
        const open = all(f.stage, "[data-open-record]");
        if (open.length !== 4) return `${open.length} first-column buttons`;
        if (open.some((b) => b.querySelector("a, button") !== null)) return "a link inside the first column's button";
        const spec = rowWith(f.stage, "Spec with");
        if (!text(spec?.querySelector("[data-open-record]")).includes("Spec with a link inside"))
          return `the first column shows "${text(spec?.querySelector("[data-open-record]"))}"`;
        (spec?.querySelector("td:nth-child(5)") as HTMLElement | null)?.click();
        const opened = await until(sheet);
        if (opened === null) return "the sheet did not open";
        bad = nested(opened);
        return bad.length > 0 ? `${bad.length} controls inside a control, in the sheet` : null;
      },
    ),
  );

  // Links and the row.
  results.push(
    await run(
      "a click on a link does not open the row; a click beside it does",
      1100,
      registryTable(snapshot),
      async (f) => {
        const clickLink = async (what: string, find: () => HTMLElement | null | undefined) => {
          const el = find();
          if (!el) return `no ${what}`;
          el.click();
          await sleep(80);
          const opened = sheet() !== null;
          await closeSheet();
          return opened ? `a click on the ${what} opened the row` : null;
        };
        const internal = await clickLink("page link", () => f.stage.querySelector<HTMLElement>('a[href^="#/notes/"]'));
        if (internal !== null) return internal;
        const external = await clickLink("https chip", () =>
          f.stage.querySelector<HTMLElement>("a[data-external-link]"),
        );
        if (external !== null) return external;
        if (doc !== null) {
          const chip = await clickLink("document chip", () =>
            f.stage.querySelector<HTMLElement>("[data-local-document]"),
          );
          if (chip !== null) return chip;
          // The app's own opener checked the file (a self-test opens nothing) and answered.
          const checked = await until(() => f.stage.querySelector("[data-document-checked]"));
          if (checked === null)
            return `the document chip did not ask the app to open it${
              f.stage.querySelector("[data-document-failed]") === null ? "" : " (the app refused it)"
            }`;
        }
        // Beside the link: the row's own surface opens its record.
        const row = rowWith(f.stage, "in a row");
        (row?.querySelector("td:nth-child(5)") as HTMLElement | null)?.click();
        const opened = await until(sheet);
        return opened === null ? "a click on the row did not open it" : null;
      },
    ),
  );

  // The record sheet.
  results.push(
    await run(
      "the record sheet shows the same Markdown, resolved from the registry's file",
      1100,
      registryTable(snapshot),
      async (f) => {
        const row = rowWith(f.stage, "QR on the templates");
        (row?.querySelector("td:nth-child(5)") as HTMLElement | null)?.click();
        const opened = await until(sheet);
        if (opened === null) return "the sheet did not open";
        const fields = opened.querySelector("[data-record-fields]");
        if (text(fields?.querySelector("strong")) !== "QR on the templates:")
          return "the sheet's bold text is not drawn";
        const link = fields?.querySelector<HTMLAnchorElement>(noteLink);
        if (!link) return "the sheet's source link is not a link";
        if (text(opened).includes("](") || text(fields).includes("**")) return "raw markup in the sheet";
        if (
          !text(opened.querySelector("h2")).includes("QR on the templates:") ||
          text(opened.querySelector("h2")).includes("**")
        )
          return `the sheet's title is "${text(opened.querySelector("h2"))}"`;
        link.click();
        await sleep(60);
        if (sheet() === null) return "a click on a link in the sheet closed it before the page changed";
        if (window.location.hash === paths.noteHref) return "a click on a link in the sheet navigated the walkthrough";
        // The page changing (a link to another page was followed) closes the sheet, so the page underneath shows.
        window.dispatchEvent(new HashChangeEvent("hashchange"));
        return (await until(() => sheet() === null)) ? null : "the sheet stayed open when the page changed";
      },
    ),
  );

  // The agenda item sheet, over the same registry row.
  {
    const item = agendaRecords(snapshot).find((i) => i.id === "EX-001");
    const files = state.kind === "ready" ? state.files : new Map<VaultPath, string>();
    let closed = 0;
    results.push(
      item === undefined
        ? {
            name: "the agenda item sheet shows a registry row's Markdown",
            ok: false,
            detail: "no agenda item for EX-001",
          }
        : await run(
            "the agenda item sheet shows a registry row's Markdown, resolved from the registry's file",
            900,
            <ItemSheet
              item={item}
              snapshot={snapshot}
              files={files}
              today="2026-12-22"
              onClose={() => {
                closed++;
              }}
            />,
            async () => {
              const opened = await until(() => document.querySelector<HTMLElement>("[data-item-sheet]"));
              if (opened === null) return "the item sheet did not open";
              const fields = opened.querySelector("[data-item-fields]");
              if (text(fields?.querySelector("strong")) !== "QR on the templates:") return "bold text is not drawn";
              const link = fields?.querySelector<HTMLAnchorElement>(noteLink);
              if (!link) return "the source link is not a link";
              if (text(fields).includes("**") || text(fields).includes("](")) return "raw markup in the fields";
              if (controls(fields ?? opened).some((c) => c.parentElement?.closest("a, button") !== null))
                return "a control inside a control";
              link.click();
              await sleep(60);
              if (closed > 0) return "a click on the link closed the sheet before the page changed";
              if (window.location.hash === paths.noteHref) return "a click on the link navigated the walkthrough";
              window.dispatchEvent(new HashChangeEvent("hashchange"));
              return (await until(() => closed > 0)) ? null : "the sheet did not close when the page changed";
            },
          ),
    );
  }

  // Widths.
  results.push(
    await run(
      "a quotation keeps the reading measure; a quoted table uses the room",
      1000,
      <Markdown text={`> ${"Words that fill the line. ".repeat(40)}\n\n${QUOTED_TABLE}`} />,
      (f) => {
        const quotes = all(f.stage, "blockquote");
        const wordy = quotes.find((q) => q.querySelector("table") === null);
        const withTable = quotes.find((q) => q.querySelector("table") !== null);
        if (!wordy || !withTable) return `${quotes.length} quotations`;
        const width = wordy.getBoundingClientRect().width;
        if (width > f.measure + EPSILON) return `a quotation is ${px(width)}, over the measure ${px(f.measure)}`;
        const wrapper = withTable.querySelector("table")?.parentElement;
        if (!wrapper) return "no table wrapper";
        if (wrapper.getBoundingClientRect().width <= f.measure + 20)
          return `the quoted table is held to ${px(wrapper.getBoundingClientRect().width)}`;
        return f.stage.scrollWidth <= f.stage.clientWidth + EPSILON ? null : "the page is widened";
      },
    ),
  );

  results.push(
    await run(
      "a cell is as long as what is visible: a struck phrase stays on one line",
      640,
      <Markdown text={COMPACT_TABLE} />,
      (f) => {
        const cell = f.stage.querySelector("tbody td");
        if (!cell) return "no cell";
        if (!cell.className.includes("whitespace-nowrap")) return `the cell wraps: ${cell.className}`;
        const range = document.createRange();
        range.selectNodeContents(cell);
        const tops = new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top)));
        return tops.size === 1 ? null : `the cell takes ${tops.size} lines`;
      },
    ),
  );

  // Both themes.
  {
    let fixture: Fixture | null = null;
    try {
      fixture = mount(
        900,
        <>
          <Markdown text={NOTE} links={links} />
          <span className="text-muted-foreground" data-probe="muted">
            muted
          </span>
        </>,
      );
      await document.fonts?.ready;
      const stage = fixture.stage;
      const read = await inBothThemes(() => {
        const del = stage.querySelector("del");
        const quote = stage.querySelector("blockquote");
        const probe = stage.querySelector('[data-probe="muted"]');
        const link = quote?.querySelector("a");
        if (!del || !quote || !probe || !link) return null;
        const dels = getComputedStyle(del);
        const quotes = getComputedStyle(quote);
        const page = backgroundOf(quote);
        return {
          delColor: dels.color,
          delLine: dels.textDecorationLine,
          delContrast: contrast(dels.color, backgroundOf(del)),
          muted: getComputedStyle(probe).color,
          quoteColor: quotes.color,
          quoteContrast: contrast(quotes.color, page),
          ruleWidth: Number.parseFloat(quotes.borderLeftWidth),
          ruleColor: quotes.borderLeftColor,
          ruleContrast: contrast(quotes.borderLeftColor, page),
          linkContrast: contrast(getComputedStyle(link).color, page),
          page,
        };
      });
      const problem = (["light", "dark"] as const)
        .map((theme) => {
          const r = read[theme];
          if (r === null) return `${theme}: nothing to measure`;
          if (r.delColor !== r.muted) return `${theme}: strike is ${r.delColor}, not muted ${r.muted}`;
          if (!r.delLine.includes("line-through")) return `${theme}: strike has no line (${r.delLine})`;
          if (r.delContrast === null || r.delContrast < 4.5)
            return `${theme}: strike contrast ${r.delContrast?.toFixed(2)}`;
          if (r.quoteColor !== r.muted) return `${theme}: quotation is ${r.quoteColor}, not muted ${r.muted}`;
          if (r.quoteContrast === null || r.quoteContrast < 4.5)
            return `${theme}: quotation contrast ${r.quoteContrast?.toFixed(2)}`;
          if (r.ruleWidth < 2) return `${theme}: rule ${r.ruleWidth}px`;
          if (r.ruleContrast === null || r.ruleContrast < 1.1)
            return `${theme}: the rule is invisible (${r.ruleContrast?.toFixed(2)})`;
          if (r.linkContrast === null || r.linkContrast < 4.5)
            return `${theme}: link contrast ${r.linkContrast?.toFixed(2)}`;
          return null;
        })
        .find((p) => p !== null);
      const differ = read.light !== null && read.dark !== null && read.light.page !== read.dark.page;
      results.push({
        name: "both themes: strike and quotation are muted and readable, the rule shows, the link is readable",
        ok: problem === undefined && differ,
        detail: problem ?? (differ ? "light and dark" : "the two themes look the same"),
      });
    } catch (error) {
      results.push({
        name: "both themes: strike and quotation are muted and readable, the rule shows, the link is readable",
        ok: false,
        detail: error instanceof Error ? error.message : String(error),
      });
    } finally {
      fixture?.dispose();
    }
  }

  // Nothing is left behind.
  const left = document.querySelectorAll("[data-rich-markdown-fixture]").length;
  const stray = document.querySelectorAll("[data-record-sheet]").length;
  const pageAfter = document.documentElement.scrollWidth;
  results.push({
    name: "the rich Markdown fixtures leave the page unchanged",
    ok: left === 0 && stray === 0 && pageAfter <= pageBefore + EPSILON,
    detail:
      left === 0 && stray === 0 && pageAfter <= pageBefore + EPSILON
        ? "no fixture or sheet left"
        : `${left} fixtures and ${stray} sheets left; page ${pageBefore}px before, ${pageAfter}px after`,
  });
  return results;
}
