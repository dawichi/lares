/**
 * `--self-test` (LARES-040): run inside the built app, these checks prove what the maintainer asked for when
 * the app is built with `cargo build --release` instead of the Tauri CLI:
 *   1. the UI is the embedded bundle (custom protocol), never a dev server;
 *   2. the strict CSP is applied (eval, inline script and network are blocked);
 *   3. the capability ACL holds: only the vault commands are allowed, every core plugin command is denied.
 * The results go back to Rust, which prints them and exits 0 (all passed) or 1.
 */
import { buildSnapshot, type ChartRow, readVaultFiles } from "@lares/core";
import { type ComponentType, createElement } from "react";
import { createRoot } from "react-dom/client";
import { checkChartLifecycle } from "./chart-lifecycle-self-test.tsx";
import { checkSeriesTooltips } from "./chart-tooltip-self-test.tsx";
import { scanOutline } from "./components/PageOutline.tsx";
import { checkFleetCards } from "./fleet-self-test.tsx";
import { DESKTOP, invoke } from "./ipc.ts";
import { buildOutline } from "./lib/page-outline.ts";
import { checkMarkdownCodeAndLists } from "./markdown-code-self-test.tsx";
import { checkRichMarkdown } from "./markdown-rich-self-test.tsx";
import { checkMarkdownWidths } from "./markdown-width-self-test.tsx";
import { checkRefreshAndNavigation } from "./refresh-self-test.tsx";
import { checkFailureHandling } from "./resilience-self-test.tsx";
import { href, parseRoute } from "./router.ts";
import { ANY_VAULT_VIEWS } from "./self-test-scope.ts";
import { checkStatLayout } from "./stat-layout-self-test.tsx";
import { TauriVaultReader } from "./tauri-reader.ts";

import { checkZoom } from "./zoom-self-test.tsx";

export interface Check {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

async function rejects(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise;
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function blocked(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }
}

/** An inline <script> must not run under script-src 'self'. */
function inlineScriptRuns(): Promise<boolean> {
  return new Promise((resolve) => {
    const flag = "__laresInline";
    const script = document.createElement("script");
    script.textContent = `window.${flag} = true;`;
    document.head.append(script);
    setTimeout(() => resolve((window as unknown as Record<string, unknown>)[flag] === true), 50);
  });
}

/**
 * Waits until the page for `hash` is rendered (`main[data-route]`), shows an h1 and is no longer loading, and
 * `ready` holds; returns the h1 or the failure text. Checking the route first means the previous page's h1 is
 * never taken for the new one, however slowly the route changes.
 */
async function settled(
  root: HTMLElement,
  hash = window.location.hash,
  ready: (root: HTMLElement) => boolean = () => true,
): Promise<{ title: string; failed: string | null }> {
  const route = href(parseRoute(hash));
  let current = "";
  for (let i = 0; i < 100; i++) {
    await new Promise((r) => setTimeout(r, 50));
    current = root.querySelector<HTMLElement>("main")?.dataset["route"] ?? "";
    if (current !== route) continue;
    const failed = root.querySelector('main [role="alert"]');
    if (failed !== null) return { title: "", failed: failed.textContent ?? "failed" };
    const h1 = root.querySelector("main h1");
    if (h1 !== null && root.querySelector('[aria-busy="true"]') === null && ready(root))
      return { title: h1.textContent ?? "", failed: null };
  }
  const h1 = root.querySelector("main h1")?.textContent ?? "";
  return {
    title: h1,
    failed: current !== route ? `timed out on ${current || "no route"}, waiting for ${route}` : null,
  };
}

/** Polls until `found` returns something other than null, undefined, false or 0 (or about 5 s pass). */
async function waitFor<T>(found: () => T | null | undefined | false | 0, tries = 100): Promise<T | null> {
  for (let i = 0; i < tries; i++) {
    const value = found();
    if (value !== null && value !== undefined && value !== false && value !== 0) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}

const pause = (ms = 100) => new Promise((r) => setTimeout(r, ms));

/** The first and the last block the Hobby page's outline lists (the long text of the self-test vault), if on the rail. */
function hobbyLabels(outline: Element): string[] {
  const labels = [...outline.querySelectorAll("[data-outline-label]")].map((label) => label.textContent ?? "");
  return ["Spending at a glance", "Gifts notes"].filter((label) => labels.includes(label));
}

/**
 * The element's width once a size transition has finished: on the expected side and unchanged between two polls,
 * so a measurement never lands mid-transition. If it never settles, the last width (the check then reports it).
 */
async function settledWidth(el: Element | null | undefined, expected: (width: number) => boolean): Promise<number> {
  let last = -1;
  const width = () => el?.getBoundingClientRect().width ?? 0;
  const settled = await waitFor(() => {
    const now = width();
    const done = expected(now) && now === last;
    last = now;
    return done ? { now } : null;
  });
  return settled?.now ?? width();
}

/** Ask the layout engine what would receive a pointer click, including any overlapping pseudo-elements. */
function hitAt(target: Element | null | undefined, fraction = 0.5): HTMLElement | null {
  if (!target) return null;
  target.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  const rect = target.getBoundingClientRect();
  const hit = document.elementFromPoint(rect.left + rect.width * fraction, rect.top + rect.height / 2);
  return hit instanceof HTMLElement ? hit : (hit?.parentElement ?? null);
}

/** Radix menus open from the keyboard (they ignore a synthetic click): Enter on the focused trigger. */
function pressKey(element: Element | null, key: string) {
  if (!(element instanceof HTMLElement)) return;
  element.focus();
  element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
}

async function visit(root: HTMLElement, hash: string, ready?: (root: HTMLElement) => boolean) {
  window.location.hash = hash;
  return settled(root, hash, ready);
}

/**
 * Escape from a dialog or sheet, once it is the layer that handles the key. Focus alone is not enough: Radix moves
 * it inside before the new layer takes Escape over from the one below, so an early key closes the sheet under a
 * dialog. The render that makes a modal layer the top one sets its own `pointer-events: auto`, and its key listener
 * is attached in an effect of that render: hence two polls in a row.
 */
async function escapeFrom(element: HTMLElement | null | undefined) {
  if (element !== null && element !== undefined) {
    let ready = 0;
    await waitFor(() => {
      const onTop = element.style.pointerEvents === "auto" && element.contains(document.activeElement);
      ready = onTop ? ready + 1 : 0;
      return ready >= 2;
    });
  }
  pressKey(document.activeElement, "Escape");
}

/** Fictional chart rows; the first name is markup-looking text that must reach the tooltip as plain text. */
const TOOLTIP_MARKUP = '<b>Bold</b> <img src=x onerror="window.__laresTooltipRan=1">';
const TOOLTIP_ROWS: ChartRow[] = [
  { item: TOOLTIP_MARKUP, amount: 731 },
  { item: "Plain row", amount: 412 },
];
/** A bar chart whose tooltip encoding has its own field titles, so only a tooltip can show them. */
const TOOLTIP_CHART = {
  mark: "bar",
  encoding: {
    x: { field: "item", type: "nominal" },
    y: { field: "amount", type: "quantitative" },
    tooltip: [
      { field: "item", type: "nominal", title: "Item name" },
      { field: "amount", type: "quantitative", title: "Spent amount" },
    ],
  },
};

type ChartProps = { chart: Record<string, unknown>; rows: readonly ChartRow[]; thumbnail?: boolean };

/** The chart tooltip a person can see: attached, shown, not faded out and not marked hidden. */
function visibleChartTooltip(): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>('[role="tooltip"][data-chart-tooltip]')) {
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    const shown =
      !el.hidden &&
      el.getAttribute("aria-hidden") !== "true" &&
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number(style.opacity) > 0 &&
      box.width > 0 &&
      box.height > 0;
    if (shown) return el;
  }
  return null;
}

/** Mounts the real production Chart in its own React root (so no app page or data is involved). */
function mountChart(Chart: ComponentType<ChartProps>, thumbnail: boolean) {
  const host = document.createElement("div");
  host.style.setProperty("position", "fixed");
  host.style.setProperty("left", "8px");
  host.style.setProperty("top", "8px");
  host.style.setProperty("width", "640px");
  document.body.append(host);
  const reactRoot = createRoot(host);
  reactRoot.render(
    createElement(Chart, { chart: TOOLTIP_CHART, rows: TOOLTIP_ROWS, ...(thumbnail ? { thumbnail: true } : {}) }),
  );
  return {
    host,
    /** The drawn bar of the row whose name is `item`, once Vega has drawn it. */
    bar: (item: string) =>
      waitFor(
        () =>
          [...host.querySelectorAll<SVGElement>(".mark-rect path")].find(
            (p) => (p as unknown as { __data__?: { datum?: { item?: unknown } } }).__data__?.datum?.item === item,
          ) ?? null,
      ),
    unmount: () => {
      reactRoot.unmount();
      host.remove();
    },
  };
}

/** A pointer event at the centre of an SVG mark, as the browser dispatches it for a real pointer. */
function pointerAt(mark: Element, type: "pointermove" | "mouseout") {
  const box = mark.getBoundingClientRect();
  const init = { bubbles: true, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
  mark.dispatchEvent(
    type === "mouseout"
      ? new MouseEvent(type, init)
      : new PointerEvent(type, { ...init, pointerId: 1, pointerType: "mouse", isPrimary: true }),
  );
}

/**
 * The chart tooltip (the real Chart component under the real CSP): hovering a mark shows a
 * [role=tooltip][data-chart-tooltip] with the tooltip encoding's field titles and values, markup-looking text
 * stays text, mouseout hides it, and a thumbnail never shows one. Mounts its own charts and removes them.
 */
async function checkChartTooltip(Chart: ComponentType<ChartProps>): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (name: string, problem: string | null, detail: string) =>
    checks.push({ name, ok: problem === null, detail: problem ?? detail });
  const view = mountChart(Chart, false);
  let shown: HTMLElement | null = null;
  try {
    const mark = await view.bar(TOOLTIP_MARKUP);
    if (mark === null) {
      const why = view.host.querySelector('[role="alert"]')?.textContent ?? "no bar drawn for the row";
      for (const name of [
        "shows field titles and values",
        "shows markup-looking text as plain text",
        "hides on mouseout",
      ])
        add(`a chart tooltip ${name}`, why, "");
    } else {
      pointerAt(mark, "pointermove");
      shown = await waitFor(visibleChartTooltip);
      const text = shown?.textContent ?? "";
      const missing = ["Item name", "Spent amount", TOOLTIP_MARKUP, "731"].filter((part) => !text.includes(part));
      const other = ["Plain row", "412"].filter((part) => text.includes(part));
      add(
        "a chart tooltip shows field titles and values",
        shown === null
          ? "no visible [role=tooltip][data-chart-tooltip] after pointermove on a mark"
          : missing.length > 0
            ? `missing ${JSON.stringify(missing)} in ${JSON.stringify(text)}`
            : other.length > 0
              ? `also shows the other row's ${JSON.stringify(other)}`
              : null,
        `${JSON.stringify(text)}`,
      );
      const injected = shown?.querySelector("img, b, script, svg, iframe, a, [onerror]") ?? null;
      const ran = (window as unknown as Record<string, unknown>)["__laresTooltipRan"] !== undefined;
      add(
        "a chart tooltip shows markup-looking text as plain text",
        shown === null
          ? "no tooltip shown"
          : injected !== null
            ? `rendered a <${injected.nodeName.toLowerCase()}> element`
            : ran
              ? "an injected handler ran"
              : null,
        "the markup stayed text, with no element created and no script run",
      );
      pointerAt(mark, "mouseout");
      const hidden = shown === null ? null : await waitFor(() => visibleChartTooltip() === null);
      add(
        "a chart tooltip hides on mouseout",
        shown === null ? "no tooltip was shown to hide" : hidden === null ? "still visible after mouseout" : null,
        "hidden after mouseout",
      );
    }
  } finally {
    view.unmount();
  }
  // A thumbnail (a small preview inside a view card) has no hover interaction: its marks never show a tooltip.
  const thumbnail = mountChart(Chart, true);
  try {
    const mark = await thumbnail.bar(TOOLTIP_MARKUP);
    if (mark !== null) {
      pointerAt(mark, "pointermove");
      await pause(300);
    }
    const leaked = visibleChartTooltip();
    add(
      "a chart thumbnail never shows a tooltip",
      mark === null ? "no thumbnail bar drawn" : leaked !== null ? `shows ${JSON.stringify(leaked.textContent)}` : null,
      "no tooltip after pointermove on a thumbnail mark",
    );
  } finally {
    thumbnail.unmount();
  }
  return checks;
}

/** Types into a field as a person does: the native setter, then an `input` event, so React sees the change. */
function typeInto(field: HTMLInputElement | null | undefined, value: string): void {
  if (field === null || field === undefined) return;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/** A key pressed on `target` (the window for a shortcut). Returns the event, so a check can read `defaultPrevented`. */
function press(target: EventTarget, key: string, held: { ctrl?: boolean; shift?: boolean } = {}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key,
    ctrlKey: held.ctrl === true,
    shiftKey: held.shift === true,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

/** Like `waitFor`, for a probe that has to wait for an answer (a read through the app's IPC or the read API). */
async function waitForAsync<T>(probe: () => Promise<T | null | undefined | false>, tries = 100): Promise<T | null> {
  for (let i = 0; i < tries; i++) {
    const value = await probe();
    if (value !== null && value !== undefined && value !== false) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}

/** Runs a group of checks; a thrown error is one failed check, and anything the group left open is closed. */
async function guarded(name: string, run: () => Promise<Check[]>): Promise<Check[]> {
  try {
    return await run();
  } catch (error) {
    press(document.activeElement ?? document.body, "Escape");
    return [
      { name: `${name} ran to the end`, ok: false, detail: error instanceof Error ? error.message : String(error) },
    ];
  }
}

const checkOf =
  (checks: Check[]) =>
  (name: string, problem: string | null, detail: string): void => {
    checks.push({ name, ok: problem === null, detail: problem ?? detail });
  };

const PALETTE = 'input[role="combobox"][aria-label="Search your brain"]';
const FIND_BAR = 'search[aria-label="Find on this page"]';
const paletteInput = () => document.querySelector<HTMLInputElement>(PALETTE);
const paletteOptions = () => [
  ...document.querySelectorAll<HTMLElement>('[role="listbox"][aria-label="Results"] [role="option"]'),
];
const optionTitle = (option: Element | undefined) => option?.querySelector(".lares-search-title")?.textContent ?? "";
const selectedOption = () => paletteOptions().findIndex((o) => o.getAttribute("aria-selected") === "true");
const paletteGone = () => paletteInput() === null && document.querySelector(".lares-search") === null;
// The unfiltered palette also contains Find. Wait until the deferred search has removed the other options.
function filteredFindOption() {
  const options = paletteOptions();
  return options.length === 1 && optionTitle(options[0]) === "Find on this page" ? options[0] : null;
}
const findBarInput = () => document.querySelector<HTMLInputElement>(`${FIND_BAR} input`);

/**
 * Ctrl K, as a keyboard owner presses it: resolves with the search box once it is open and has the focus. A search that
 * is still closing would take the key as "close", so this waits for it to be gone, and for nothing else: a search
 * opened right after a navigation must keep its focus against the page's own delayed handoff
 * (`checkSearchFocusAfterNavigation` holds that).
 */
async function openPalette(): Promise<HTMLInputElement | null> {
  await waitFor(paletteGone);
  press(window, "k", { ctrl: true });
  return waitFor(() => {
    const input = paletteInput();
    return input !== null && document.activeElement === input ? input : null;
  });
}

/** Arrow Down, one step at a time, until the option at `index` is the chosen one (waiting for each step to show). */
async function moveTo(input: HTMLInputElement, index: number): Promise<boolean> {
  for (let at = selectedOption(); at !== index; at = selectedOption()) {
    if (at < 0 || at > index) return false;
    press(input, "ArrowDown");
    if ((await waitFor(() => selectedOption() === at + 1)) === null) return false;
  }
  return true;
}

/** Whether a page's `body` still holds a lock a closed dialog should have released. */
function bodyLocked(): string | null {
  if (document.body.style.pointerEvents === "none") return "the page ignores the pointer";
  if (document.body.hasAttribute("data-scroll-locked")) return "the page scroll is still locked";
  return null;
}

/**
 * The Knowledge page's own keyboard (v0.4.7, kept): Ctrl F goes to its search box, ArrowDown from the box focuses
 * the first result, and a result opens the cited task row.
 */
async function checkKnowledgeKeyboard(root: HTMLElement): Promise<Check[]> {
  const checks: Check[] = [];
  const add = checkOf(checks);
  await visit(root, "#/knowledge");
  const input = root.querySelector<HTMLInputElement>("#knowledge-search");
  if (document.activeElement === input) input?.blur();
  const shortcut = press(window, "f", { ctrl: true });
  const focused = await waitFor(() => document.activeElement === input);
  add(
    "Ctrl F on Knowledge moves to its own search box",
    input === null
      ? "no search box"
      : !shortcut.defaultPrevented
        ? "the shortcut was not taken over"
        : focused === null
          ? "the search box did not take the focus"
          : null,
    "#knowledge-search",
  );
  typeInto(input, "winter wipers");
  const result = await waitFor(() => root.querySelector<HTMLAnchorElement>('main a[href^="#/data/registry/loops/"]'));
  input?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  add(
    "Knowledge search keyboard navigation",
    result && document.activeElement === result ? null : "first result not focused",
    "ArrowDown",
  );
  result?.click();
  const found = await waitFor(() => root.querySelector("main tbody")?.textContent?.includes("winter wipers"));
  add("a Knowledge result opens the cited task row", found ? null : "missing task row", "winter wipers");
  return checks;
}

/** A card's markup without anything that differs by where it sits: its tag, classes and text. */
const cardMarkup = (card: Element | null | undefined) => card?.outerHTML ?? "";

/**
 * Group pages (v0.5.1). scripts/selftest-vault.ts groups Career and Finance as "Money" and Home and Car's Costs tab
 * as "Household". A group's name opens its own page and its places; the arrow only closes and opens them; the page
 * shows only its members, in the order written, as the same cards the Areas page uses, which still lists every
 * area; Back from a member opened there returns to the group; the search finds the group; an unknown group is not
 * found.
 */
async function checkGroupPages(root: HTMLElement): Promise<Check[]> {
  const checks: Check[] = [];
  const add = checkOf(checks);
  const nav = () => root.querySelector<HTMLElement>('nav[aria-label="Main"]');
  const link = (slug: string) => nav()?.querySelector<HTMLAnchorElement>(`a[href="#/groups/${slug}"]`);
  const arrow = (name: string) =>
    nav()?.querySelector<HTMLButtonElement>(`button[aria-label="Hide ${name}"], button[aria-label="Show ${name}"]`);
  const places = (slug: string) =>
    [...(link(slug)?.closest("li")?.querySelectorAll(":scope ul a") ?? [])].map((a) => a.getAttribute("href") ?? "");

  // The sidebar: the group's name is a link to its page, with its places under it.
  await visit(root, "#/areas");
  const sidebarMoney = places("money");
  const sidebarHome = places("household");
  const wallet = link("money")?.querySelector("[data-area-icon]")?.getAttribute("data-area-icon");
  add(
    "a workspace group's name links to its page, with its places under it in the order written",
    link("money") === null || link("money") === undefined
      ? "no link to #/groups/money"
      : sidebarMoney.join("|") !== "#/areas/career|#/areas/finance-ledger"
        ? `Money lists ${sidebarMoney.join("|")}`
        : sidebarHome.join("|") !== "#/areas/home|#/areas/car/costs"
          ? `Household lists ${sidebarHome.join("|")}`
          : wallet !== "wallet"
            ? `Money icon ${wallet}`
            : link("money")?.getAttribute("aria-label") !== "Money"
              ? "the link has no accessible name"
              : null,
    sidebarMoney.join(", "),
  );

  // The name navigates and opens the group; the arrow only closes and opens it, without leaving the page.
  arrow("money")?.click();
  const closed = await waitFor(() => places("money").length === 0 && window.location.hash === "#/areas");
  link("money")?.click();
  const onPage = await waitFor(
    () =>
      window.location.hash === "#/groups/money" &&
      places("money").length === 2 &&
      link("money")?.getAttribute("aria-current") === "page",
  );
  await settled(root, "#/groups/money");
  arrow("money")?.click();
  const shut = await waitFor(() => places("money").length === 0);
  const stayed = window.location.hash === "#/groups/money" && link("money")?.getAttribute("aria-current") === "page";
  arrow("money")?.click();
  const reopened = await waitFor(() => places("money").length === 2);
  add(
    "clicking a group's name goes to its page and opens it, and its arrow only closes and opens it",
    closed === null
      ? "the arrow did not close the group, or it left the page"
      : onPage === null
        ? `the name did not open the page and the group: ${window.location.hash}`
        : shut === null || !stayed
          ? `the arrow closed the group but left ${window.location.hash}`
          : reopened === null
            ? "the arrow did not open the group again"
            : null,
    "name opens, arrow toggles",
  );

  // The page: title and icon of the group, exactly its two members in the order written, the Areas page's cards.
  await visit(root, "#/groups/money");
  const heading = root.querySelector("main header h1");
  const headingIcon = heading?.querySelector("[data-area-icon]")?.getAttribute("data-area-icon");
  const list = root.querySelector('[data-group-cards="money"]');
  const cards = [...(list?.querySelectorAll(":scope > li") ?? [])];
  const cardHrefs = cards.map((li) => li.querySelector("a")?.getAttribute("href") ?? "");
  const titles = cards.map((li) => li.querySelector("h2")?.textContent?.trim() ?? "");
  const otherAreas = root.querySelectorAll('main a[href^="#/areas/"]').length - cards.length;
  const careerIcon = cards[0]?.querySelector("[data-area-icon]");
  const careerTint = `${careerIcon?.getAttribute("data-area-icon")}/${careerIcon?.getAttribute("data-area-color")}`;
  const careerMarkup = cardMarkup(cards[0]?.querySelector("a"));
  const financeMarkup = cardMarkup(cards[1]?.querySelector("a"));
  await visit(root, "#/areas");
  const careerOnAreas = cardMarkup(root.querySelector('[data-area-cards] a[href="#/areas/career"]'));
  const financeOnAreas = cardMarkup(root.querySelector('[data-area-cards] a[href="#/areas/finance-ledger"]'));
  add(
    "a group's page shows its title and icon and only its own two areas, in the configured order, as Areas cards",
    heading?.textContent?.trim() !== "Money"
      ? `title ${heading?.textContent}`
      : headingIcon !== "wallet"
        ? `title icon ${headingIcon}`
        : cards.length !== 2 || cardHrefs.join("|") !== "#/areas/career|#/areas/finance-ledger"
          ? `${cards.length} cards: ${cardHrefs.join("|")}`
          : titles.join("|") !== "Career|Finance"
            ? `titles ${titles.join("|")}`
            : otherAreas !== 0
              ? `${otherAreas} other area links on the page`
              : careerTint !== "briefcase/blue"
                ? `Career icon ${careerTint}`
                : careerMarkup === "" || careerMarkup !== careerOnAreas || financeMarkup !== financeOnAreas
                  ? "a card is not the Areas page's card"
                  : null,
    titles.join(", "),
  );

  // The Areas page still lists every area, in a group or not.
  const areaCards = [...root.querySelectorAll("[data-area-cards] > li a")].map((a) => a.getAttribute("href") ?? "");
  const every = ["career", "finance-ledger", "home", "side-projects", "car", "hobby", "documents", "journal"];
  add(
    "the Areas page still lists every area, in a group or not",
    areaCards.length < 9 || !every.every((name) => areaCards.includes(`#/areas/${name}`))
      ? `${areaCards.length} cards: ${areaCards.join("|")}`
      : null,
    `${areaCards.length} areas`,
  );

  // A member opened from the page returns to the group; a tab of an area is a card of its own.
  await visit(root, "#/groups/household");
  const household = [...root.querySelectorAll('[data-group-cards="household"] > li')];
  const place = root.querySelector<HTMLAnchorElement>('[data-group-cards="household"] a[data-group-place="tab"]');
  const origin = place?.querySelector("[data-member-origin]")?.textContent?.trim();
  const placeLabel = place?.querySelector("h2")?.textContent?.trim();
  const placeIcon = place?.querySelector("[data-area-icon]");
  // Car has no icon or colour of its own, so its tab card inherits none (as its sidebar row does).
  const placeTint =
    placeIcon === null || placeIcon === undefined
      ? "none"
      : `${placeIcon.getAttribute("data-area-icon")}/${placeIcon.getAttribute("data-area-color")}`;
  const homeFirst = household[0]?.querySelector("a")?.getAttribute("href");
  place?.click();
  const opened = await waitFor(() => window.location.hash === "#/areas/car/costs");
  await settled(root, "#/areas/car/costs");
  const back = root.querySelector<HTMLAnchorElement>('main header a[aria-label^="Back to"]');
  const backLabel = back?.getAttribute("aria-label");
  const backHref = back?.getAttribute("href");
  back?.click();
  const returned = await waitFor(
    () => window.location.hash === "#/groups/household" && root.querySelector('[data-group-cards="household"]'),
  );
  add(
    "a tab placed in a group is a card with its label and origin and its area's own icon, and Back from it returns to the group",
    household.length !== 2 || homeFirst !== "#/areas/home"
      ? `${household.length} cards, first ${homeFirst}`
      : place === null
        ? "no card for the tab"
        : placeLabel !== "Car costs" || origin !== "Tab of Car" || placeTint !== "none"
          ? `tab card ${placeLabel} / ${origin} / ${placeTint}`
          : opened === null
            ? `the card opened ${window.location.hash}`
            : backLabel !== "Back to Household" || backHref !== "#/groups/household"
              ? `back link ${backHref} (${backLabel})`
              : returned === null
                ? `Back went to ${window.location.hash}`
                : null,
    `${placeLabel} → ${backLabel}`,
  );

  await visit(root, "#/groups/money");
  root.querySelector<HTMLAnchorElement>('[data-group-cards="money"] a[href="#/areas/finance-ledger"]')?.click();
  await waitFor(() => window.location.hash === "#/areas/finance-ledger");
  await settled(root, "#/areas/finance-ledger");
  const areaBack = root.querySelector<HTMLAnchorElement>('main header a[aria-label^="Back to"]');
  const areaBackLabel = areaBack?.getAttribute("aria-label");
  areaBack?.click();
  const areaReturned = await waitFor(() => window.location.hash === "#/groups/money");
  add(
    "Back from an area opened on a group's page returns to the group, not to Areas",
    areaBackLabel !== "Back to Money"
      ? `back link ${areaBackLabel}`
      : areaReturned === null
        ? `Back went to ${window.location.hash}`
        : null,
    String(areaBackLabel),
  );

  // Search: the group's name finds it before anything else, and Enter opens its page.
  await visit(root, "#/daily");
  const box = await openPalette();
  typeInto(box, "money");
  const first = await waitFor(() => {
    const option = paletteOptions()[0];
    return option !== undefined && optionTitle(option) === "Money" ? option : null;
  });
  const detail = first?.textContent ?? "";
  press(box ?? document.body, "Enter");
  const found = await waitFor(() => window.location.hash === "#/groups/money");
  await settled(root, "#/groups/money");
  const gone = await waitFor(paletteGone);
  add(
    "Ctrl K finds a group by its name and Enter opens its page",
    box === null
      ? "no search box"
      : first === null
        ? `first result ${optionTitle(paletteOptions()[0])}`
        : !/Group/.test(detail)
          ? `the result does not say it is a group: ${detail}`
          : found === null
            ? `Enter stayed on ${window.location.hash}`
            : gone === null
              ? "the search stayed open"
              : null,
    "Money · Group",
  );

  // Settings can start on it, and an address with no group is not found.
  await visit(root, "#/settings");
  const start = root.querySelector<HTMLSelectElement>("[data-start-page]");
  const option = [...(start?.querySelectorAll("option") ?? [])].find((o) => o.value === "groups/money");
  const optionGroup = option?.parentElement?.getAttribute("label");
  await visit(root, "#/groups/nowhere");
  const missing = root.querySelector("main")?.textContent ?? "";
  add(
    "the start page choice lists the group, and an unknown group is not found",
    option === undefined
      ? "no start page option for groups/money"
      : optionGroup !== "Groups" || option.textContent !== "Money"
        ? `option ${option.textContent} under ${optionGroup}`
        : !missing.includes("No such group") || root.querySelector("[data-group-cards]") !== null
          ? "an unknown group did not show Not found"
          : null,
    "groups/money; groups/nowhere",
  );
  return checks;
}

/**
 * Global search (Ctrl K): it opens over any page with the focus in its box and suggests pages and areas; Escape and
 * Ctrl K close it; the arrows choose with wrap-around and Enter opens the chosen record's row, the "See all" link
 * hands the query to Knowledge, and a page or tab is found by name.
 */
async function checkGlobalSearch(root: HTMLElement): Promise<Check[]> {
  const checks: Check[] = [];
  const add = checkOf(checks);
  await visit(root, "#/daily");
  const input = await openPalette();
  const titles = paletteOptions().map(optionTitle);
  add(
    "Ctrl K opens the search over any page, with the focus in its box and pages and areas suggested",
    input === null
      ? "no search box took the focus"
      : input.closest('[role="dialog"]') === null
        ? "the box is not in a dialog"
        : !["Daily", "Career", "Find on this page"].every((t) => titles.includes(t))
          ? `suggestions: ${titles.join(", ")}`
          : null,
    `${titles.length} suggestions`,
  );
  if (input === null) return checks;
  press(input, "Escape");
  const escaped = await waitFor(paletteGone);
  const again = await openPalette();
  press(window, "k", { ctrl: true });
  const toggled = await waitFor(paletteGone);
  add(
    "Escape and Ctrl K again close the search, and nothing is left locked",
    escaped === null
      ? "Escape did not close it"
      : again === null
        ? "Ctrl K did not open it again"
        : toggled === null
          ? "Ctrl K did not close it"
          : bodyLocked(),
    "closed twice",
  );

  // The cited record: arrows (with wrap-around) choose, Enter opens its row.
  const box = await openPalette();
  typeInto(box, "winter wipers");
  const record = await waitFor(
    () =>
      paletteOptions().find(
        (o) => (o.textContent ?? "").includes("winter wipers") && /record/.test(o.textContent ?? ""),
      ) ?? null,
  );
  const count = paletteOptions().length;
  press(box ?? document.body, "ArrowUp");
  const up = await waitFor(() => selectedOption() === count - 1);
  const last = optionTitle(paletteOptions()[count - 1]);
  press(box ?? document.body, "ArrowDown");
  const down = await waitFor(() => selectedOption() === 0);
  const index = record === null ? -1 : paletteOptions().indexOf(record);
  const reached = box !== null && index >= 0 && (await moveTo(box, index));
  const described = box !== null && record !== null && box.getAttribute("aria-activedescendant") === record.id;
  press(box ?? document.body, "Enter");
  const arrived = await waitFor(() =>
    window.location.hash.startsWith("#/data/registry/loops/") ? window.location.hash : null,
  );
  if (arrived !== null) await settled(root, arrived);
  const row =
    arrived === null
      ? null
      : await waitFor(() => root.querySelector("main tbody")?.textContent?.includes("winter wipers"));
  const closed = await waitFor(paletteGone);
  add(
    "global search: the arrows wrap and choose, and Enter opens the cited task row",
    box === null || record === null
      ? "no record result for the query"
      : up === null || !/in Knowledge/.test(last)
        ? `ArrowUp did not wrap to the last result (${last})`
        : down === null
          ? "ArrowDown did not wrap to the first result"
          : !reached || !described || record.getAttribute("aria-selected") !== "true"
            ? "the arrows did not choose the record"
            : arrived === null
              ? `Enter stayed on ${window.location.hash}`
              : !row
                ? "the row is not shown"
                : closed === null
                  ? "the search stayed open"
                  : bodyLocked(),
    `option ${index + 1} of ${count}, ${arrived ?? ""}`,
  );

  // "See all results in Knowledge" carries the query over.
  await visit(root, "#/daily");
  const second = await openPalette();
  typeInto(second, "winter wipers");
  const all = await waitFor(() =>
    paletteOptions().some((o) => /in Knowledge/.test(o.textContent ?? "")) ? true : null,
  );
  const total = paletteOptions().length;
  press(second ?? document.body, "ArrowUp");
  await waitFor(() => selectedOption() === total - 1);
  press(second ?? document.body, "Enter");
  const onKnowledge = await waitFor(() => (window.location.hash === "#/knowledge" ? true : null));
  if (onKnowledge !== null) await settled(root, "#/knowledge");
  const carried = root.querySelector<HTMLInputElement>("#knowledge-search")?.value;
  add(
    "global search: 'See all results' opens Knowledge with the query",
    all === null
      ? "no 'See all' result"
      : onKnowledge === null
        ? `Enter went to ${window.location.hash}`
        : carried !== "winter wipers"
          ? `Knowledge shows "${carried}"`
          : null,
    "winter wipers",
  );

  // A page or tab is found by name.
  await visit(root, "#/daily");
  const third = await openPalette();
  typeInto(third, "car costs");
  const tab = await waitFor(() => paletteOptions().find((o) => optionTitle(o) === "Car costs") ?? null);
  const at = tab === null ? -1 : paletteOptions().indexOf(tab);
  const moved = third !== null && at >= 0 && (await moveTo(third, at));
  press(third ?? document.body, "Enter");
  const onCosts = await waitFor(() => (window.location.hash === "#/areas/car/costs" ? true : null));
  if (onCosts !== null) await settled(root, "#/areas/car/costs");
  add(
    "global search finds an area's tab by name and opens it",
    tab === null
      ? "no 'Car costs' result"
      : !moved
        ? "the arrows did not reach it"
        : onCosts === null
          ? `Enter went to ${window.location.hash}`
          : null,
    `${tab?.textContent ?? ""}`.slice(0, 60),
  );
  await waitFor(paletteGone);
  return checks;
}

/**
 * Waits past a page-focus handoff that was asked for before this call. After a navigation from the search the page
 * moves the focus to its heading once the search has closed (Radix reports that on a timer after the unmount) and the
 * new page is committed, with no animation frame of its own (lib/page-focus.ts); two frames, or their timer fallbacks
 * in a window that paints none, and 120 ms end well after that.
 */
async function afterPageFocusHandoff(): Promise<void> {
  const frame = () =>
    new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve());
      setTimeout(resolve, 250);
    });
  await frame();
  await frame();
  await new Promise((resolve) => setTimeout(resolve, 120));
}

/** Waits until the search is gone, polling every tick instead of every 50 ms: a check can then act within 0 to a few ms. */
async function paletteGoneAtOnce(): Promise<boolean> {
  for (let i = 0; i < 1500 && !paletteGone(); i++) await new Promise((resolve) => setTimeout(resolve));
  return paletteGone();
}

/** Opens the search, finds the page called `title` with `query` and chooses it with Enter (the search then closes). */
async function chooseInSearch(query: string, title: string): Promise<string | null> {
  const box = await openPalette();
  if (box === null) return "the search did not open";
  typeInto(box, query);
  // Enter is ignored until the deferred query has caught up. The unfiltered list also offers Find; the filtered one does not.
  const option = await waitFor(() =>
    paletteOptions().some((o) => optionTitle(o) === "Find on this page")
      ? null
      : (paletteOptions().find((o) => optionTitle(o) === title) ?? null),
  );
  if (option === null) return `no "${title}" result`;
  if (!(await moveTo(box, paletteOptions().indexOf(option)))) return `the arrows did not reach "${title}"`;
  press(box, "Enter");
  return null;
}

/**
 * The page takes the focus (its heading) a moment after the search closes on a navigation. That handoff is queued, so
 * it must not run over whatever took the focus meanwhile: a search opened again at once, a control of the shell
 * outside the page (a sidebar link). And on its own, with nothing else focused, it still lands on the heading.
 */
async function checkSearchFocusAfterNavigation(root: HTMLElement): Promise<Check[]> {
  const checks: Check[] = [];
  const add = checkOf(checks);
  const routes = [
    { query: "car costs", title: "Car costs", hash: "#/areas/car/costs" },
    { query: "daily", title: "Daily", hash: "#/daily" },
  ] as const;
  const page = () => document.querySelector<HTMLElement>("main[data-route]");

  // 1. Nothing else takes the focus: it goes to the new page's heading.
  await visit(root, routes[1].hash);
  const first = routes[0];
  const problem = await chooseInSearch(first.query, first.title);
  await waitFor(() => window.location.hash === first.hash);
  await settled(root, first.hash);
  await afterPageFocusHandoff();
  const heading = page()?.querySelector("h1") ?? null;
  add(
    "after a navigation from the search the focus goes to the new page's heading",
    problem ??
      (heading === null
        ? "the page has no heading"
        : document.activeElement !== heading
          ? `the focus is on ${document.activeElement?.tagName ?? "nothing"}`
          : null),
    `${heading?.textContent ?? ""}`,
  );

  // 2. The search opened again at once keeps the focus, once the page's handoff would have run.
  const kept: string[] = [];
  for (const [round, delay] of [0, 0, 8, 20, 35].entries()) {
    const here = window.location.hash;
    const next = routes.find((r) => r.hash !== here) ?? routes[0];
    const chosen = await chooseInSearch(next.query, next.title);
    if (chosen !== null) {
      kept.push(`round ${round}: ${chosen}`);
      break;
    }
    await paletteGoneAtOnce();
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    press(window, "k", { ctrl: true });
    const input = await waitFor(() => {
      const found = paletteInput();
      return found !== null && document.activeElement === found ? found : null;
    });
    await afterPageFocusHandoff();
    const now = document.activeElement;
    if (input === null) kept.push(`round ${round}: the search did not open with the focus`);
    else if (now !== input || paletteInput() === null)
      kept.push(`round ${round} (${delay} ms): the focus is on ${now?.tagName ?? "nothing"}, not in the search`);
    await settled(root, next.hash);
    press(paletteInput() ?? document.body, "Escape");
    await waitFor(paletteGone);
    await afterPageFocusHandoff();
  }
  add(
    "the search opened right after choosing a page keeps its focus when the page's own handoff would run",
    kept.length === 0 ? null : kept.join("; "),
    "5 rounds, 0 to 35 ms after the choice",
  );

  // 3. A control of the shell, outside the page (a sidebar link), that took the focus meanwhile keeps it too.
  const there = window.location.hash;
  const target = routes.find((r) => r.hash !== there) ?? routes[0];
  const chosen = await chooseInSearch(target.query, target.title);
  await paletteGoneAtOnce();
  // The page root is the shell's inset, which holds the Search button; the sidebar's links are outside it.
  const button = [...root.querySelectorAll<HTMLElement>("nav a[href]")].find((link) => !page()?.contains(link)) ?? null;
  button?.focus();
  await afterPageFocusHandoff();
  add(
    "the page's focus handoff leaves a sidebar link, outside the page, that took the focus",
    chosen ??
      (button === null
        ? "no sidebar link outside the page"
        : document.activeElement !== button
          ? `the focus moved to ${document.activeElement?.tagName ?? "nothing"}`
          : null),
    "sidebar link",
  );
  await settled(root, target.hash);
  return checks;
}

/**
 * Find on this page: "Find on this page" in the search opens the bar anywhere; the desktop app (no find bar of its
 * own in its webview) also opens it with Ctrl F, a browser keeps its own. The page is never edited.
 */
async function checkFindOnPage(root: HTMLElement): Promise<Check[]> {
  const checks: Check[] = [];
  const add = checkOf(checks);
  await visit(root, "#/areas/hobby");
  const input = await openPalette();
  typeInto(input, "find on this");
  const option = await waitFor(filteredFindOption);
  const at = option === null ? -1 : paletteOptions().indexOf(option);
  const moved = input !== null && at >= 0 && (await moveTo(input, at));
  press(input ?? document.body, "Enter");
  const bar = await waitFor(() => {
    const field = findBarInput();
    return field !== null && document.activeElement === field ? field : null;
  });
  typeInto(bar, "checklist");
  const summary = () => document.querySelector(`${FIND_BAR} [role="status"]`)?.textContent ?? "";
  const matches = await waitFor(() => (/^1 of \d+/.test(summary()) ? summary() : null));
  const total = Number(/of (\d+)/.exec(matches ?? "")?.[1] ?? 0);
  let stepped = false;
  if (total > 1) {
    press(bar ?? document.body, "Enter");
    stepped = (await waitFor(() => summary().startsWith(`2 of ${total}`))) !== null;
  }
  const edited = root.querySelector("mark, [data-find-match]") !== null;
  press(bar ?? document.body, "Escape");
  const closed = await waitFor(() => document.querySelector(FIND_BAR) === null);
  add(
    "find on this page opens from the search, counts and steps through matches, and Escape closes it",
    option === null
      ? "no 'Find on this page' result"
      : !moved || bar === null
        ? "the bar did not open with the focus in it"
        : matches === null
          ? `the count shows "${summary()}"`
          : !stepped
            ? "Enter did not go to the next match"
            : edited
              ? "the page was edited to draw the matches"
              : closed === null
                ? "the bar stayed open"
                : null,
    `${matches}`,
  );
  const shortcut = press(window, "f", { ctrl: true });
  if (DESKTOP) {
    const opened = await waitFor(() => findBarInput());
    press(opened ?? document.body, "Escape");
    const gone = await waitFor(() => document.querySelector(FIND_BAR) === null);
    add(
      "Ctrl F opens the find bar in the desktop app",
      !shortcut.defaultPrevented
        ? "the shortcut was not taken over"
        : opened === null
          ? "no bar"
          : gone === null
            ? "Escape left the bar"
            : null,
      "desktop",
    );
  } else {
    add(
      "Ctrl F is left to the browser's own find on a page without a search box",
      shortcut.defaultPrevented
        ? "the shortcut was taken over"
        : document.querySelector(FIND_BAR) !== null
          ? "a bar opened"
          : null,
      "web",
    );
  }
  return checks;
}

/**
 * Hide brain / Show brain: the footer button and Ctrl Shift H cover the whole interface, and with it the search, the
 * find bar and the page outline (nothing stays on screen, nothing stays locked); the brain comes back only on Show.
 */
async function checkHideBrain(root: HTMLElement): Promise<Check[]> {
  const checks: Check[] = [];
  const add = checkOf(checks);
  const cover = () => {
    const button = root.querySelector<HTMLButtonElement>("main button");
    return button?.textContent === "Show brain" ? button : null;
  };
  const left = () =>
    [
      ["navigation", root.querySelector("nav") !== null],
      ["page", root.querySelector("[data-route]") !== null],
      ["search", paletteInput() !== null || document.querySelector(".lares-search-overlay") !== null],
      ["find bar", document.querySelector(FIND_BAR) !== null],
      ["page outline", document.querySelector("[data-page-outline]") !== null],
    ]
      .filter(([, there]) => there)
      .map(([what]) => what);

  // Ctrl Shift H with the search open: the whole interface goes, the search with it.
  await visit(root, "#/data/registry/loops");
  const box = await openPalette();
  typeInto(box, "winter wipers");
  press(window, "H", { ctrl: true, shift: true });
  const covered = await waitFor(cover);
  const remains = left();
  const lockedWhileHidden = bodyLocked();
  covered?.click();
  const shown = await waitFor(() => root.querySelector("main[data-route] tbody"));
  add(
    "Ctrl Shift H hides the brain with the search open, and Show brain restores the page without it",
    box === null
      ? "the search did not open"
      : covered === null
        ? "no Show brain cover"
        : remains.length > 0
          ? `still on screen: ${remains.join(", ")}`
          : lockedWhileHidden !== null
            ? lockedWhileHidden
            : shown === null
              ? "the page did not come back"
              : paletteInput() !== null
                ? "the search came back with the page"
                : bodyLocked(),
    "cover, then page",
  );

  // The find bar goes too, with its highlights.
  const bar = await (async () => {
    const field = await openPalette();
    typeInto(field, "find on this");
    const option = await waitFor(filteredFindOption);
    if (field !== null && option !== null) await moveTo(field, paletteOptions().indexOf(option));
    press(field ?? document.body, "Enter");
    return waitFor(findBarInput);
  })();
  typeInto(bar, "winter");
  const registry = (globalThis.CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
  const drawn =
    registry === undefined
      ? true
      : await waitFor(() => registry.has("lares-find") || registry.has("lares-find-current"));
  press(window, "H", { ctrl: true, shift: true });
  const covered2 = await waitFor(cover);
  const remains2 = left();
  const highlightsLeft = registry !== undefined && (registry.has("lares-find") || registry.has("lares-find-current"));
  covered2?.click();
  const shown2 = await waitFor(() => root.querySelector("main[data-route] tbody"));
  add(
    "hiding the brain closes the find bar and clears its highlights",
    bar === null
      ? "the find bar did not open"
      : drawn === null
        ? "no match was drawn"
        : covered2 === null
          ? "no Show brain cover"
          : remains2.length > 0
            ? `still on screen: ${remains2.join(", ")}`
            : highlightsLeft
              ? "the highlights stayed"
              : shown2 === null
                ? "the page did not come back"
                : document.querySelector(FIND_BAR) !== null
                  ? "the find bar came back with the page"
                  : null,
    "bar and highlights gone",
  );

  // The footer button: the same cover, the same way back.
  root.querySelector<HTMLButtonElement>('button[aria-label="Hide brain"]')?.click();
  const covered3 = await waitFor(cover);
  const text = root.textContent ?? "";
  covered3?.click();
  const shown3 = await waitFor(() =>
    root.querySelector("main[data-route] tbody")?.textContent?.includes("winter wipers"),
  );
  add(
    "the Hide brain button covers the brain, and Show brain restores it",
    covered3 === null
      ? "no Show brain cover"
      : text.includes("winter wipers")
        ? "a record stayed on screen"
        : !shown3
          ? "the page did not come back"
          : null,
    "record hidden and restored",
  );
  return checks;
}

/** Verify real button activation against Rust without opening an external viewer. */
async function checkImageLinks(container: Element | null, names: string[]): Promise<string | null> {
  if (!container) return "missing note";
  const controls = container.querySelectorAll<HTMLButtonElement>("button[data-local-document]");
  if (controls.length !== (DESKTOP ? names.length : 0)) return `found ${controls.length} document controls`;
  if (!DESKTOP) return null;
  for (const name of names) {
    const chip = [...controls].find((item) => item.dataset["localDocument"] === `areas/hobby/receipts/${name}`);
    if (!chip || chip.disabled || chip.tabIndex < 0) return `missing keyboard control for ${name}`;
    chip.focus({ preventScroll: true });
    if (chip.hasAttribute("data-document-checked")) return `early validation of ${name}`;
    chip.click();
    if (!(await waitFor(() => chip.hasAttribute("data-document-checked")))) return `refused ${name}`;
  }
  return null;
}

/** Mounts the real app and visits every view (spec/ui.md, Views), its dialogs, menus, tooltips and toasts. */
export async function checkViews(root: HTMLElement, mount: () => void): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (name: string, problem: string | null, detail: string) =>
    checks.push({ name, ok: problem === null, detail: problem ?? detail });
  const text = (r: ParentNode) => (r as HTMLElement).textContent ?? "";
  const views: [string, string, (root: HTMLElement) => string | null][] = [
    ["#/daily", "Daily", (r) => (r.querySelector("[data-daily]") ? null : "no daily overview")],
    ["#/knowledge", "Knowledge", (r) => (r.querySelector("#knowledge-search") ? null : "no search")],
    [
      "#/agenda",
      "Agenda",
      (r) =>
        r.querySelector("[data-agenda-row]") === null && !text(r).includes("Nothing dated") ? "no agenda rows" : null,
    ],
    [
      "#/agenda/board",
      "Agenda",
      (r) => {
        const columns = [...r.querySelectorAll("[data-board-column] h2")].map((h) => h.firstChild?.textContent ?? "");
        return columns.join("|") !== "Needs attention|Today|This week|Later" ? `columns: ${columns.join("|")}` : null;
      },
    ],
    [
      "#/agenda/calendar",
      "Agenda",
      (r) => (r.querySelectorAll('table[data-calendar] th[scope="col"]').length !== 7 ? "no week header" : null),
    ],
    [
      "#/areas",
      "Areas",
      (r) => (r.querySelector('[data-area-cards] a[href^="#/areas/"]') === null ? "no area cards" : null),
    ],
    ["#/areas/media-log", "Media log", (r) => (r.querySelector("[data-note-body]") === null ? "no status text" : null)],
    [
      "#/areas/finance-ledger",
      "Finance",
      (r) => {
        const body = r.querySelector("[data-note-body]");
        if (body === null) return "no status text";
        if (body.querySelector('a[href="#/areas/car"]') === null) return "the link to the car area doesn't open it";
        return /\.md\)|\(\.\.\//.test(text(body)) ? "a raw path is shown" : null;
      },
    ],
    [
      "#/areas/documents",
      "Document index",
      (r) => (/\.pdf\)|sources\//.test(text(r.querySelector("[data-note-body]") ?? r)) ? "a raw path is shown" : null),
    ],
    [
      "#/notes/areas/career/interviews/rook.md",
      "Rookglass Editions",
      (r) =>
        r.querySelector('nav[aria-label="Breadcrumb"] a[href="#/areas/career"]') === null ? "no breadcrumb" : null,
    ],
    ["#/data", "Raw data", (r) => (r.querySelector('main a[href^="#/data/"]') === null ? "no tables listed" : null)],
    ["#/data/registry/loops", "loops", (r) => (r.querySelector("table th") === null ? "no table" : null)],
    [
      "#/data/dataset/events",
      "events",
      (r) => (r.querySelector("table") === null && !text(r).includes("No rows") ? "no table" : null),
    ],
    ["#/issues", "Data issues", () => null],
    [
      "#/views",
      "Views",
      (r) => (r.querySelector('[data-view-card] a[href^="#/views/"]') === null ? "no view cards" : null),
    ],
    [
      "#/changes",
      "Changes",
      (r) => (r.querySelector('main a[href^="#/changes/"]') === null ? "no commits listed" : null),
    ],
    ["#/settings", "Settings", (r) => (r.querySelectorAll("[data-preference]").length < 7 ? "missing settings" : null)],
  ];
  // Any CSP violation from here on (eval in Vega, a <style> from a component) fails the checks at the end.
  const violations: string[] = [];
  document.addEventListener("securitypolicyviolation", (e) =>
    violations.push(`${e.effectiveDirective} ${e.blockedURI}`),
  );
  // A component that injects a <style> element would need 'unsafe-inline': count every one added.
  const styles: string[] = [];
  new MutationObserver((records) => {
    for (const record of records)
      for (const node of record.addedNodes) if (node.nodeName === "STYLE") styles.push(node.parentNode?.nodeName ?? "");
  }).observe(document.documentElement, { childList: true, subtree: true });
  // chart.tsx announces its own evaluation; resource timing doesn't record the tauri:// protocol.
  let chartModuleLoaded = false;
  document.addEventListener("lares:chart-module-loaded", () => {
    chartModuleLoaded = true;
  });
  const chartChunkLoaded = () => chartModuleLoaded;
  window.location.hash = "#/daily";
  const startup = performance.now();
  mount();
  const initial = await settled(root, "#/daily");
  checks.push({
    name: "startup reaches Daily",
    ok: initial.failed === null && initial.title === "Daily",
    detail: initial.failed ?? `${initial.title} ready in ${Math.round(performance.now() - startup)} ms from mount`,
  });
  // The bundled IBM Plex fonts load from the app itself (font-src 'self'), and the page uses them.
  {
    const sans = await document.fonts.load('400 14px "IBM Plex Sans"').catch(() => []);
    const mono = await document.fonts.load('400 12px "IBM Plex Mono"').catch(() => []);
    const family = getComputedStyle(document.body).fontFamily;
    add(
      "the bundled IBM Plex fonts load and are used",
      sans.length === 0 || mono.length === 0
        ? `loaded: sans ${sans.length}, mono ${mono.length}`
        : !family.startsWith('"IBM Plex Sans"')
          ? `body font is ${family}`
          : null,
      `${sans.length} sans and ${mono.length} mono faces; body ${family.split(",")[0]}`,
    );
  }
  checks.push({
    name: "the Vega chunk is not loaded before a chart opens",
    ok: !chartChunkLoaded(),
    detail: chartChunkLoaded() ? "loaded at startup" : "not loaded",
  });
  for (const [hash, title, check] of views) {
    // Ready when the route's own h1 and its own content are there (or the wait ends and the check reports why).
    const page = await visit(root, hash, (r) => r.querySelector("main h1")?.textContent === title && check(r) === null);
    const problem = page.failed ?? (page.title !== title ? `h1 is "${page.title}"` : check(root));
    checks.push({ name: `view ${hash} renders`, ok: problem === null, detail: problem ?? page.title });
  }

  {
    await visit(root, "#/daily");
    const jump = [...root.querySelectorAll<HTMLButtonElement>('nav[aria-label="On this page"] button')].find((b) =>
      b.textContent?.includes("current"),
    );
    jump?.click();
    const focused = document.activeElement?.id === "daily-tickets";
    const lookup = root.querySelector<HTMLInputElement>('input[aria-label="Look up a ticket"]');
    if (lookup) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(lookup, "INK-9");
      lookup.dispatchEvent(new Event("input", { bubbles: true }));
    }
    const done = await waitFor(() => text(root).includes("Name saved palettes"));
    add(
      "Daily jumps to tickets and finds a finished ticket",
      focused && done ? null : "jump or lookup failed",
      "INK-9",
    );
    const expand = root.querySelector<HTMLButtonElement>('[data-daily] button[aria-expanded="false"]');
    if (expand) {
      expand.click();
      const expanded = await waitFor(() => expand.getAttribute("aria-expanded") === "true");
      expand.click();
      const collapsed = await waitFor(() => expand.getAttribute("aria-expanded") === "false");
      add(
        "Daily expands and collapses a long list",
        expanded && collapsed ? null : "toggle failed",
        "show all and fewer",
      );
    }
  }
  checks.push(...(await guarded("Global search", () => checkGlobalSearch(root))));
  checks.push(...(await guarded("Search focus after navigation", () => checkSearchFocusAfterNavigation(root))));
  checks.push(...(await guarded("Group pages", () => checkGroupPages(root))));
  checks.push(...(await guarded("Knowledge keyboard", () => checkKnowledgeKeyboard(root))));
  checks.push(...(await guarded("Find on page", () => checkFindOnPage(root))));
  checks.push(...(await guarded("Hide brain", () => checkHideBrain(root))));
  // The sidebar: a fixed panel with its own scroll, content sections on top and utilities below.
  {
    const nav = root.querySelector<HTMLElement>('nav[aria-label="Main"]');
    const labels = [...(nav?.querySelectorAll("a[aria-label]") ?? [])].map((a) => a.getAttribute("aria-label"));
    const expected = [
      "Daily",
      "Agenda",
      "Views",
      "Side projects",
      "Money",
      "Household",
      "Areas",
      "Budget",
      "Knowledge",
      "Raw data",
      "Data issues",
      "Changes",
      "Settings",
    ];
    add(
      "the sidebar lists content first, then Raw data, Data issues and Changes, then Settings",
      labels.join("|") === expected.join("|") ? null : `links: ${labels.join("|")}`,
      labels.join(" · "),
    );
    await visit(root, "#/data/dataset/finance-ledger.transactions");
    const size = root.querySelector<HTMLSelectElement>("[data-pager] select");
    if (size !== null) {
      size.value = "100";
      size.dispatchEvent(new Event("change", { bubbles: true }));
      await pause();
    }
    window.scrollTo(0, document.documentElement.scrollHeight);
    await pause();
    const panel = nav?.parentElement;
    const top = nav?.getBoundingClientRect().top ?? -1;
    const scrolled = window.scrollY;
    add(
      "the sidebar stays in place while the page scrolls",
      panel === null || panel === undefined
        ? "no sidebar"
        : getComputedStyle(panel).position !== "fixed"
          ? `position ${getComputedStyle(panel).position}`
          : scrolled === 0
            ? "the page didn't scroll"
            : Math.abs(top) > 1
              ? `the sidebar moved to ${top}px`
              : null,
      `page scrolled ${Math.round(scrolled)} px, sidebar top ${Math.round(top)} px`,
    );
    window.scrollTo(0, 0);
    // Areas opens its submenu with every area. Views is one link to the grid of every view (no submenu).
    await visit(root, "#/areas");
    const areaCount = root.querySelectorAll("[data-area-cards] li").length;
    const areaToggle = nav?.querySelector<HTMLButtonElement>('[data-section="Areas"] button[aria-expanded]');
    if (areaToggle?.getAttribute("aria-expanded") === "false") areaToggle.click();
    await pause();
    const pinned = nav?.querySelector<HTMLAnchorElement>('a[href="#/areas/car/costs"]');
    pinned?.click();
    const active = await waitFor(() => pinned?.getAttribute("aria-current") === "page");
    add(
      "a grouped pin opens the correct tab, alongside a promoted area with tabs",
      active &&
        window.location.hash === "#/areas/car/costs" &&
        nav?.querySelectorAll('a[aria-current="page"]').length === 1 &&
        nav.querySelector('a[href="#/areas/side-projects/tickets"]') &&
        nav.querySelector('a[href="#/areas/home"]')
        ? null
        : "missing destinations or wrong active item",
      "Household, Side projects",
    );
    const areaLinks = nav?.querySelectorAll('[data-section="Areas"] ul a[href^="#/areas/"]').length ?? 0;
    await visit(root, "#/views");
    const viewCount = root.querySelectorAll("[data-view-card]").length;
    const viewLinks = nav?.querySelectorAll('a[href^="#/views/"]').length ?? 0;
    const viewsLink = nav?.querySelector('a[href="#/views"]')?.getAttribute("aria-current");
    add(
      "the sidebar lists every remaining area, and Views is one link to the grid of every view",
      areaCount > 0 && areaLinks === areaCount - 4 && viewCount > 0 && viewLinks === 0 && viewsLink === "page"
        ? null
        : `areas ${areaLinks}/${areaCount}, view links in the sidebar ${viewLinks}, Views current: ${viewsLink}`,
      `${areaLinks} areas, ${viewCount} views in the grid`,
    );
    // Collapsing keeps every section reachable by its label, then it expands again.
    const collapse = nav?.querySelector<HTMLButtonElement>('button[aria-label="Collapse the sidebar"]');
    collapse?.click();
    const narrow = await settledWidth(panel, (w) => w < 80);
    nav?.querySelector<HTMLButtonElement>('button[aria-label="Expand the sidebar"]')?.click();
    const wide = await settledWidth(panel, (w) => w >= 200);
    add(
      "the sidebar collapses to icons and expands again",
      collapse === null || collapse === undefined
        ? "no collapse button"
        : narrow >= 80 || wide < 200
          ? `widths ${Math.round(narrow)} and ${Math.round(wide)} px`
          : null,
      `${Math.round(narrow)} px collapsed, ${Math.round(wide)} px open`,
    );
  }

  // Raw data: every row is reachable through pages, newest first where there is a date.
  {
    await visit(root, "#/data/dataset/finance-ledger.transactions");
    const pager = root.querySelector("[data-pager]");
    const pages = /Page 1 of (\d+)/.exec(text(pager ?? root))?.[1];
    const sorted = [...root.querySelectorAll("main thead th")].findIndex(
      (th) => th.getAttribute("aria-sort") === "descending",
    );
    const firstDate = root.querySelector(`main tbody tr td:nth-child(${sorted + 1})`)?.textContent ?? "";
    root.querySelector<HTMLButtonElement>("[data-next-page]")?.click();
    await pause();
    const second = /Page (\d+) of/.exec(text(root.querySelector("[data-pager]") ?? root))?.[1];
    add(
      "raw data pages through every row, newest first",
      pager === null
        ? "no pager"
        : Number(pages ?? 0) < 2
          ? "a single page"
          : second !== "2"
            ? "the next page didn't open"
            : sorted < 0
              ? "no column sorted newest first"
              : !firstDate.startsWith("2026-12")
                ? `first row is ${firstDate}`
                : null,
      `${pages} pages, first row ${firstDate}`,
    );
  }

  // Changes: an agent commit opens with its files, and a file's diff loads when opened (LARES-043).
  {
    await visit(root, "#/changes");
    const agentRow = [...root.querySelectorAll("main li")].find((li) => li.textContent?.includes("agent:"));
    const link = agentRow?.querySelector<HTMLAnchorElement>('a[href^="#/changes/"]');
    let problem: string | null = link === undefined || link === null ? "no agent commit listed" : null;
    let detail = "";
    if (problem === null && link) {
      const page = await visit(root, link.getAttribute("href") ?? "");
      const file = root.querySelector<HTMLButtonElement>("main button[aria-expanded]");
      const hidden = root.textContent?.includes("outside the dashboard allow-list") === true;
      problem = page.failed ?? (file === null ? "no changed files" : !hidden ? "no hidden-files note" : null);
      if (problem === null && file !== null) {
        file.click();
        const lines = (await waitFor(() => root.querySelectorAll("[data-diff] pre span").length)) ?? 0;
        const failed = root.querySelector('main [role="alert"]');
        problem = failed !== null ? (failed.textContent ?? "failed") : lines === 0 ? "no diff lines" : null;
        detail = `${page.title}: ${lines} diff lines`;
      }
    }
    add("an agent commit opens with its files and a diff", problem, detail);
  }

  // Budget (LARES-050): tiles, categories with bars; details open on demand, and a month opens its transactions.
  {
    const page = await visit(root, "#/budget");
    const tiles = root.querySelectorAll("[data-budget-tile]").length;
    const categories = root.querySelectorAll("[data-category], [data-budget]").length;
    const bar = root.querySelector<HTMLButtonElement>("[data-category] [data-limit-bar]");
    // A tooltip on hover (the averages). Pointer events, so it doesn't depend on the window having focus.
    bar?.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", bubbles: true }));
    const tooltip = await waitFor(() => document.querySelector('[role="tooltip"]'), 40);
    add(
      "a tooltip opens on a budget bar, with the averages",
      tooltip === null ? "no tooltip" : !text(tooltip).includes("average") ? `tooltip: ${text(tooltip)}` : null,
      text(tooltip ?? document).slice(0, 80),
    );
    bar?.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse", bubbles: false }));
    bar?.click();
    const month = await waitFor(() => root.querySelector<HTMLButtonElement>("[data-category] button[aria-pressed]"));
    month?.click();
    const rows = (await waitFor(() => root.querySelectorAll("[data-month-transactions] li").length)) ?? 0;
    const problem =
      page.failed ??
      (page.title !== "Budget"
        ? `h1 is "${page.title}"`
        : tiles !== 4
          ? `${tiles} summary tiles`
          : categories === 0
            ? "no categories"
            : rows === 0
              ? `a month showed no transactions (${month === null ? "no month button" : "month pressed"})`
              : null);
    const exceptional = root.querySelector("[data-exceptional]");
    // What no limit counts is said under the list: October has a tax payment (a category without a limit) and a
    // contribution without a category, which is money in and not negative spending.
    const months = [...root.querySelectorAll<HTMLSelectElement>("select")].find((el) =>
      [...el.options].some((o) => o.value === "2026-10"),
    );
    const shownMonth = months?.value;
    const chooseMonth = async (value: string) => {
      if (months === undefined) return;
      months.value = value;
      months.dispatchEvent(new Event("change", { bubbles: true }));
      await pause();
    };
    await chooseMonth("2026-10");
    const unlimited = root.querySelector("[data-unlimited]")?.textContent ?? "";
    const uncategorized = root.querySelector("[data-uncategorized]")?.textContent ?? "";
    add(
      "the budget page names spending outside any limit, and money in without a category as received",
      months === undefined
        ? "no month picker with October 2026"
        : !unlimited.includes("Freelance tax payments €185.00")
          ? `unlimited: "${unlimited}"`
          : uncategorized !== "Without a category this month: €660.00 received."
            ? `uncategorized: "${uncategorized}"`
            : null,
      `${unlimited} ${uncategorized}`,
    );
    // Budgets: a sub-limit is nested in its budget, fixed costs have their own list, and a budget's month names
    // each transaction's category.
    const leisure = root.querySelector<HTMLElement>('[data-budget="leisure"]');
    const inside = [...(leisure?.querySelectorAll<HTMLElement>(":scope > div > [data-inside] > li") ?? [])].map(
      (li) => li.dataset["budget"] ?? li.dataset["category"],
    );
    const fixedCosts = root.querySelector('section[aria-labelledby="fixed"] [data-budget="housing"]');
    leisure?.querySelector<HTMLButtonElement>("[data-limit-bar]")?.click();
    await pause();
    leisure?.querySelector<HTMLButtonElement>("button[aria-pressed]")?.click();
    await pause();
    const named = new Set(
      [...(leisure?.querySelectorAll("[data-transaction-category]") ?? [])].map((el) => el.textContent),
    );
    add(
      "a budget nests its sub-limits, fixed costs are apart, and its transactions name their category",
      inside.join() !== "play,eating-out"
        ? `inside leisure: ${inside.join() || "nothing"}`
        : fixedCosts === null
          ? "housing isn't under Fixed"
          : named.size < 2
            ? `categories named: ${[...named].join() || "none"}`
            : null,
      `inside: ${inside.join(", ")}; ${[...named].join(", ")}`,
    );
    // August's energy bill was charged on 2 September: it is listed in August, naming the month it counts for.
    await chooseMonth("2026-09");
    const utilities = root.querySelector<HTMLElement>('[data-category="utilities"]');
    [...(utilities?.querySelectorAll<HTMLButtonElement>("button") ?? [])]
      .find((b) => b.textContent?.trim() === "Details")
      ?.click();
    await pause();
    const listed = async (label: string) => {
      const bar = [...(utilities?.querySelectorAll<HTMLButtonElement>("button[aria-pressed]") ?? [])].find((b) =>
        b.getAttribute("aria-label")?.startsWith(label),
      );
      if (bar?.getAttribute("aria-pressed") === "false") bar.click();
      await pause();
      return [...(utilities?.querySelectorAll("[data-month-transactions] li") ?? [])];
    };
    const august = await listed("August 2026");
    const notes = august.map((li) => li.querySelector("[data-counted-month]")?.textContent ?? "");
    const september = await listed("September 2026");
    add(
      "a late charge is listed in the month it counts for, and says so",
      august.length !== 2 || september.length !== 2
        ? `${august.length} rows in August, ${september.length} in September`
        : notes.join("|") !== "|counts for August 2026"
          ? `notes: "${notes.join("|")}"`
          : september.some((li) => li.querySelector("[data-counted-month]") !== null)
            ? "a September row is marked"
            : null,
      notes.join(" "),
    );
    if (shownMonth !== undefined) await chooseMonth(shownMonth);
    // Filtering by a holder of a joint account says that joint accounts count at their full amount.
    const holder = [...root.querySelectorAll<HTMLSelectElement>("select")].find((el) =>
      [...el.options].some((o) => o.text === "Everyone"),
    );
    const person = holder === undefined ? undefined : [...holder.options].find((o) => o.value !== "")?.value;
    if (holder !== undefined && person !== undefined) {
      holder.value = person;
      holder.dispatchEvent(new Event("change", { bubbles: true }));
      await pause();
    }
    const note = root.querySelector("[data-joint-note]")?.textContent ?? "";
    add(
      "a holder filter that includes a joint account says it counts at full amount",
      note.includes("full amount") ? null : "no note",
      note,
    );
    add(
      "the budget page renders tiles and bars, and a month opens its transactions",
      problem,
      `${tiles} tiles, ${categories} limits, ${rows} transactions${exceptional === null ? "" : ", exceptional marked"}`,
    );
  }

  // Customization prompts (LARES-044) in a dialog: it opens, names only view files, locks the page scroll
  // through the CSSOM (no <style>), and closes with Escape.
  {
    await visit(root, "#/views");
    const button = root.querySelector<HTMLButtonElement>("[data-page-actions] [data-customize] button");
    button?.click();
    const dialog = await waitFor(() => document.querySelector<HTMLElement>("[data-prompt-dialog]"));
    const prompt = dialog?.querySelector<HTMLTextAreaElement>("textarea[data-prompt]")?.value ?? "";
    const locked = document.body.style.overflow === "hidden";
    await escapeFrom(dialog);
    const closed = await waitFor(() => document.querySelector("[data-prompt-dialog]") === null);
    add(
      "a prompt dialog opens from the page header, naming only view files, and closes with Escape",
      button === null
        ? "no New view button in the page actions"
        : dialog === null
          ? "no dialog"
          : !prompt.includes("`.lares/views/`")
            ? "no prompt naming .lares/views/"
            : prompt.includes(".lares/app")
              ? "the prompt names the dashboard's code"
              : !locked
                ? "the page scroll wasn't locked"
                : closed === null
                  ? "Escape didn't close it"
                  : document.body.style.overflow === "hidden"
                    ? "the scroll lock stayed"
                    : null,
      `${prompt.length} characters`,
    );
  }

  // A menu closes before the prompt opens. The prompt belongs to the page and cannot survive Hide brain.
  await visit(root, "#/areas/car/costs");
  for (const [action, selector, expected] of [
    [
      "pin",
      'button[aria-label="More for Car costs by month"]',
      ["views/car-costs-by-month", "dashboard.sidebar.workspace"],
    ],
    ["compose", "[data-page-menu]", ["areas/car/pages/", "lares-view"]],
  ] as const) {
    pressKey(root.querySelector(selector), "Enter");
    const item = await waitFor(() =>
      document.querySelector<HTMLElement>(`[role="menuitem"][data-sidebar-action="${action}"]`),
    );
    const pointer = item && getComputedStyle(item).cursor === "pointer";
    const duplicate = action === "pin" && document.querySelector('[role="menu"] [data-expand-view]') !== null;
    item?.click();
    const dialog = await waitFor(() => document.querySelector<HTMLElement>("[data-prompt-dialog]"));
    const prompt = dialog?.querySelector<HTMLTextAreaElement>("textarea[data-prompt]")?.value ?? "";
    add(
      `the ${action} menu action opens the right agent prompt`,
      !pointer
        ? "missing pointer"
        : duplicate
          ? "duplicate expand"
          : expected.every((word) => prompt.includes(word))
            ? null
            : "missing prompt or target",
      action,
    );
    if (action === "pin") {
      await escapeFrom(dialog);
      await waitFor(() => document.querySelector("[data-prompt-dialog]") === null);
    } else {
      press(window, "H", { ctrl: true, shift: true });
      const show = await waitFor(() => root.querySelector<HTMLButtonElement>("main:not([data-route]) button"));
      const cleared = show && !document.querySelector("[data-prompt-dialog]");
      show?.click();
      await settled(root, "#/areas/car/costs");
      add(
        "Hide brain dismisses the tab composition prompt",
        cleared && !document.querySelector("[data-prompt-dialog]") ? null : "prompt not dismissed",
        "covered and restored",
      );
    }
  }

  // A row menu (Radix DropdownMenu) copies an item's reference, confirmed by a toast (copied, or refused).
  {
    await visit(root, "#/agenda/list");
    const trigger = root.querySelector("[data-row-menu]");
    pressKey(trigger, "Enter");
    const menu = await waitFor(() => document.querySelector('[role="menu"]'));
    const item = [...(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])].find((i) =>
      i.textContent?.includes("Copy reference"),
    );
    const label = menu?.querySelector('[role="menu"] > *')?.textContent ?? "";
    item?.click();
    const toast = await waitFor(() => document.querySelector("[data-toast]"));
    add(
      "a row menu copies the item's reference, with a toast",
      trigger === null
        ? "no row menu"
        : menu === null
          ? "the menu didn't open"
          : item === undefined
            ? "no Copy reference item"
            : toast === null
              ? "no toast"
              : null,
      `${label}: ${text(toast ?? document).slice(0, 60)}`,
    );
    const references = [...root.querySelectorAll("[data-agenda-row]")].some((r) => /\.(md|csv):\d+/.test(text(r)));
    add("agenda rows hide source references by default", references ? "a reference is shown" : null, "hidden");
  }

  // Settings are saved by the app outside the vault, and applied at once (theme, density).
  {
    await visit(root, "#/settings");
    const actions = [...root.querySelectorAll<HTMLButtonElement>("[data-customize] button")];
    const personalize = actions.find((b) => b.textContent === "Personalize");
    personalize?.click();
    const dialog = await waitFor(() => document.querySelector<HTMLElement>("[data-prompt-dialog]"));
    const preview = dialog?.querySelector<HTMLTextAreaElement>("textarea[data-prompt]")?.value ?? "";
    await escapeFrom(dialog);
    await waitFor(() => document.querySelector("[data-prompt-dialog]") === null);
    add(
      "personalization is a reviewable prompt with optional history",
      preview.includes("personalize skill") &&
        preview.includes("explicitly ask") &&
        actions.some((b) => b.textContent === "Review my workflow")
        ? null
        : "missing controls or scope",
      "personalize and evolve",
    );
    const choose = (name: string, label: string) =>
      [...root.querySelectorAll<HTMLButtonElement>(`[data-preference="${name}"] button[aria-pressed]`)]
        .find((b) => b.textContent === label)
        ?.click();
    choose("theme", "Light");
    await pause(200);
    const lightBackground = getComputedStyle(document.body).backgroundColor;
    choose("density", "Compact");
    choose("theme", "Dark");
    await pause(300);
    const stored = await invoke<string>("settings_read").catch((e: unknown) => `error: ${String(e)}`);
    const density = document.documentElement.dataset["density"];
    const background = getComputedStyle(document.body).backgroundColor;
    choose("density", "Comfortable");
    choose("theme", "System");
    await pause(300);
    const restored = await invoke<string>("settings_read").catch(() => "");
    add(
      "settings are saved outside the vault and applied at once",
      !stored.includes('"density":"compact"') || !stored.includes('"theme":"dark"')
        ? `stored: ${stored}`
        : density !== "compact"
          ? `density attribute ${density}`
          : background !== "rgb(27, 24, 21)" || lightBackground !== "rgb(247, 245, 241)"
            ? `paper backgrounds are ${lightBackground} (light) and ${background} (dark)`
            : !restored.includes('"density":"comfortable"')
              ? `not restored: ${restored}`
              : null,
      `stored ${stored}`,
    );
  }

  // Per-brain sidebar choices (docs/operations/sidebar-settings.md): saved outside the vault under an opaque key, never
  // a path or a name, and forgotten with one button.
  {
    await visit(root, "#/settings");
    const box = await waitFor(() => {
      const found = root.querySelector<HTMLInputElement>('[data-sidebar-page="agenda"]');
      return found !== null && !found.disabled ? found : null;
    });
    box?.click();
    const start = root.querySelector<HTMLSelectElement>("[data-start-page]");
    if (start) {
      start.value = "areas/car/costs";
      start.dispatchEvent(new Event("change", { bubbles: true }));
    }
    const saved =
      (await waitForAsync(async () => {
        const raw = await invoke<string>("settings_read");
        return raw.includes('"agenda"') && raw.includes('"areas/car/costs"') ? raw : null;
      })) ?? "{}";
    const keys = Object.keys(JSON.parse(saved) as Record<string, string>).filter((k) => k.startsWith("b."));
    const restore = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes("Restore defaults"),
    );
    restore?.click();
    const forgotten =
      (await waitForAsync(async () => {
        const raw = await invoke<string>("settings_read");
        return !raw.includes('"b.') ? raw : null;
      })) ?? "missing";
    add(
      "sidebar choices are saved per brain outside the vault and restored",
      box === null
        ? "the sidebar choices stayed off"
        : keys.length !== 2 ||
            !keys.some((k) => /^b\.[0-9a-f]{16}\.hide$/.test(k) && keys.includes(k.replace(".hide", ".start")))
          ? `stored: ${saved}`
          : forgotten === "missing"
            ? `not forgotten: ${forgotten}`
            : null,
      `stored ${saved}`,
    );
  }

  // The agenda item sheet: opens from a row, shows the record and its Git history, and its actions are prompts.
  {
    await visit(root, "#/agenda/list");
    {
      const button = root.querySelector("[data-agenda-row] [data-open-item]");
      const hit = hitAt(button);
      add("pointer reaches agenda-row", hit && button?.contains(hit) ? null : "intercepted click", "own button");
      hit?.click();
    }
    const sheet = await waitFor(() => document.querySelector<HTMLElement>("[data-item-sheet]"));
    const fields = sheet?.querySelectorAll("[data-item-fields] dt").length ?? 0;
    const history = await waitFor(
      () =>
        sheet?.querySelector('[data-item-history] a[href^="#/changes/"]') ??
        (sheet?.querySelector("[data-item-history]")?.textContent?.includes("No change") ? sheet : null),
    );
    const linked = sheet?.querySelector('[data-item-history] a[href^="#/changes/"]') !== null;
    const done = [...(sheet?.querySelectorAll<HTMLButtonElement>("[data-item-actions] button") ?? [])].find((b) =>
      b.textContent?.includes("Mark as done"),
    );
    done?.click();
    const dialog = await waitFor(() => document.querySelector<HTMLElement>("[data-prompt-dialog]"));
    const prompt = dialog?.querySelector<HTMLTextAreaElement>("textarea[data-prompt]")?.value ?? "";
    await escapeFrom(dialog);
    const dialogClosed = await waitFor(() => document.querySelector("[data-prompt-dialog]") === null);
    const sheetStayed = document.querySelector("[data-item-sheet]") !== null;
    await escapeFrom(sheet);
    const sheetClosed = await waitFor(() => document.querySelector("[data-item-sheet]") === null);
    add(
      "an agenda item opens a sheet with its record, history and agent prompts",
      sheet === null
        ? "no sheet"
        : fields === 0
          ? "no record fields"
          : history === null || !linked
            ? "no Git history for the item's file"
            : done === undefined
              ? "no Mark as done action"
              : !/Reference: loops\.md:\d+/.test(prompt)
                ? "the prompt doesn't cite the reference"
                : dialogClosed === null
                  ? "Escape left the prompt dialog open"
                  : !sheetStayed
                    ? "Escape closed the sheet too, not only the prompt dialog"
                    : sheetClosed === null
                      ? "Escape didn't close the sheet"
                      : null,
      `${fields} fields, history linked, prompt of ${prompt.length} characters`,
    );
    // The same sheet from a board card and from a calendar day.
    await visit(root, "#/agenda/board");
    {
      const button = root.querySelector("[data-board-card] [data-open-item]");
      const hit = hitAt(button);
      add("pointer reaches board-card", hit && button?.contains(hit) ? null : "intercepted click", "own button");
      hit?.click();
    }
    const fromBoard = await waitFor(() => document.querySelector<HTMLElement>("[data-item-sheet]"));
    await escapeFrom(fromBoard);
    await waitFor(() => document.querySelector("[data-item-sheet]") === null);
    await visit(root, "#/agenda/calendar");
    // Today can be empty. Choose a populated day before testing the selected day's list.
    const populatedDay = root
      .querySelector("[data-calendar-item]")
      ?.closest("td")
      ?.querySelector<HTMLButtonElement>("[data-calendar-day]");
    populatedDay?.click();
    // When today has rows too, wait for React to replace them before taking a button reference.
    const dayItem = await waitFor(() =>
      populatedDay?.getAttribute("aria-pressed") === "true"
        ? root.querySelector<HTMLButtonElement>("[data-agenda-row] [data-open-item]")
        : null,
    );
    dayItem?.click();
    const fromCalendar = await waitFor(() => document.querySelector<HTMLElement>("[data-item-sheet]"));
    await escapeFrom(fromCalendar);
    await waitFor(() => document.querySelector("[data-item-sheet]") === null);
    add(
      "the item sheet opens from the board and the calendar too",
      fromBoard === null ? "not from the board" : fromCalendar === null ? "not from the calendar" : null,
      "board and calendar",
    );
  }

  // The chart theme: Games by status has whole-number ticks, horizontal labels, narrow bars and theme colours.
  {
    await visit(root, "#/views/games-by-status");
    const svg = await waitFor(() =>
      root.querySelector("[data-chart] .mark-rect path") !== null ? root.querySelector("[data-chart] svg") : null,
    );
    const labels = [...(svg?.querySelectorAll(".role-axis-label text") ?? [])];
    const numbers = labels.map((t) => t.textContent ?? "").filter((t) => /^-?[\d.,]+$/.test(t));
    const rotated = labels.some((t) => /rotate\((?!0\))/.test(t.getAttribute("transform") ?? ""));
    const bars = [...(svg?.querySelectorAll(".mark-rect.role-mark path") ?? [])];
    const widest = Math.max(0, ...bars.map((b) => b.getBoundingClientRect().width));
    const fills = new Set(bars.map((b) => b.getAttribute("fill")));
    const font = svg?.querySelector(".role-axis-label text")?.getAttribute("font-family") ?? "";
    add(
      "the chart theme: whole-number count ticks, horizontal labels, a maximum bar width, palette and fonts",
      svg === null
        ? "no chart"
        : numbers.length === 0 || numbers.some((n) => n.includes("."))
          ? `tick labels ${numbers.join(" ")}`
          : rotated
            ? "rotated labels"
            : bars.length === 0 || widest > 49
              ? `bars up to ${Math.round(widest)} px`
              : fills.size < 2
                ? "one colour for every status"
                : !font.includes("IBM Plex Sans")
                  ? `font ${font}`
                  : null,
      `ticks ${numbers.join(" ")}, bars up to ${Math.round(widest)} px, ${fills.size} colours`,
    );
  }

  {
    await visit(root, "#/areas/hobby");
    const blocks = [...root.querySelectorAll("[data-area-page-blocks] [data-page-kind]")];
    const kinds = blocks.map((el) => el.getAttribute("data-page-kind")).join("|");
    const rows = [...root.querySelectorAll("[data-page-views]")].map((el) => el.children.length);
    add(
      "Hobby composes Markdown and charts in two rows",
      kinds === "markdown|view|view|markdown|view|markdown" &&
        rows.join("|") === "2|1" &&
        blocks[0]?.textContent?.includes("Spending at a glance")
        ? null
        : kinds,
      rows.join(" + "),
    );
    const documents = blocks[0]?.querySelector("table");
    const receipt = "areas/hobby/receipts/sample.pdf";
    const button = documents?.querySelector<HTMLButtonElement>(`button[data-local-document="${receipt}"]`);
    const purchaseLink = 'a[href="#/data/dataset/hobby-purchases"]';
    const log = documents?.querySelector<HTMLAnchorElement>(purchaseLink);
    const statusLog = root.querySelector(`[data-status-body] ${purchaseLink}`);
    add(
      "a composed page resolves table links from its own file and leaves unavailable documents as text",
      !log || !documents || !statusLog
        ? `purchase log link in page: ${!!log}, status: ${!!statusLog}`
        : documents.querySelectorAll("a, button").length !== (DESKTOP ? 2 : 1) ||
            !["Receipt", "Old receipt", "Drawing", "Caption"].every((label) => documents.textContent?.includes(label))
          ? "unexpected links or missing table labels"
          : DESKTOP &&
              (!button?.textContent?.includes("sample.pdf") ||
                button.getAttribute("aria-label") !== "Open sample.pdf" ||
                button.hasAttribute("data-document-checked"))
            ? "missing filename or document checked before activation"
            : null,
      DESKTOP ? "dataset and PDF" : "dataset only",
    );
    if (DESKTOP) {
      button?.click();
      const checked = await waitFor(() => button?.hasAttribute("data-document-checked"));
      const refused = await rejects(invoke("open_local_document", { path: "areas/hobby/receipts/invalid.pdf" }));
      add(
        "a PDF click reaches the desktop validator without navigation and a renamed executable is refused",
        !checked || window.location.hash !== "#/areas/hobby"
          ? "click failed or navigated"
          : refused === null
            ? "wrong signature accepted"
            : null,
        "simulated open",
      );
    }
    // Wait for Hobby's own outline, not any outline: the first and the last block of its long text are on the rail
    // (the narrow window's menu lists nothing until opened), and for the page's own bottom fade, set on <html>.
    const outline = await waitFor(() => {
      const found = root.querySelector("[data-page-outline]");
      return found?.getAttribute("data-page-outline") !== "rail" || hobbyLabels(found).length === 2 ? found : null;
    });
    const fade = await waitFor(() => document.documentElement.hasAttribute("data-page-fade-bottom"));
    add("the long Hobby page indicates more content below", fade ? null : "no bottom fade", "bottom fade");
    const lines = [...(outline?.querySelectorAll<HTMLButtonElement>("[data-outline-line]") ?? [])];
    if (outline?.getAttribute("data-page-outline") === "rail") {
      lines[0]?.focus();
      press(lines[0] ?? document.body, "End");
      const last = lines.at(-1);
      const focused = last === document.activeElement;
      last?.click();
      const scrolled = await waitFor(() => window.scrollY > window.innerHeight);
      const escaped = press(last ?? document.body, "Escape");
      add(
        "the outline reaches the end of the page by keyboard and closes on Escape",
        lines.length >= 3 && focused && scrolled && escaped.defaultPrevented
          ? null
          : `lines ${lines.length}, focus ${focused}, scroll ${scrolled}, escape ${escaped.defaultPrevented}`,
        String(lines.length),
      );
    } else {
      add("a long page has an outline menu", outline?.querySelector("button") ? null : "missing menu", "Hobby");
    }
    const status = root.querySelector<HTMLDetailsElement>("[data-status-body]");
    if (status) status.open = true;
    add(
      "the status note resolves its own PNG link",
      await checkImageLinks(status, ["scan.png"]),
      DESKTOP ? "PNG checked" : "text only",
    );
    log?.click();
    const reached = await waitFor(
      () =>
        window.location.hash === "#/data/dataset/hobby-purchases" &&
        root.querySelector("main tbody")?.textContent?.includes("Tidewright"),
    );
    add(
      "the purchase log link opens the dataset with its rows",
      reached ? null : "dataset not reached",
      "Hobby purchases",
    );
    // v0.5.2: the outline of the long page it came from must be gone as soon as the dataset page is shown, not
    // after the outline's debounced scan, or a line could point at a block that is gone. A bottom fade may stay
    // only if this page itself is taller than the window (it is set a frame later, from the page's own height).
    const left = root.querySelector("[data-page-outline]");
    const fits = document.documentElement.scrollHeight - window.innerHeight <= 1;
    add(
      "leaving the long Hobby page drops its outline, and a bottom fade only where the new page fits",
      left !== null
        ? `outline still shown: ${left.getAttribute("data-page-outline")}, ${hobbyLabels(left).length} Hobby labels`
        : fits && document.documentElement.hasAttribute("data-page-fade-bottom")
          ? "bottom fade still set on a page that fits the window"
          : null,
      "no stale outline",
    );
  }
  checks.push(...(await guarded("Markdown code and lists", checkMarkdownCodeAndLists)));
  checks.push(...(await guarded("Markdown widths", checkMarkdownWidths)));
  // A chart renders under the unchanged strict CSP (no 'unsafe-eval'), on its page and on an area page.
  for (const [hash, title, chart] of [
    ["#/views/games-by-status", "Games by status", null],
    ["#/areas/media-log", "Media log", "Spend by platform"],
    ["#/areas/media-log", "Media log", "Books and films finished"],
    ["#/areas/car/costs", "Car", "Car costs by kind"],
    ["#/areas/hobby", "Hobby purchases", "Hobby spend by kind"],
    ["#/areas/career/companies", "Career", "Interview activity"],
  ] as const) {
    const page = await visit(root, hash);
    const scope = chart === null ? "[data-chart]" : `section[aria-label="${chart}"] [data-chart]`;
    const marks = (await waitFor(() => root.querySelectorAll(`${scope} svg path, ${scope} svg rect`).length)) ?? 0;
    const failed =
      page.failed ?? (page.title !== title ? `h1 is "${page.title}"` : marks === 0 ? "no chart marks drawn" : null);
    add(`chart renders on ${hash}${chart === null ? "" : ` (${chart})`}`, failed, `${marks} SVG marks`);
  }
  {
    await visit(root, "#/views");
    const toggles = [...root.querySelectorAll<HTMLButtonElement>("[data-view-group-toggle]")];
    const standalone = root.querySelector("[data-view-group-section]");
    add(
      "Views shows standalone cards first and folds the area groups",
      standalone?.querySelector("h2")?.textContent === "Standalone views" &&
        standalone.querySelector("[data-view-card]") &&
        toggles.length > 0 &&
        toggles.every((t) => t.getAttribute("aria-expanded") === "false")
        ? null
        : "unexpected initial groups",
      String(toggles.length),
    );
    const input = root.querySelector<HTMLInputElement>("#views-search");
    press(window, "f", { ctrl: true });
    const focused = input !== null && document.activeElement === input;
    typeInto(input, "car costs by month");
    const filtered = await waitFor(() => root.querySelector('[data-view-card="car-costs-by-month"]'));
    add(
      "Ctrl F filters Views and opens matching groups",
      focused && filtered && root.querySelectorAll("[data-view-card]").length === 1 ? null : "filter failed",
      "Car costs by month",
    );
    typeInto(input, "");
    await waitFor(
      () => root.querySelectorAll('[data-view-group-toggle][aria-expanded="false"]').length === toggles.length,
    );
    for (const toggle of root.querySelectorAll<HTMLButtonElement>('[data-view-group-toggle][aria-expanded="false"]'))
      toggle.click();
    await waitFor(
      () => root.querySelectorAll('[data-view-group-toggle][aria-expanded="true"]').length === toggles.length,
    );
    const charts = () => [...root.querySelectorAll('[data-view-card][data-view-kind="chart"]')];
    const cards = charts().length;
    const drawn =
      (await waitFor(() => {
        const n = charts().filter(
          (c) => c.querySelector("[data-chart] svg path, [data-chart] svg rect") !== null,
        ).length;
        return n === cards ? n : null;
      })) ?? 0;
    const coloured = charts().filter(
      (c) =>
        c.hasAttribute("data-single-colour") ||
        new Set([...c.querySelectorAll("[data-chart] .mark-rect path")].map((p) => p.getAttribute("fill"))).size > 1,
    ).length;
    const previews = ["table", "stat", "board"].map(
      (kind) =>
        [...root.querySelectorAll(`[data-view-card][data-view-kind="${kind}"]`)].filter(
          (c) => c.querySelector(`[data-view-${kind}]`) !== null,
        ).length,
    );
    add(
      "every view card shows a live preview: charts in the theme's colours, tables, numbers and boards",
      cards > 0 && drawn === cards && coloured === cards && previews.every((n) => n > 0)
        ? null
        : `${drawn} charts drawn, ${coloured} in colour, of ${cards}; previews ${previews.join("/")}`,
      `${drawn} chart thumbnails; ${previews.join(", ")} table, stat and board previews`,
    );
  }

  // Area tabs (LARES-064): in-page tabs that are part of the route; Overview, view tabs and Data.
  {
    await visit(root, "#/areas/car");
    const labels = [...root.querySelectorAll("[data-area-tabs] a")].map((a) =>
      a.textContent?.replace(/\d+$/, "").trim(),
    );
    const tiles = root.querySelectorAll("[data-stat-tile]").length;
    root.querySelector<HTMLAnchorElement>('[data-area-tab="costs"]')?.click();
    await pause(150);
    const onCosts = window.location.hash;
    const charts =
      (await waitFor(() => root.querySelectorAll('[data-area-tab-views="costs"] [data-chart] svg').length)) ?? 0;
    // Scan the real cards even when this viewport is too tall to display the outline rail.
    const costs = root.querySelector('[data-area-tab-views="costs"]');
    const titles = Array.from(costs?.querySelectorAll('[data-page-kind="view"]') ?? [], (el) =>
      el.getAttribute("data-page-block"),
    );
    const entries = costs ? buildOutline(scanOutline(costs).candidates).map((item) => item.label) : [];
    add(
      "the outline lists each chart once in the Costs tab",
      titles.length === 2 && entries.join("|") === titles.join("|") ? null : `outline: ${entries.join("|")}`,
      "two chart cards",
    );
    const current = root.querySelector('[data-area-tabs] a[aria-current="page"]')?.getAttribute("data-area-tab");
    history.back();
    await pause(200);
    const back = window.location.hash;
    await visit(root, "#/areas/car/data");
    const data = root.querySelector("[data-area-data] table") !== null;
    add(
      "area tabs: declared order, Overview numbers, a tab per route, back works, Data shows the area's tables",
      labels.join("|") !== "Overview|Costs|Table|Data"
        ? `tabs ${labels.join("|")}`
        : tiles !== 4
          ? `${tiles} overview tiles`
          : onCosts !== "#/areas/car/costs" || current !== "costs"
            ? `costs tab: ${onCosts}, current ${current}`
            : charts !== 2
              ? `${charts} charts on Costs`
              : back !== "#/areas/car"
                ? `back went to ${back}`
                : !data
                  ? "no table on Data"
                  : null,
      labels.join(" · "),
    );
  }

  // The expand link on an area view: a real link to the view's own page, whose back arrow returns to the exact tab.
  {
    await visit(root, "#/areas/car/costs");
    const expand = root.querySelector<HTMLAnchorElement>('a[data-expand-view="car-costs-by-month"]');
    const expandHref = expand?.getAttribute("href");
    const expandLabel = expand?.getAttribute("aria-label");
    expand?.click();
    const header = await waitFor(
      () =>
        window.location.hash === "#/views/car-costs-by-month" &&
        root.querySelector("main header h1")?.textContent === "Car costs by month" &&
        root.querySelector<HTMLAnchorElement>('main header a[aria-label^="Back to"]'),
    );
    const backHref = header?.getAttribute("href");
    const backLabel = header?.getAttribute("aria-label");
    header?.click();
    const returned = await waitFor(
      () =>
        window.location.hash === "#/areas/car/costs" &&
        root.querySelector('a[data-expand-view="car-costs-by-month"]') &&
        window.location.hash,
    );
    add(
      "an area view's expand link opens it on its own, and Back returns to the exact area tab",
      expand === null
        ? "no expand link"
        : expandHref !== "#/views/car-costs-by-month" || expandLabel !== "Open Car costs by month on its own"
          ? `expand link ${expandHref} (${expandLabel})`
          : header === null
            ? "no back link on the view page"
            : backHref !== "#/areas/car/costs" || backLabel !== "Back to Car costs"
              ? `back link ${backHref} (${backLabel})`
              : returned !== "#/areas/car/costs"
                ? `Back went to ${window.location.hash}`
                : null,
      `${expandHref} → ${backLabel}`,
    );
  }

  // Escape from a view opened through an area tab's expand link returns to that exact tab (and only then).
  {
    await visit(root, "#/areas/car/costs");
    root.querySelector<HTMLAnchorElement>('a[data-expand-view="car-costs-by-month"]')?.click();
    const opened = await waitFor(
      () =>
        window.location.hash === "#/views/car-costs-by-month" &&
        root.querySelector("main header h1")?.textContent === "Car costs by month",
    );
    pressKey(document.body, "Escape");
    const returned = await waitFor(
      () =>
        window.location.hash === "#/areas/car/costs" &&
        root.querySelector('a[data-expand-view="car-costs-by-month"]') !== null,
    );
    add(
      "Escape from an expanded area view returns to the area tab it was opened from",
      opened === null
        ? `the expand link opened ${window.location.hash}`
        : returned === null
          ? `Escape left the view on ${window.location.hash}`
          : null,
      "#/areas/car/costs",
    );
  }

  // Personalized areas (v0.4.7). scripts/selftest-vault.ts lists the areas Career then Car (area_order), gives
  // Career the briefcase icon in blue and Car neither, and lists "by month" first on Car's Costs tab (view_order),
  // where the file-name order would put "by kind" first. Every place that lists areas or views uses that priority.
  {
    const hrefOf = (a: Element) => a.getAttribute("href") ?? "";
    const iconOf = (scope: ParentNode | null | undefined) => {
      const icon = scope?.querySelector("[data-area-icon]");
      return icon === null || icon === undefined
        ? "none"
        : `${icon.getAttribute("data-area-icon")}/${icon.getAttribute("data-area-color") ?? "no colour"}`;
    };
    // The icons' colours in light and in dark, next to what the chart palette's first colour is in each. The theme is
    // set on the document (as Settings does) and put back afterwards; computed styles are read at once, so no timer.
    const tints = (find: () => (Element | null | undefined)[]) => {
      const html = document.documentElement;
      const before = html.dataset["theme"];
      const result = { light: [] as string[], dark: [] as string[], palette: { light: "", dark: "" } };
      try {
        for (const theme of ["light", "dark"] as const) {
          html.dataset["theme"] = theme;
          const probe = document.createElement("span");
          probe.style.color = "var(--chart-1)";
          document.body.append(probe);
          result.palette[theme] = getComputedStyle(probe).color;
          probe.remove();
          result[theme] = find().map((el) =>
            el === null || el === undefined ? "missing" : getComputedStyle(el).color,
          );
        }
      } finally {
        if (before === undefined) delete html.dataset["theme"];
        else html.dataset["theme"] = before;
      }
      return result;
    };

    await visit(root, "#/areas");
    const cards = [...root.querySelectorAll<HTMLElement>("[data-area-cards] > li")].map((li) => ({
      href: hrefOf(li.querySelector("a") ?? li),
      title: li.querySelector("h2")?.textContent?.trim() ?? "",
      icon: iconOf(li),
    }));
    const sidebar = root.querySelector<HTMLElement>('nav[aria-label="Main"]');
    const toggle = sidebar?.querySelector<HTMLButtonElement>('[data-section="Areas"] button[aria-expanded]');
    if (toggle?.getAttribute("aria-expanded") === "false") toggle.click();
    const sidebarLinks = await waitFor(() => {
      const found = [...(sidebar?.querySelectorAll('[data-section="Areas"] ul a[href^="#/areas/"]') ?? [])];
      return found.length > 0 ? found : null;
    });
    const sidebarHrefs = (sidebarLinks ?? []).map(hrefOf);
    const cardHrefs = cards.map((c) => c.href);
    // Side projects, Career, Finance and Home sit above the Areas list as pins and in the two groups.
    const placedAbove = ["career", "finance-ledger", "home", "side-projects"].map((n) => `#/areas/${n}`);
    const remaining = cardHrefs.filter((h) => !placedAbove.includes(h));
    const rest = cards.slice(2).map((c) => c.title);
    const alphabetical = [...rest].sort((a, b) => a.localeCompare(b));
    add(
      "area cards list the areas from dashboard.area_order first, then the others by title",
      cardHrefs[0] !== "#/areas/career" || cardHrefs[1] !== "#/areas/car"
        ? `first cards ${cardHrefs.slice(0, 3).join(", ")}`
        : new Set(cardHrefs).size !== cardHrefs.length || cards.length < 3
          ? `${cards.length} cards, ${new Set(cardHrefs).size} different`
          : rest.join("|") !== alphabetical.join("|")
            ? `the others are ${rest.join("|")}`
            : null,
      cards
        .slice(0, 3)
        .map((c) => c.title)
        .join(" · "),
    );
    add(
      "the sidebar lists the areas in the same order as the area cards",
      sidebarLinks === null
        ? "no area links in the sidebar"
        : sidebarHrefs.join("|") !== remaining.join("|")
          ? `sidebar ${sidebarHrefs.join("|")}, cards ${remaining.join("|")}`
          : null,
      `${sidebarHrefs.length} areas`,
    );
    const sidebarIcon = (area: string) => iconOf(sidebar?.querySelector(`a[href="#/areas/${area}"]`));
    const cardIcon = (area: string) => cards.find((c) => c.href === `#/areas/${area}`)?.icon ?? "no card";
    const careerIcon = () => [
      sidebar?.querySelector('a[href="#/areas/career"] [data-area-icon]'),
      root.querySelector('[data-area-cards] a[href="#/areas/career"] [data-area-icon]'),
    ];
    const listTint = tints(careerIcon);

    // The career and car pages: the header carries the icon (Career) or nothing (Car); no raw field rows.
    await visit(root, "#/areas/career");
    const careerHeader = root.querySelector("main header h1");
    // Read now: React reuses this h1 for the next area page, so the element would show Car's title by then.
    const careerHeaderIcon = iconOf(careerHeader);
    const careerFields = [...root.querySelectorAll("[data-area-fields] dt")].map((dt) => dt.textContent ?? "");
    const headerTint = tints(() => [
      sidebar?.querySelector('a[href="#/areas/career"] [data-area-icon]'),
      careerHeader?.querySelector("[data-area-icon]"),
    ]);
    await visit(root, "#/areas/car");
    const carHeader = root.querySelector("main header h1");
    const carFields = [...root.querySelectorAll("[data-area-fields] dt")].map((dt) => dt.textContent ?? "");
    const rawField = [...careerFields, ...carFields].find((f) => /^(icon|colou?r|view order)$/i.test(f.trim()));
    add(
      "an area's icon and colour show in the sidebar, the area card and the area header, and an unadorned area has none",
      sidebarIcon("career") !== "briefcase/blue"
        ? `sidebar Career: ${sidebarIcon("career")}`
        : cardIcon("career") !== "briefcase/blue"
          ? `card Career: ${cardIcon("career")}`
          : careerHeaderIcon !== "briefcase/blue"
            ? `header Career: ${careerHeaderIcon}`
            : sidebarIcon("car") !== "none" || cardIcon("car") !== "none" || iconOf(carHeader) !== "none"
              ? `Car shows an icon: sidebar ${sidebarIcon("car")}, card ${cardIcon("car")}, header ${iconOf(carHeader)}`
              : rawField !== undefined
                ? `the area page lists "${rawField}" as a field`
                : null,
      "Career briefcase/blue in three places; Car none",
    );

    // The tint follows the theme: the chart palette's first colour, which differs between light and dark.
    const tintProblem = (name: string, found: ReturnType<typeof tints>) =>
      found.palette.light === found.palette.dark
        ? `the palette's first colour is ${found.palette.light} in both themes`
        : found.light.some((c) => c !== found.palette.light)
          ? `${name} light: ${found.light.join(", ")}, expected ${found.palette.light}`
          : found.dark.some((c) => c !== found.palette.dark)
            ? `${name} dark: ${found.dark.join(", ")}, expected ${found.palette.dark}`
            : null;
    add(
      "an area's colour tints its icon from the chart palette in the sidebar, the card and the header, in light and dark",
      tintProblem("sidebar and card", listTint) ?? tintProblem("sidebar and header", headerTint),
      `${listTint.palette.light} (light), ${listTint.palette.dark} (dark)`,
    );

    // Switch icons in the same header without resizing. Measure the first letter, not the h1 box.
    const offsets: number[] = [];
    for (const name of ["career", "hobby", "career"]) {
      sidebar?.querySelector<HTMLAnchorElement>(`a[href="#/areas/${name}"]`)?.click();
      const page = await settled(root, `#/areas/${name}`);
      if (page.failed !== null || window.location.hash !== `#/areas/${name}`) break;
      const title = root.querySelector("main header h1");
      const icon = title?.querySelector("[data-area-icon]");
      const back = root.querySelector("main header [data-page-back]");
      if (!title || !icon || !back) break;
      const text = document.createTreeWalker(title, NodeFilter.SHOW_TEXT).nextNode();
      if (!text?.textContent) break;
      const first = document.createRange();
      first.setStart(text, 0);
      first.setEnd(text, 1);
      const centers = [icon, back, first].map((item) => {
        const rect = item.getBoundingClientRect();
        return rect.top + rect.height / 2;
      });
      offsets.push(Math.max(...centers) - Math.min(...centers));
    }
    add(
      "Back, area icon and title stay aligned across sidebar clicks without a resize",
      offsets.length === 3 && offsets.every((delta) => delta < 6) ? null : `vertical offsets: ${offsets.join(", ")}`,
      "Career, Hobby, Career",
    );

    // The Views page: groups follow the same area order, and each group lists its views as its area's tabs do.
    await visit(root, "#/views");
    await waitFor(() => root.querySelector('[data-view-card="car-costs-by-month"]'));
    const groups = [...root.querySelectorAll<HTMLElement>("[data-view-group-section]")].map((section) => ({
      key: section.dataset["viewGroupSection"] ?? "",
      title: section.querySelector("h2")?.textContent?.trim() ?? "",
      views: [...section.querySelectorAll<HTMLElement>("[data-view-card]")].map((c) => c.dataset["viewCard"] ?? ""),
    }));
    const areaGroups = groups.filter((g) => g.key.startsWith("area:"));
    const groupNames = areaGroups.map((g) => g.key.slice("area:".length));
    const cardNames = cardHrefs.map((h) => h.slice("#/areas/".length)).filter((n) => groupNames.includes(n));
    const car = areaGroups.find((g) => g.key === "area:car");
    add(
      "Views groups follow the area order: own page first, then Career, Car and the other areas as the cards list them",
      groups[0]?.key !== "page"
        ? `first group ${groups[0]?.key}`
        : groupNames[0] !== "career" || groupNames[1] !== "car"
          ? `area groups ${groupNames.join(", ")}`
          : groupNames.join("|") !== cardNames.join("|")
            ? `groups ${groupNames.join("|")}, cards ${cardNames.join("|")}`
            : areaGroups[0]?.title !== "Career" || car?.title !== "Car"
              ? `headings ${areaGroups[0]?.title}, ${car?.title}`
              : null,
      areaGroups
        .slice(0, 3)
        .map((g) => g.title)
        .join(" · "),
    );

    // Car's tabs: Overview first, Costs with "by month" before "by kind" (view_order), Table last, on both pages.
    await visit(root, "#/areas/car/costs");
    const costLinks = () => [...root.querySelectorAll('[data-area-tab-views="costs"] a[data-expand-view]')];
    await waitFor(() => costLinks().length >= 2);
    const costs = costLinks().map((a) => a.getAttribute("data-expand-view") ?? "");
    const expectedCosts = ["car-costs-by-month", "car-costs-by-kind"];
    add(
      "view_order puts the listed view first on an area's tab, and the Views page lists the same order",
      costs.join("|") !== expectedCosts.join("|")
        ? `Costs tab ${costs.join("|")}`
        : car === undefined
          ? "no Car group on the Views page"
          : car.views.join("|") !== ["car-overview", ...expectedCosts, "car-cost-log"].join("|")
            ? `Views page Car group ${car.views.join("|")}`
            : null,
      `${costs.join(" → ")}`,
    );
  }

  // A table view: formatted, sorted rows; a row opens its record sheet.
  {
    await visit(root, "#/areas/car/table");
    const rows = (await waitFor(() => root.querySelectorAll("[data-view-table] [data-view-row]").length)) ?? 0;
    const first = root.querySelector("[data-view-row] td")?.textContent ?? "";
    const money = [...root.querySelectorAll("[data-view-row] td")].some((td) =>
      /^€[\d,]+\.\d{2}$/.test(td.textContent ?? ""),
    );
    const tab = root.querySelector('[data-area-tab="costs"]');
    const tabHit = hitAt(tab);
    add("a table leaves the adjacent tab clickable", tabHit && tab?.contains(tabHit) ? null : "covered tab", "Costs");
    const tableRows = root.querySelectorAll("[data-view-table] [data-view-row]");
    // The demo log is newest first. Check the actual CSV references, including a non-button cell.
    const second = hitAt(tableRows[1]?.querySelector("td"));
    second?.click();
    const secondSheet = await waitFor(() => document.querySelector<HTMLElement>("[data-record-sheet]"));
    const correct = secondSheet?.textContent?.includes("areas/car/data/costs.csv:29");
    await escapeFrom(secondSheet);
    await waitFor(() => document.querySelector("[data-record-sheet]") === null);
    add("clicking the second row opens its own record", rows >= 3 && correct ? null : "wrong second record", "C-028");
    hitAt(tableRows[0]?.querySelector("td:nth-child(2)"))?.click();
    const sheet = await waitFor(() => document.querySelector<HTMLElement>("[data-record-sheet]"));
    const fields = sheet?.querySelectorAll("[data-record-fields] dt").length ?? 0;
    const reference = sheet?.textContent?.includes("areas/car/data/costs.csv:30");
    await escapeFrom(sheet);
    await waitFor(() => document.querySelector("[data-record-sheet]") === null);
    add(
      "a table view shows formatted rows, newest first, and a row opens its record",
      rows === 0
        ? "no rows"
        : !money
          ? "no money formatting"
          : !first.includes("2026")
            ? `first row ${first}`
            : sheet === null || fields < 5 || !reference
              ? `record sheet: ${fields} fields, reference ${reference}`
              : null,
      `${rows} rows, first ${first}, ${fields} fields in the sheet`,
    );
  }

  // A board view: the career pipeline by status, in the declared order, cards open their record.
  {
    await visit(root, "#/areas/career/pipeline");
    const groups = [...root.querySelectorAll("[data-board-group]")].map((g) => g.getAttribute("data-board-group"));
    const cards = root.querySelectorAll("[data-board-item]").length;
    {
      const button = root.querySelector("[data-board-item] [data-open-record]");
      const hit = hitAt(button);
      add("pointer reaches board-item", hit && button?.contains(hit) ? null : "intercepted click", "own button");
      hit?.click();
    }
    const sheet = await waitFor(() => document.querySelector<HTMLElement>("[data-record-sheet]"));
    await escapeFrom(sheet);
    await waitFor(() => document.querySelector("[data-record-sheet]") === null);
    // Stat tiles on the media log's Overview.
    await visit(root, "#/areas/media-log");
    const tiles = [...root.querySelectorAll("[data-stat-tile]")].map((t) => t.textContent ?? "");
    add(
      "a board groups cards by status, and stat tiles show the media log's numbers",
      groups.join("|") !== "active|waiting|closed"
        ? `groups ${groups.join("|")}`
        : cards !== 12
          ? `${cards} cards`
          : sheet === null
            ? "a card didn't open"
            : tiles.length !== 4 || !tiles.some((t) => t.includes("€"))
              ? `tiles ${tiles.join(" / ")}`
              : null,
      `${groups.join(", ")}; ${cards} cards; ${tiles.length} tiles`,
    );
  }

  // Chart theme rules on Car costs by kind: a colour per kind, no echoed "kind" title, bars by value, euro ticks.
  {
    await visit(root, "#/areas/car/costs");
    const svg = await waitFor(() => {
      const s = root.querySelector('section[aria-label="Car costs by kind"] [data-chart] svg');
      return s?.querySelector(".mark-rect path") ? s : null;
    });
    const bars = [...(svg?.querySelectorAll(".mark-rect.role-mark path") ?? [])].map((b) => b.getBoundingClientRect());
    const byTop = [...bars].sort((a, b) => a.top - b.top).map((b) => Math.round(b.width));
    const sorted = byTop.every((w, i) => i === 0 || w <= (byTop[i - 1] ?? 0) + 1);
    const fills = new Set(
      [...(svg?.querySelectorAll(".mark-rect.role-mark path") ?? [])].map((b) => b.getAttribute("fill")),
    );
    const titles = [...(svg?.querySelectorAll(".role-axis-title text") ?? [])].map((t) => t.textContent ?? "");
    const ticks = [...(svg?.querySelectorAll(".role-axis-label text") ?? [])].map((t) => t.textContent ?? "");
    add(
      "chart theme: a colour per category, no redundant axis title, bars sorted by value, currency ticks",
      svg === null
        ? "no chart"
        : fills.size < 2
          ? "one colour"
          : titles.some((t) => t.toLowerCase() === "kind")
            ? `titles ${titles.join(", ")}`
            : !sorted
              ? `bar widths ${byTop.join(" ")}`
              : !ticks.some((t) => t.startsWith("€"))
                ? `ticks ${ticks.join(" ")}`
                : null,
      `${fills.size} colours, titles [${titles.join(", ")}], bars ${byTop.join(" ")}`,
    );
  }

  // Status colours: the same tone in the agenda list, board, calendar and item sheet.
  {
    const expected = (token: string) => {
      const probe = document.createElement("span");
      probe.style.color = `var(--${token})`;
      document.body.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    };
    const tones: Record<string, string> = { open: "primary", waiting: "violet", pending: "warning", done: "success" };
    await visit(root, "#/agenda/list");
    const list = [...root.querySelectorAll<HTMLElement>("[data-status-tone]")];
    const wrong = list.filter((el) => {
      const token = tones[el.dataset["statusTone"] ?? ""];
      return token !== undefined && getComputedStyle(el).color !== expected(token);
    });
    const seen = new Set(list.map((el) => el.dataset["statusTone"]));
    await visit(root, "#/agenda/board");
    const board = [...root.querySelectorAll<HTMLElement>("[data-board-card] [data-status-tone]")].filter((el) => {
      const token = tones[el.dataset["statusTone"] ?? ""];
      return token !== undefined && getComputedStyle(el).color !== expected(token);
    });
    add(
      "status chips have their own colours, the same in the list and the board",
      !seen.has("open") || !seen.has("waiting") || !seen.has("pending")
        ? `tones seen: ${[...seen].join(", ")}`
        : wrong.length > 0 || board.length > 0
          ? `${wrong.length + board.length} chips in the wrong colour`
          : null,
      `tones ${[...seen].join(", ")}`,
    );
  }

  // Calendar: an item pill opens its sheet; the empty part of a day selects the day.
  {
    await visit(root, "#/agenda/calendar");
    const pill = root.querySelector<HTMLButtonElement>("[data-calendar-item]");
    const title = pill?.getAttribute("aria-label") ?? "";
    hitAt(pill)?.click();
    const sheet = await waitFor(() => document.querySelector<HTMLElement>("[data-item-sheet]"));
    const same = sheet?.querySelector("h2")?.textContent ?? "";
    await escapeFrom(sheet);
    await waitFor(() => document.querySelector("[data-item-sheet]") === null);
    const days = [...root.querySelectorAll<HTMLButtonElement>("[data-calendar-day]")];
    const other = days.find((d) => d.getAttribute("aria-pressed") === "false");
    hitAt(other, 0.02)?.click();
    await pause(100);
    const selected = other?.getAttribute("aria-pressed") === "true";
    const noSheet = document.querySelector("[data-item-sheet]") === null;
    add(
      "a calendar pill opens its item; the rest of the day selects the day",
      pill === null
        ? "no pills"
        : sheet === null || !title.startsWith(same)
          ? `sheet ${same} for ${title}`
          : !selected || !noSheet
            ? "the day wasn't selected"
            : null,
      `${same}; day selected`,
    );
  }

  // Links (ADR 0020): https links are chips with bundled icons and the real destination; other schemes are text;
  // a link to another vault page opens inside the app; nothing is ever requested from another host.
  {
    const page = await visit(root, "#/notes/areas/side-projects/inkweather.md");
    const body = root.querySelector("[data-note-body]");
    add(
      "a note resolves JPEG and WebP alongside external links",
      await checkImageLinks(body, ["scan.jpeg", "scan.webp"]),
      DESKTOP ? "JPEG and WebP checked" : "text only",
    );
    const chips = [...(body?.querySelectorAll<HTMLAnchorElement>("a[data-external-link]") ?? [])];
    const services = new Set(chips.map((c) => c.dataset["externalLink"]));
    const labels = chips.map((c) => c.textContent ?? "");
    const unsafe = chips.filter(
      (c) =>
        !c.href.startsWith("https://") ||
        c.target !== "_blank" ||
        !c.rel.split(" ").includes("noopener") ||
        !c.rel.split(" ").includes("noreferrer"),
    );
    const missing = ["github", "linear", "figma", "notion", "youtube", "web"].filter((s) => !services.has(s));
    const plain = body?.querySelector('a[href^="http:"], a[href^="mailto:"], img, iframe') ?? null;
    add(
      "https links are chips with a service icon and a short label; other schemes are plain text",
      page.failed ??
        (missing.length > 0
          ? `no chip for ${missing.join(", ")}`
          : unsafe.length > 0
            ? `unsafe chip ${unsafe[0]?.href}`
            : !labels.includes("inkweather-demo/inkweather#42") || !labels.includes("INK-12")
              ? `labels: ${labels.join(", ")}`
              : plain !== null
                ? `${plain.tagName} rendered for a non-https target`
                : !(body?.textContent ?? "").includes("http://inkweather.example.net/")
                  ? "the http address is not shown as text"
                  : chips.some((c) => c.querySelector("svg") === null)
                    ? "a chip has no icon"
                    : null),
      `${chips.length} chips: ${labels.join(", ")}`,
    );
    if (DESKTOP) {
      // The click goes to the Rust opener (self-test: the rule runs, nothing opens); the window stays put.
      const before = window.location.hash;
      chips[0]?.click();
      await pause();
      const opened = await invoke<boolean>("open_external_link", { url: chips[0]?.href ?? "" }).catch(
        (e: unknown) => `refused: ${String(e)}`,
      );
      const refused = await Promise.all(
        ["http://example.com/", "file:///etc/passwd", "https://user@example.com/", "javascript:alert(1)"].map((url) =>
          invoke("open_external_link", { url }).then(
            () => `${url} accepted`,
            () => null,
          ),
        ),
      );
      const accepted = refused.filter((r) => r !== null);
      add(
        "the desktop opener takes checked https links only, and the window never navigates away",
        window.location.hash !== before
          ? `navigated to ${window.location.hash}`
          : opened !== false
            ? `opener answered ${String(opened)}`
            : accepted.length > 0
              ? accepted.join(", ")
              : null,
        "https checked; http, file, credentials and javascript refused",
      );
    }
    const internal = body?.querySelector<HTMLAnchorElement>('a[href="#/notes/knowledge/craft/paper-tests.md"]');
    internal?.click();
    const title = await waitFor(() => {
      const h1 = root.querySelector("main h1")?.textContent ?? "";
      return window.location.hash === "#/notes/knowledge/craft/paper-tests.md" && h1 !== "" && h1 !== page.title
        ? h1
        : null;
    });
    add(
      "a relative link to another note opens it inside the app",
      internal === null || internal === undefined ? "no internal link" : title === null ? "did not open" : null,
      title ?? "",
    );
    await visit(root, "#/areas/side-projects/tickets");
    const ticketChips = root.querySelectorAll('[data-board-item] a[data-external-link="linear"]').length;
    add(
      "a tracker board shows each ticket's address as a chip",
      ticketChips === 5 ? null : `${ticketChips} chips on the board`,
      `${ticketChips} tickets`,
    );
    const foreign = performance
      .getEntriesByType("resource")
      .map((e) => e.name)
      .filter((name) => {
        const url = new URL(name, window.location.href);
        return url.origin !== window.location.origin && url.protocol !== "ipc:" && url.host !== "ipc.localhost";
      });
    add(
      "no request ever leaves for another host (no favicon, no preview)",
      foreign.length === 0 ? null : foreign.slice(0, 3).join(", "),
      "every request was same-origin or IPC",
    );
  }

  checks.push({
    name: "the Vega chunk loads on demand",
    ok: chartChunkLoaded(),
    detail: chartChunkLoaded() ? "loaded" : "never loaded",
  });
  // The Vega-Lite compile worker can't make any request and has no access to the token's storage.
  const { default: Chart, probeCompiler, probeSeries } = await import("./chart.tsx");
  const series = await probeSeries().catch((e: unknown) => String(e));
  add("a grouped chart draws both lines", series === 2 ? null : String(series), "2 SVG lines");
  checks.push(
    ...(await checkChartTooltip(Chart as ComponentType<ChartProps>).catch((e: unknown) => [
      { name: "a chart tooltip check ran", ok: false, detail: e instanceof Error ? e.message : String(e) },
    ])),
  );
  checks.push(...(await guarded("Chart lifecycle", () => checkChartLifecycle(Chart))));
  checks.push(...(await guarded("Stat layout", checkStatLayout)));
  checks.push(...(await guarded("Fleet cards", checkFleetCards)));
  checks.push(...(await guarded("Refresh and navigation", checkRefreshAndNavigation)));
  checks.push(...(await guarded("Failure handling", checkFailureHandling)));
  checks.push(...(await guarded("Chart swatches", () => checkSeriesTooltips(Chart))));
  checks.push(...(await guarded("Rich Markdown", checkRichMarkdown)));
  checks.push(...(await guarded("Zoom", () => checkZoom(root, Chart))));
  const reach = await probeCompiler().catch((e: unknown) => ({ error: String(e) }) as Record<string, string>);
  const allowed = Object.entries(reach).filter(([k, v]) => k !== "sessionStorage" && !v.startsWith("refused"));
  checks.push({
    name: "the compile worker can't make requests or read the token",
    ok: allowed.length === 0 && reach["sessionStorage"] === "undefined" && Object.keys(reach).length > 1,
    detail: JSON.stringify(reach),
  });
  checks.push({
    name: "no CSP violation on any page, chart, dialog, menu, tooltip or toast",
    ok: violations.length === 0,
    detail: violations.length === 0 ? "none" : violations.join("; "),
  });
  checks.push({
    name: "no component injected a <style> element",
    ok: styles.length === 0,
    detail: styles.length === 0 ? "none" : `${styles.length} in ${styles.join(", ")}`,
  });
  return checks;
}

/**
 * The view checks for any vault (a fresh one from /setup included): startup, every page every vault has, the
 * commit history, the settings and the CSP. Bounded: each page waits at most settled()'s limit.
 */
export async function checkAnyVaultViews(root: HTMLElement, mount: () => void): Promise<Check[]> {
  const checks: Check[] = [];
  const violations: string[] = [];
  document.addEventListener("securitypolicyviolation", (e) =>
    violations.push(`${e.effectiveDirective} ${e.blockedURI}`),
  );
  window.location.hash = "#/daily";
  const startup = performance.now();
  mount();
  const initial = await settled(root, "#/daily");
  checks.push({
    name: "startup reaches Daily",
    ok: initial.failed === null && initial.title === "Daily",
    detail: initial.failed ?? `${initial.title} ready in ${Math.round(performance.now() - startup)} ms from mount`,
  });
  for (const [hash, title] of ANY_VAULT_VIEWS) {
    const page = await visit(root, hash);
    const problem =
      page.failed ??
      (page.title !== title
        ? `h1 is "${page.title}"`
        : hash === "#/changes" && root.querySelector('main a[href^="#/changes/"]') === null
          ? "no commits listed"
          : hash === "#/settings" && root.querySelectorAll("[data-preference]").length < 7
            ? "missing settings"
            : null);
    checks.push({ name: `view ${hash} renders`, ok: problem === null, detail: problem ?? page.title });
  }
  checks.push({
    name: "no CSP violation on any page",
    ok: violations.length === 0,
    detail: violations.length === 0 ? "none" : violations.join("; "),
  });
  return checks;
}

/** The intrinsics are frozen by harden.js before any other script, overrides still work, pollution fails. */
function hardenChecks(): Check[] {
  const checks: Check[] = [];
  const first = document.scripts[0]?.getAttribute("src") ?? "";
  checks.push({ name: "harden.js is the first script", ok: first.endsWith("harden.js"), detail: first || "none" });
  const intrinsics: [string, object][] = [
    ["Object.prototype", Object.prototype],
    ["Array.prototype", Array.prototype],
    ["Function.prototype", Function.prototype],
    ["String.prototype", String.prototype],
    ["Promise.prototype", Promise.prototype],
    ["Map.prototype", Map.prototype],
    ["Set.prototype", Set.prototype],
    ["Object", Object],
    ["JSON", JSON],
  ];
  const thawed = intrinsics.filter(([, o]) => !Object.isFrozen(o)).map(([n]) => n);
  checks.push({
    name: "intrinsics are frozen",
    ok: thawed.length === 0,
    detail: thawed.join(", ") || `${intrinsics.length} frozen`,
  });
  const attempts: [string, () => void][] = [
    ["Object.prototype.polluted", () => Object.defineProperty(Object.prototype, "polluted", { value: 1 })],
    ["Array.prototype.map", () => Object.defineProperty(Array.prototype, "map", { value: () => [] })],
    ["Set.prototype.toJSON", () => Object.defineProperty(Set.prototype, "toJSON", { value: () => [] })],
    ["JSON.parse", () => Object.defineProperty(JSON, "parse", { value: () => ({}) })],
  ];
  const succeeded = attempts.filter(([, attempt]) => {
    try {
      attempt();
      return true;
    } catch {
      return false;
    }
  });
  checks.push({
    name: "prototype pollution attempts fail",
    ok: succeeded.length === 0 && ({} as Record<string, unknown>)["polluted"] === undefined,
    detail: succeeded.length === 0 ? `${attempts.length} refused` : `allowed: ${succeeded.map(([n]) => n).join(", ")}`,
  });
  const own = { toString: () => "" } as { toString: () => string };
  own.toString = () => "own";
  checks.push({
    name: "overrides on derived objects still work (SES taming)",
    ok: String(own) === "own",
    detail: String(own),
  });
  return checks;
}

export async function runSelfTest(mode: "desktop" | "web"): Promise<Check[]> {
  const checks: Check[] = [...hardenChecks()];
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });

  // 1. The UI comes from the app bundle: the custom protocol (desktop) or the loopback server (web).
  const { protocol, host } = window.location;
  add(
    mode === "desktop" ? "embedded UI over the custom protocol (no devUrl)" : "UI served by lares serve on loopback",
    mode === "desktop"
      ? (protocol === "tauri:" && host === "localhost") || (protocol === "http:" && host === "tauri.localhost")
      : protocol === "http:" && host.startsWith("127.0.0.1:"),
    `${protocol}//${host}`,
  );

  // 2. CSP.
  // Indirect eval (global scope): the point is to prove the CSP blocks it.
  // biome-ignore lint/security/noGlobalEval: this check must call eval to show the CSP refuses it.
  const indirectEval = globalThis.eval;
  const evalError = blocked(() => indirectEval("1 + 1"));
  add("CSP blocks eval", evalError !== null, evalError ?? "eval ran");
  const fnError = blocked(() => new Function("return 1")());
  add("CSP blocks new Function", fnError !== null, fnError ?? "new Function ran");
  const inline = await inlineScriptRuns();
  add("CSP blocks inline scripts", !inline, inline ? "inline script ran" : "blocked");
  // A failed request alone could be DNS; require the CSP's own connect-src violation report.
  const violation = new Promise<string | null>((resolve) => {
    const onViolation = (event: SecurityPolicyViolationEvent) => {
      if (event.effectiveDirective === "connect-src")
        resolve(`${event.effectiveDirective} blocked ${event.blockedURI}`);
    };
    document.addEventListener("securitypolicyviolation", onViolation);
    setTimeout(() => resolve(null), 2000);
  });
  const network = await rejects(fetch("https://example.com/", { mode: "no-cors" }));
  const reported = await violation;
  add(
    "CSP blocks network requests (connect-src violation)",
    network !== null && reported !== null,
    reported ?? `no CSP violation reported (${network ?? "request allowed"})`,
  );

  // 3. ACL: the vault commands work and keep their rules; core plugin commands are denied.
  const listed = await rejects(invoke("vault_list", { path: "" }));
  add("vault_list is allowed", listed === null, listed ?? "ok");
  const git = await rejects(invoke("vault_read_text", { path: ".git/config" }));
  add("vault_read_text refuses .git", git !== null, git ?? "read .git/config");
  const outside = await rejects(invoke("vault_read_text", { path: "../outside.md" }));
  add("vault_read_text refuses ..", outside !== null, outside ?? "read outside the vault");
  // The Git reads (LARES-043): HEAD's history is readable; refs, options and hidden paths are refused.
  const log = await invoke<{ repository: boolean; commits: readonly { oid: string }[] }>("vault_git_log", {
    skip: 0,
    limit: 5,
  }).catch((e: unknown) => ({ error: String(e) }));
  add(
    "vault_git_log reads HEAD's history",
    "commits" in log && log.repository && log.commits.length > 0,
    JSON.stringify(log).slice(0, 120),
  );
  const ref = await rejects(invoke("vault_git_commit", { commit: "HEAD" }));
  add("vault_git_commit refuses a ref name", ref !== null, ref ?? "read HEAD");
  const head = "commits" in log ? (log.commits[0]?.oid ?? "") : "";
  const hidden = await rejects(invoke("vault_git_diff", { commit: head, path: "sources/demo-bank/statement.csv" }));
  add("vault_git_diff refuses a sources path", hidden !== null, hidden ?? "read a sources diff");
  if (mode === "web") {
    const status = await fetch("/api/launch").then((r) => r.status);
    add("the read API refuses a request without the token", status === 401, `HTTP ${status}`);
  }
  for (const command of mode === "web"
    ? []
    : ["plugin:app|version", "plugin:window|close", "plugin:event|listen", "plugin:webview|print"]) {
    const denied = await rejects(invoke(command, { event: "x", handler: 0, target: { kind: "Any" } }));
    add(`${command} is denied`, denied !== null, denied ?? "allowed");
  }

  // The pipe works end to end: core builds the snapshot from the Rust reads.
  const snapshot = await rejects(
    readVaultFiles(new TauriVaultReader()).then((files) => {
      const s = buildSnapshot(files);
      if (files.size === 0) throw new Error("no files read");
      add(
        `core builds the snapshot through the ${mode === "desktop" ? "Rust reader" : "read API"}`,
        true,
        `${files.size} files, ${s.issues.length} issues`,
      );
    }),
  );
  if (snapshot !== null)
    add(`core builds the snapshot through the ${mode === "desktop" ? "Rust reader" : "read API"}`, false, snapshot);
  return checks;
}
