/**
 * Self-test for the real composition of an area page that holds two cards side by side (v0.6.0): the geometry and
 * the look that a unit test cannot see. It reads a fictional page (a `lares-columns` block with one `lares-card` in
 * each column) with the real page parser (`composePage`) and draws it with the production components: `AreaPageBlocks`,
 * `AreaPageCard` (so `StatTableCard`, `ViewHeader`, `ViewBody` and `AreaViewMenu`), the real stylesheet and the real
 * fonts. It mounts them into a temporary fixture in the live document, over a small made-up dataset held in memory,
 * measures the laid-out boxes at several widths and in both themes, and removes the fixture again. It reads nothing
 * from the vault and writes nothing; no link in the fixture is ever clicked. `checkFleetCards()` returns the same
 * `{ name, ok, detail }` records as the other self-tests and is meant to be called by the built web and desktop
 * walkthrough (self-test.ts, `checkViews`, next to the other layout checks).
 *
 * What it checks, per width (a wide screen, a wide laptop, two stacking widths and a phone):
 * - the columns sit side by side from the container's `@3xl` (48rem) and stack below it, first column first;
 * - nothing sticks out of the page sideways (a table that is wider than its card scrolls inside its own box);
 * - the stat's six grid tiles are three by two when the view has 26rem (a card's own rule; 34rem elsewhere), two
 *   across down to 20rem, one below;
 * - the badge and the headline tile (with its tone) sit in the stat's header, clear of its title and its actions;
 * - the table shows the three latest rows, newest first, with its link chips, and both views keep their actions;
 * - the page outline lists each card once, by its stat's title, and never the table inside it.
 * Per theme (light and dark): the tone tints the headline tile, and its text, the other tiles' text and the badge
 * keep the contrast of WCAG AA (4.5:1) on their own backgrounds.
 */
import {
  buildSnapshot,
  composePage,
  type PageBlock,
  type StatTile,
  type VaultPath,
  type VaultSnapshot,
  type ViewRecord,
  vaultPath,
} from "@lares/core";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { AreaPageBlocks } from "./components/AreaPageBlocks.tsx";
import { scanOutline } from "./components/PageOutline.tsx";
import { Shell } from "./components/Shell.tsx";
import { TooltipProvider } from "./components/ui/tooltip.tsx";
import type { LocalSettings } from "./lib/local-settings.ts";
import { buildOutline } from "./lib/page-outline.ts";
import { EMPTY_SETTINGS, SettingsProvider } from "./settings.tsx";
import { VaultContext, type VaultState } from "./vault.tsx";
import { AreaPageCard, AreasPage } from "./views/Areas.tsx";

export interface FleetCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

const FIXTURE = "data-fleet-fixture";
/** Sub-pixel rounding and borders: a box this close to a limit is on it. */
const EPSILON = 1.5;
/** The container widths of the layout rules (styles.css, AreaPageBlocks.tsx), in rem. */
const COLUMNS_REM = 48;
/** Six tiles go three across from this room inside a card (styles.css, "A stat and table card"). */
const THREE_TILES_REM = 26;
const TWO_TILES_REM = 20;
const AA = 4.5;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------------------------------------------
// The fictional page: two vehicles' fuel and workshop visits, in one area, on one page.
// ---------------------------------------------------------------------------------------------------------------

const FUEL_CSV = [
  "date,vehicle,litres,cost_eur,odometer_km,receipt",
  "2026-10-24,Harbour Van,41.2,71.40,81210,https://fuel.example.org/r/2201",
  "2026-11-07,Ridge Truck,52.8,92.10,40320,https://fuel.example.org/r/2202",
  "2026-11-21,Harbour Van,39.5,68.20,81960,https://fuel.example.org/r/2203",
  "2026-12-05,Ridge Truck,55.0,98.75,41090,https://fuel.example.org/r/2204",
  "2026-12-12,Harbour Van,43.1,77.30,82610,https://fuel.example.org/r/2205",
  "2026-12-19,Ridge Truck,50.6,91.00,41830,https://fuel.example.org/r/2206",
].join("\n");

const SERVICE_CSV = [
  "date,vehicle,work,parts_eur,labour_eur,cost_eur,odometer_km,booking",
  "2026-08-30,Ridge Truck,Oil and filter change,48.00,60.00,108.00,39800,https://garage.example.org/job/770",
  "2026-09-14,Harbour Van,Brake pads and discs,142.00,96.00,238.00,80140,https://garage.example.org/job/771",
  "2026-10-02,Harbour Van,Timing belt; water pump and coolant flush,310.00,240.00,550.00,81020,https://garage.example.org/job/772",
  "2026-11-11,Ridge Truck,Tyre rotation,0.00,35.00,35.00,40510,https://garage.example.org/job/773",
  "2026-12-03,Ridge Truck,Annual inspection and wiper blades,24.50,85.00,109.50,41040,https://garage.example.org/job/774",
  "2026-12-16,Harbour Van,Battery replacement,128.00,45.00,173.00,82480,https://garage.example.org/job/775",
].join("\n");

const FIELD = (name: string, type: string) => ({ name, type });
const resource = (name: string, path: string, fields: readonly { name: string; type: string }[]) =>
  [
    vaultPath(`.lares/schemas/datasets/${name}.resource.json`),
    JSON.stringify({ name, path, schema: { fields } }),
  ] as const;

function record(
  name: string,
  title: string,
  source: string,
  kind: ViewRecord["kind"],
  spec: Partial<ViewRecord>,
): ViewRecord {
  return {
    name,
    path: vaultPath(`.lares/views/${name}.view.yaml`),
    title,
    placement: { area: "fleet" },
    source: { dataset: source },
    kind,
    ...spec,
  };
}

const money = { format: "money", currency: "EUR" } as const;
const FUEL_TILES: readonly StatTile[] = [
  { label: "Spent", aggregate: "sum", field: "cost_eur", ...money, tone: "chart-1", headline: true },
  { label: "Fill-ups", aggregate: "count" },
  { label: "Litres", aggregate: "sum", field: "litres", format: "number" },
  { label: "Average fill-up volume", aggregate: "average", field: "litres", format: "number" },
  { label: "Dearest", aggregate: "max", field: "cost_eur", ...money, tone: "chart-3" },
  { label: "Cheapest", aggregate: "min", field: "cost_eur", ...money, tone: "muted" },
  { label: "Odometer", aggregate: "latest", field: "odometer_km", by: "date", format: "integer", tone: "chart-5" },
];
const SERVICE_TILES: readonly StatTile[] = [
  { label: "Spent", aggregate: "sum", field: "cost_eur", ...money, tone: "chart-2", headline: true },
  { label: "Visits", aggregate: "count" },
  { label: "Parts", aggregate: "sum", field: "parts_eur", ...money },
  { label: "Labour", aggregate: "sum", field: "labour_eur", ...money, tone: "chart-4" },
  { label: "Average visit", aggregate: "average", field: "cost_eur", ...money },
  { label: "Dearest visit", aggregate: "max", field: "cost_eur", ...money, tone: "chart-6" },
  { label: "Odometer", aggregate: "latest", field: "odometer_km", by: "date", format: "integer" },
];

const VIEWS: readonly ViewRecord[] = [
  record("fleet-fuel-stat", "Fuel at a glance", "fleet-fuel", "stat", {
    badge: "Last 90 days",
    stat: { tiles: FUEL_TILES },
  }),
  record("fleet-fuel-table", "Latest fill-ups", "fleet-fuel", "table", {
    table: {
      columns: [
        { field: "date" },
        { field: "vehicle" },
        { field: "litres", format: "number" },
        { field: "cost_eur", ...money },
        { field: "receipt" },
      ],
      sort: [{ field: "date", order: "desc" }],
      limit: 3,
    },
  }),
  record("fleet-service-stat", "Workshop at a glance", "fleet-service", "stat", {
    badge: "This year",
    stat: { tiles: SERVICE_TILES },
  }),
  record("fleet-service-table", "Latest visits", "fleet-service", "table", {
    table: {
      columns: [
        { field: "date" },
        { field: "vehicle" },
        { field: "work" },
        { field: "cost_eur", ...money },
        { field: "booking" },
      ],
      sort: [{ field: "date", order: "desc" }],
      limit: 3,
    },
  }),
];

const FENCE = "```";
/** The page as its author writes it: two columns of the same width, a heading and a card in each. */
const PAGE = [
  "````lares-columns",
  "## Fuel",
  "",
  "Fill-ups of the two vehicles.",
  "",
  `${FENCE}lares-card`,
  "fleet-fuel-stat",
  "fleet-fuel-table",
  FENCE,
  ":::",
  "## Workshop",
  "",
  "Visits to the garage.",
  "",
  `${FENCE}lares-card`,
  "fleet-service-stat",
  "fleet-service-table",
  FENCE,
  "````",
].join("\n");

/** The area's status note: a title, a one-line summary, and the page that composes its Overview tab. */
const STATUS_NOTE = [
  "---",
  "type: status",
  "area: fleet",
  "updated: 2026-12-19",
  "summary: Fuel and workshop costs of the two vehicles this year. The Harbour Van is due for tyres in spring.",
  "tabs: [Overview, Trips]",
  "pages: { Overview: overview.md }",
  "---",
  "",
  "# Fleet",
  "",
  "Running costs of the Harbour Van and the Ridge Truck.",
  "",
].join("\n");

/**
 * The area's Overview as the owner sees it in a window: the two cards side by side right under the area's head
 * (each card is headed by its own stat, so the columns need no heading of their own).
 */
const WINDOW_PAGE = [
  "````lares-columns",
  `${FENCE}lares-card`,
  "fleet-fuel-stat",
  "fleet-fuel-table",
  FENCE,
  ":::",
  `${FENCE}lares-card`,
  "fleet-service-stat",
  "fleet-service-table",
  FENCE,
  "````",
  "",
].join("\n");

const FILES = new Map<VaultPath, string>([
  resource("fleet-fuel", "areas/fleet/fuel.csv", [
    FIELD("date", "date"),
    FIELD("vehicle", "string"),
    FIELD("litres", "number"),
    FIELD("cost_eur", "number"),
    FIELD("odometer_km", "number"),
    FIELD("receipt", "string"),
  ]),
  resource("fleet-service", "areas/fleet/service.csv", [
    FIELD("date", "date"),
    FIELD("vehicle", "string"),
    FIELD("work", "string"),
    FIELD("parts_eur", "number"),
    FIELD("labour_eur", "number"),
    FIELD("cost_eur", "number"),
    FIELD("odometer_km", "number"),
    FIELD("booking", "string"),
  ]),
  [vaultPath("areas/fleet/fuel.csv"), FUEL_CSV],
  [vaultPath("areas/fleet/service.csv"), SERVICE_CSV],
  // The area itself, so the real area page (title, summary, tabs) draws the same page from its own file. The
  // status type is a minimal schema: what the page reads of it, not the stock schema's checks.
  [
    vaultPath(".lares/schemas/types/status.schema.json"),
    JSON.stringify({
      $id: "lares:types/status",
      type: "object",
      required: ["type", "area", "updated", "summary"],
      properties: { type: { const: "status" } },
    }),
  ],
  [vaultPath("areas/fleet/status.md"), STATUS_NOTE],
  [vaultPath("areas/fleet/pages/overview.md"), WINDOW_PAGE],
]);

// The vault's own snapshot lists its views (the Customize prompt looks a view up there by name).
const SNAPSHOT: VaultSnapshot = { ...buildSnapshot(FILES), views: VIEWS };
const STATE: VaultState = {
  kind: "ready",
  snapshot: SNAPSHOT,
  files: FILES,
  documents: new Set<string>(),
  name: "Fleet example",
  today: "2026-12-27",
  checked: 0,
};

/** The two cards, with the titles the page's outline must list. */
const CARDS = [
  {
    stat: "fleet-fuel-stat",
    title: "Fuel at a glance",
    table: "Latest fill-ups",
    tone: "chart-1",
    badge: "Last 90 days",
  },
  {
    stat: "fleet-service-stat",
    title: "Workshop at a glance",
    table: "Latest visits",
    tone: "chart-2",
    badge: "This year",
  },
] as const;
/** Newest first, the three rows each table shows. */
const LATEST: Readonly<Record<string, readonly string[]>> = {
  "fleet-fuel-table": ["2026-12-19", "2026-12-12", "2026-12-05"],
  "fleet-service-table": ["2026-12-16", "2026-12-03", "2026-11-11"],
};

// ---------------------------------------------------------------------------------------------------------------
// The fixture.
// ---------------------------------------------------------------------------------------------------------------

interface Fixture {
  readonly stage: HTMLElement;
  readonly dispose: () => void;
}

/**
 * The settings the fixture mounts with. The provider writes the theme and the density to <html>, so it is given the
 * ones the page has (or the theme a check asks for): mounting it changes nothing the walkthrough set.
 */
function settings(theme: "light" | "dark" | undefined): LocalSettings {
  const html = document.documentElement.dataset;
  const now = html["theme"] === "light" || html["theme"] === "dark" ? html["theme"] : "system";
  return {
    ...EMPTY_SETTINGS,
    preferences: { theme: theme ?? now, density: html["density"] === "compact" ? "compact" : "comfortable" },
  };
}

/** Out of sight and out of reach, but laid out, so every box has a real size. */
function mount(width: number, blocks: readonly PageBlock[], theme?: "light" | "dark"): Fixture {
  const host = document.createElement("div");
  host.setAttribute(FIXTURE, "");
  host.style.cssText = "position:fixed;top:0;left:-20000px;visibility:hidden;pointer-events:none;";
  const stage = document.createElement("div");
  stage.className = "flex flex-col";
  stage.style.width = `${width}px`;
  host.append(stage);
  document.body.append(host);
  const root = createRoot(stage);
  flushSync(() =>
    root.render(
      <VaultContext.Provider value={{ state: STATE, reload: () => {} }}>
        <SettingsProvider initial={settings(theme)} brainScope={null}>
          <TooltipProvider delayDuration={300}>
            <AreaPageBlocks
              blocks={blocks}
              links={() => null}
              // A view the page does not put in a card would be drawn here: this page has none.
              renderView={(view) => <section data-fleet-loose-view={view.name} />}
              renderCard={(stat, table) => <AreaPageCard stat={stat} table={table} snapshot={SNAPSHOT} />}
            />
          </TooltipProvider>
        </SettingsProvider>
      </VaultContext.Provider>,
    ),
  );
  return {
    stage,
    dispose: () => {
      flushSync(() => root.unmount());
      host.remove();
    },
  };
}

async function settled() {
  await document.fonts?.ready;
  await sleep(40);
}

// ---------------------------------------------------------------------------------------------------------------
// Measuring.
// ---------------------------------------------------------------------------------------------------------------

const all = <T extends HTMLElement = HTMLElement>(root: ParentNode, selector: string) =>
  Array.from(root.querySelectorAll<T>(selector));
const rect = (el: Element) => el.getBoundingClientRect();
const rem = () => Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
const px = (n: number) => `${Math.round(n)}px`;

const overlaps = (a: Element, b: Element) => {
  const x = rect(a);
  const y = rect(b);
  return (
    x.left < y.right - EPSILON && y.left < x.right - EPSILON && x.top < y.bottom - EPSILON && y.top < x.bottom - EPSILON
  );
};
const inside = (inner: Element, outer: Element) => {
  const i = rect(inner);
  const o = rect(outer);
  return (
    i.left >= o.left - EPSILON &&
    i.right <= o.right + EPSILON &&
    i.top >= o.top - EPSILON &&
    i.bottom <= o.bottom + EPSILON
  );
};

/** The distinct positions in a list of numbers, within a small tolerance. */
function distinct(values: readonly number[]): number[] {
  const found: number[] = [];
  for (const v of [...values].sort((a, b) => a - b)) {
    if (found.length === 0 || v - (found.at(-1) ?? 0) > 3) found.push(v);
  }
  return found;
}

/** True when a box clips or scrolls what it holds, so what sticks out of it is not sticking out of the page. */
function clips(el: HTMLElement): boolean {
  const style = getComputedStyle(el);
  return [style.overflowX, style.overflow].some(
    (v) => v === "auto" || v === "scroll" || v === "hidden" || v === "clip",
  );
}

/** Elements that stick out of the stage sideways, other than inside a box that scrolls or clips. */
function stickingOut(stage: HTMLElement): string[] {
  const edge = rect(stage);
  const out: string[] = [];
  for (const el of all(stage, "*")) {
    let ancestor = el.parentElement;
    let clipped = false;
    while (ancestor !== null && ancestor !== stage) {
      if (clips(ancestor)) {
        clipped = true;
        break;
      }
      ancestor = ancestor.parentElement;
    }
    if (clipped) continue;
    const box = rect(el);
    if (box.width === 0 && box.height === 0) continue;
    if (box.left < edge.left - EPSILON || box.right > edge.right + EPSILON) {
      out.push(
        `${el.tagName.toLowerCase()}${el.dataset ? `[${Object.keys(el.dataset)[0] ?? ""}]` : ""} ${px(box.left - edge.left)}..${px(box.right - edge.left)}`,
      );
    }
  }
  return out;
}

const tilesOf = (card: HTMLElement) => all(card, "[data-stat-grid] > [data-stat-tile]");

// ---------------------------------------------------------------------------------------------------------------
// One width.
// ---------------------------------------------------------------------------------------------------------------

/** What is wrong with the page at this width: an empty list is a pass. */
function layoutProblems(stage: HTMLElement, width: number): string[] {
  const problems: string[] = [];
  const unit = rem();
  const columns = all(stage, "[data-page-column]");
  const cards = all(stage, "[data-page-card]");
  if (columns.length !== 2) return [`${columns.length} columns, expected 2`];
  if (cards.length !== 2) return [`${cards.length} cards, expected 2`];
  const [first, second] = columns as [HTMLElement, HTMLElement];
  if (all(stage, "[data-fleet-loose-view]").length > 0) problems.push("a view is drawn outside a card");
  if ((first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) === 0)
    problems.push("the second column comes before the first in the page");

  // The columns follow their container: side by side from 48rem, stacked below.
  const a = rect(first);
  const b = rect(second);
  const side = width >= COLUMNS_REM * unit;
  if (side) {
    if (b.left < a.right - EPSILON) problems.push(`the columns overlap (${px(a.right)} / ${px(b.left)})`);
    if (Math.abs(a.top - b.top) > EPSILON) problems.push("the columns do not start on one line");
    if (Math.abs(a.width - b.width) > EPSILON) problems.push(`unequal columns ${px(a.width)} / ${px(b.width)}`);
  } else {
    if (b.top < a.bottom - EPSILON) problems.push("the second column is not below the first");
    if (Math.abs(a.left - b.left) > EPSILON) problems.push("the stacked columns are not aligned");
    if (Math.abs(a.width - width) > EPSILON || Math.abs(b.width - width) > EPSILON)
      problems.push(`stacked columns are ${px(a.width)} and ${px(b.width)} in ${width}px`);
  }

  // Nothing widens the page.
  if (stage.scrollWidth > stage.clientWidth + EPSILON) problems.push(`the page is widened to ${px(stage.scrollWidth)}`);
  const out = stickingOut(stage);
  if (out.length > 0) problems.push(`sticks out: ${out.slice(0, 3).join(", ")}`);

  cards.forEach((card, index) => {
    const spec = CARDS[index];
    if (spec === undefined) return;
    const at = (what: string) => `${spec.title}: ${what}`;
    const column = columns[index] as HTMLElement;
    if (!inside(card, column)) problems.push(at("the card is outside its column"));

    // One block, named by the stat's own title.
    const label = card.getAttribute("aria-labelledby");
    const heading = label === null ? null : document.getElementById(label);
    if (heading === null || heading.textContent !== spec.title)
      problems.push(at("the card is not labelled by its stat"));
    if (card.getAttribute("data-page-block") !== spec.title) problems.push(at("the card block has another name"));

    // The stat: six tiles in the grid, three by two when the view has the room.
    const view = card.querySelector<HTMLElement>("[data-view-stat]");
    const grid = card.querySelector<HTMLElement>("[data-stat-grid]");
    const tiles = tilesOf(card);
    if (view === null || grid === null) {
      problems.push(at("no stat grid"));
    } else {
      if (tiles.length !== 6) problems.push(at(`${tiles.length} tiles in the grid, expected 6 beside the headline`));
      const room = view.clientWidth;
      const across = room >= THREE_TILES_REM * unit ? 3 : room >= TWO_TILES_REM * unit ? 2 : 1;
      const lefts = distinct(tiles.map((t) => rect(t).left));
      const tops = distinct(tiles.map((t) => rect(t).top));
      if (lefts.length !== across || tops.length !== Math.ceil(tiles.length / across))
        problems.push(
          at(
            `${lefts.length} by ${tops.length} tiles in ${px(room)}, expected ${across} by ${Math.ceil(tiles.length / across)}`,
          ),
        );
      for (const tile of tiles) {
        if (tile.scrollWidth > tile.clientWidth + EPSILON) problems.push(at(`tile "${tile.textContent}" overflows`));
        if (!inside(tile, view)) problems.push(at(`tile "${tile.textContent}" is outside the stat`));
      }
    }

    // The header: badge and headline in the stat's header, clear of the title and of the actions.
    const header = card.querySelector<HTMLElement>("[data-view-header]");
    const title = heading;
    const headline = all(card, "[data-view-header] [data-stat-headline]");
    const badge = all(card, "[data-view-badge]");
    if (header === null || title === null) {
      problems.push(at("no header"));
    } else {
      if (headline.length !== 1) problems.push(at(`${headline.length} headline tiles in the header`));
      if (badge.length !== 1 || badge[0]?.textContent !== spec.badge)
        problems.push(at("the badge is missing or wrong"));
      const end = header.querySelector<HTMLElement>("[data-view-header-end]");
      const tone = headline[0]?.getAttribute("data-stat-tone");
      if (tone !== spec.tone) problems.push(at(`the headline tone is ${tone}, expected ${spec.tone}`));
      const menu = all(header, "a[data-expand-view], button[aria-label^='More for']");
      for (const other of [...badge, ...menu, title]) {
        const tile = headline[0];
        if (tile !== undefined && overlaps(tile, other))
          problems.push(at("the headline overlaps another part of the header"));
      }
      if (!inside(header, card)) problems.push(at("the header is outside the card"));
      if (end === null) problems.push(at("the headline has no place at the right of the header"));
      else {
        if (Math.abs(rect(end).right - rect(header).right) > EPSILON)
          problems.push(at("the headline and the actions are not at the right"));
        if (!inside(end, header)) problems.push(at("the headline sticks out of the header"));
      }
      for (const chip of badge) {
        const text = chip.firstElementChild as HTMLElement | null;
        if (text !== null && text.scrollWidth > text.clientWidth + EPSILON) problems.push(at("the badge is cut"));
        if (!inside(chip, card)) problems.push(at("the badge sticks out of the card"));
      }
      // The widest and the narrowest pages show the two arrangements of the header.
      const tile = headline[0];
      if (tile !== undefined && width >= 1500 && rect(tile).top >= rect(title).bottom)
        problems.push(at("the headline wraps below the title on a wide page"));
      if (tile !== undefined && width <= 400 && rect(tile).top < rect(title).bottom - EPSILON)
        problems.push(at("the headline stays beside the title on a phone"));
    }

    // Both views keep their actions: an expand link and a menu each, inside the card, big enough to hit.
    for (const name of [spec.stat, spec.stat.replace("-stat", "-table")]) {
      const expand = card.querySelector<HTMLElement>(`a[data-expand-view="${name}"]`);
      if (expand === null) problems.push(at(`no expand link for ${name}`));
      else if (!inside(expand, card) || rect(expand).width < 24)
        problems.push(at(`the expand link of ${name} is out of reach`));
    }
    const menus = all(card, "button[aria-label^='More for']");
    if (menus.length !== 2) problems.push(at(`${menus.length} menus, expected 2`));
    for (const menu of menus)
      if (!inside(menu, card) || rect(menu).width < 24) problems.push(at("a menu is out of reach"));

    // The table: three latest rows, newest first, its links, and a box that scrolls instead of widening the card.
    const tableName = spec.stat.replace("-stat", "-table");
    const section = card.querySelector<HTMLElement>(`[data-page-card-table="${tableName}"]`);
    const rows = all(card, "tbody tr");
    const dates = rows.map((row) => row.querySelector("td")?.textContent ?? "");
    const expected = LATEST[tableName] ?? [];
    if (section === null) problems.push(at("no table section"));
    if (dates.join() !== expected.join())
      problems.push(at(`rows ${dates.join(", ")}, expected ${expected.join(", ")}`));
    if (!/^3 of \d+ rows$/.test(card.querySelector("[data-view-count]")?.textContent ?? ""))
      problems.push(at("the row count does not say 3 of the rows"));
    const links = all<HTMLAnchorElement>(card, "tbody a[data-external-link]");
    if (links.length !== 3 || links.some((l) => !l.href.startsWith("https://")))
      problems.push(at(`${links.length} link chips, expected 3 to https addresses`));
    const wrapper = card.querySelector<HTMLElement>("table")?.parentElement ?? null;
    if (wrapper !== null) {
      if (!inside(wrapper, card)) problems.push(at("the table is outside the card"));
      if (wrapper.scrollWidth > wrapper.clientWidth + EPSILON && getComputedStyle(wrapper).overflowX !== "auto")
        problems.push(at("a table that is wider than the card does not scroll"));
    }
  });
  return problems;
}

/** The page outline lists each card once, by its stat, and never the table or a heading inside it. */
function outlineProblems(stage: HTMLElement): string[] {
  const problems: string[] = [];
  const found = scanOutline(stage);
  const items = buildOutline(found.candidates);
  const labels = items.map((i) => i.label);
  for (const card of CARDS) {
    const n = labels.filter((l) => l === card.title).length;
    if (n !== 1) problems.push(`"${card.title}" is listed ${n} times`);
    if (labels.includes(card.table)) problems.push(`the table "${card.table}" is listed on its own`);
    if (items.find((i) => i.label === card.title)?.viewBlock !== true)
      problems.push(`"${card.title}" is not a block of the page`);
  }
  const expected = ["Fuel", "Fuel at a glance", "Workshop", "Workshop at a glance"];
  if ([...labels].sort().join("|") !== [...expected].sort().join("|"))
    problems.push(`the outline is: ${labels.join(", ")}`);
  return problems;
}

// ---------------------------------------------------------------------------------------------------------------
// Colour, per theme.
// ---------------------------------------------------------------------------------------------------------------

type Rgb = readonly [number, number, number];

/** What the eye sees when these CSS colours are laid one over the other on white; null when one can't be read. */
function paint(layers: readonly string[]): Rgb | null {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context === null) return null;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, 1, 1);
  for (const css of layers) {
    context.fillStyle = "#010203";
    context.fillStyle = css;
    if (context.fillStyle === "#010203" && css.replace(/\s/g, "").toLowerCase() !== "#010203") return null;
    context.fillRect(0, 0, 1, 1);
  }
  const data = context.getImageData(0, 0, 1, 1).data;
  return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0];
}

function luminance([r, g, b]: Rgb): number {
  const linear = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** The card's own surface: the block around it has no background. */
const surfaceOf = (block: HTMLElement) => block.querySelector<HTMLElement>('[data-view-kind="card"]') ?? block;

/** The contrast of an element's own text on its own background, laid over the card's. */
function ratio(card: HTMLElement, surface: HTMLElement, text: HTMLElement): number | null {
  const base = getComputedStyle(surfaceOf(card)).backgroundColor;
  const back = getComputedStyle(surface).backgroundColor;
  const ink = getComputedStyle(text).color;
  const ground = paint([base, back]);
  const letters = paint([base, back, ink]);
  return ground === null || letters === null ? null : contrast(ground, letters);
}

function themeProblems(stage: HTMLElement): { problems: string[]; ground: Rgb | null } {
  const problems: string[] = [];
  const cards = all(stage, "[data-page-card]");
  const ground = cards[0] === undefined ? null : paint([getComputedStyle(surfaceOf(cards[0])).backgroundColor]);
  for (const card of cards) {
    const name = card.getAttribute("data-page-block") ?? "card";
    const tiles = [...all(card, "[data-view-header] [data-stat-headline]"), ...tilesOf(card)];
    const toned = tiles.filter((t) => t.hasAttribute("data-stat-tone"));
    const plain = tiles.filter((t) => !t.hasAttribute("data-stat-tone"));
    const headline = tiles[0];
    if (headline === undefined || plain[0] === undefined) {
      problems.push(`${name}: no tiles to compare`);
      continue;
    }
    // The tone is a tint of its own: the headline tile is not the colour of a tile without one.
    const tint = getComputedStyle(headline).backgroundColor;
    if (tint === getComputedStyle(plain[0]).backgroundColor)
      problems.push(`${name}: the headline's tone does not tint its tile`);
    for (const tile of [...toned, ...plain.slice(0, 2)]) {
      for (const part of ["[data-stat-label]", "[data-stat-value]"]) {
        const text = tile.querySelector<HTMLElement>(part);
        if (text === null) continue;
        const r = ratio(card, tile, text);
        if (r === null) problems.push(`${name}: a colour could not be read`);
        else if (r < AA) problems.push(`${name}: "${tile.textContent}" ${part.slice(11, -1)} is ${r.toFixed(2)}:1`);
      }
    }
    const badge = card.querySelector<HTMLElement>("[data-view-badge]");
    const label = badge?.firstElementChild as HTMLElement | null | undefined;
    if (badge !== null && label !== null && label !== undefined) {
      const r = ratio(card, badge, label);
      if (r === null) problems.push(`${name}: a colour could not be read`);
      else if (r < AA) problems.push(`${name}: the badge is ${r.toFixed(2)}:1`);
    }
  }
  return { problems, ground };
}

// ---------------------------------------------------------------------------------------------------------------
// The whole page in a window of a real size.
// ---------------------------------------------------------------------------------------------------------------

/**
 * A window the owner actually has. A page cannot resize its own window, so the fixture is an `<iframe>` of exactly
 * this size: its media queries, `svh` units, fixed sidebar and page scroll are those of a window this big. The CSS
 * pixels of a zoomed window are the screen's divided by the zoom (1440×900 at 125% is 1152×720).
 */
interface Viewport {
  readonly width: number;
  readonly height: number;
  readonly label: string;
  /** The goal of the layout: both cards, whole, in the first screen, with the tiles three by two. */
  readonly fits: boolean;
}

const VIEWPORTS: readonly Viewport[] = [
  { width: 1440, height: 900, label: "1440×900 at 100%", fits: true },
  { width: 1366, height: 768, label: "1366×768 at 100%", fits: true },
  { width: 1152, height: 720, label: "1440×900 at 125% zoom", fits: false },
  { width: 1093, height: 614, label: "1366×768 at 125% zoom", fits: false },
  { width: 1024, height: 768, label: "narrow window 1024×768", fits: false },
  { width: 700, height: 900, label: "half-screen window 700×900", fits: false },
];

/**
 * The smallest text a card may draw: 0.6875rem for the app's chips and column heads (the badge, a link chip in a
 * cell, a table's head), 0.75rem for what the owner reads (a tile's label and value, the rest of a table's cells).
 */
const MIN_CHIP_PX = 11;
const MIN_TEXT_PX = 12;
const READ_TEXT = "[data-stat-label], [data-stat-value], td";
/** A chip is a chip wherever it sits: a link chip in a table cell keeps the chips' size. */
const CHIP = "[data-external-link], [data-view-badge]";

interface Window_ {
  readonly frame: HTMLIFrameElement;
  readonly doc: Document;
  readonly win: Window;
  readonly dispose: () => void;
}

/** The stylesheets of the running app, copied into the frame (links only: the CSP has no inline styles). */
async function copyStyles(doc: Document): Promise<void> {
  const loads: Promise<void>[] = [];
  for (const node of Array.from(document.querySelectorAll<HTMLElement>('link[rel="stylesheet"], style'))) {
    const copy = doc.importNode(node, true) as HTMLElement;
    if (copy.tagName === "LINK") {
      loads.push(
        new Promise<void>((resolve) => {
          copy.addEventListener("load", () => resolve(), { once: true });
          copy.addEventListener("error", () => resolve(), { once: true });
          setTimeout(resolve, 3000);
        }),
      );
    }
    doc.head.append(copy);
  }
  await Promise.all(loads);
}

async function openWindow(viewport: Viewport, theme: "light" | "dark"): Promise<Window_ | string> {
  const frame = document.createElement("iframe");
  frame.setAttribute(FIXTURE, "");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = `position:fixed;top:0;left:-20000px;width:${viewport.width}px;height:${viewport.height}px;border:0;visibility:hidden;pointer-events:none;`;
  document.body.append(frame);
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (doc === null || win === null) {
    frame.remove();
    return "the page cannot make a window of its own (no iframe document)";
  }
  doc.open();
  doc.write("<!doctype html><html lang='en'><head><meta charset='utf-8'></head><body></body></html>");
  doc.close();
  const html = doc.documentElement;
  html.dataset["theme"] = theme;
  html.dataset["density"] = document.documentElement.dataset["density"] ?? "comfortable";
  await copyStyles(doc);
  await doc.fonts?.ready;
  return { frame, doc, win, dispose: () => frame.remove() };
}

/** The production page: the shell with its sidebar open, and the fleet area's Overview tab. */
function mountPage(view: Window_, theme: "light" | "dark"): () => void {
  const host = view.doc.createElement("div");
  host.id = "root";
  view.doc.body.append(host);
  const root = createRoot(host);
  flushSync(() =>
    root.render(
      <VaultContext.Provider value={{ state: STATE, reload: () => {} }}>
        <SettingsProvider initial={settings(theme)} brainScope={null}>
          <TooltipProvider delayDuration={300}>
            <Shell route={{ view: "areas", area: "fleet" }}>
              <AreasPage snapshot={SNAPSHOT} files={FILES} area="fleet" />
            </Shell>
          </TooltipProvider>
        </SettingsProvider>
      </VaultContext.Provider>,
    ),
  );
  return () => flushSync(() => root.unmount());
}

interface PageMeasure {
  readonly problems: string[];
  readonly report: string;
}

/** Everything wrong with the page in this window, and what was measured. */
function measurePage(view: Window_, viewport: Viewport): PageMeasure {
  const { doc, win } = view;
  const problems: string[] = [];
  const style = (el: Element) => win.getComputedStyle(el);
  const box = (el: Element) => el.getBoundingClientRect();
  const q = <T extends Element = HTMLElement>(sel: string, root: ParentNode = doc) => root.querySelector<T>(sel);
  const qa = <T extends Element = HTMLElement>(sel: string, root: ParentNode = doc) =>
    Array.from(root.querySelectorAll<T>(sel));
  const visible = (el: Element) => {
    const s = style(el);
    const b = box(el);
    return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0 && b.width > 0 && b.height > 0;
  };
  const W = viewport.width;
  const H = viewport.height;
  const root = doc.documentElement;

  // The shell: the sidebar is open (a fixed panel at the left) from the md breakpoint, a menu button below it.
  const sidebar = q("nav[data-sidebar]");
  const main = q("main[data-route]");
  const mobile = W < 768;
  const side = sidebar === null ? 0 : box(sidebar).width;
  if (!mobile && (sidebar === null || !visible(sidebar) || side < 200 || box(sidebar).left > EPSILON))
    problems.push(`the sidebar is not open at the left (${px(side)})`);
  if (main === null) return { problems: [...problems, "no page"], report: "" };

  // The page head: back link, the area's title, its summary, and the tabs.
  const title = q("h1", main);
  const lead = Array.from(main.querySelectorAll("p")).find((p) => p.textContent?.startsWith("Fuel and workshop"));
  const tabs = q("[data-area-tabs]", main);
  if (title?.textContent?.trim() !== "Fleet") problems.push(`the title is "${title?.textContent ?? ""}"`);
  if (lead === undefined || !visible(lead)) problems.push("the area's summary is not shown");
  if (tabs === null || qa("a", tabs).length < 2) problems.push("the area's tabs are not shown");
  else if (box(tabs).right > W + EPSILON) problems.push("the tabs stick out of the window");

  // Nothing widens the window: no sideways scroll.
  if (root.scrollWidth > W + EPSILON) problems.push(`the page is ${px(root.scrollWidth)} wide in ${W}px`);

  const cards = qa("[data-page-card]", main);
  if (cards.length !== 2) return { problems: [...problems, `${cards.length} cards, expected 2`], report: "" };
  const [a, b] = cards.map(box) as [DOMRect, DOMRect];
  const sideBySide = Math.abs(a.top - b.top) <= EPSILON && b.left >= a.right - EPSILON;
  const content = box(cards[0]?.closest("[data-page-layout]") ?? main);
  // The columns' own rule: side by side from 48rem of the page's column, whatever the window.
  const wantSide = content.width >= COLUMNS_REM * 16 - EPSILON;
  if (sideBySide !== wantSide)
    problems.push(`the cards are ${sideBySide ? "side by side" : "stacked"} in ${px(content.width)} of page`);
  const bottom = Math.max(a.bottom, b.bottom) + win.scrollY;
  const fitsNow = bottom <= H + EPSILON;
  if (viewport.fits && !fitsNow)
    problems.push(`the cards end at ${px(bottom)}, below the ${H}px window: the owner must scroll to see them whole`);

  // Each card: tiles, header, actions, rows, and text that is neither cut nor tiny.
  const shapes: string[] = [];
  let smallest = Number.POSITIVE_INFINITY;
  const parts: string[] = [];
  cards.forEach((card, index) => {
    const spec = CARDS[index];
    if (spec === undefined) return;
    const at = (what: string) => `${spec.title}: ${what}`;
    const tiles = qa("[data-stat-grid] > [data-stat-tile]", card);
    const lefts = distinct(tiles.map((t) => box(t).left));
    const tops = distinct(tiles.map((t) => box(t).top));
    const tileWidth = tiles[0] === undefined ? 0 : box(tiles[0]).width;
    shapes.push(`${lefts.length}×${tops.length} (${px(tileWidth)})`);
    if (tiles.length !== 6) problems.push(at(`${tiles.length} tiles, expected 6`));
    if (lefts.length * tops.length !== tiles.length || tops.length !== Math.ceil(tiles.length / lefts.length))
      problems.push(at(`a ragged grid of ${lefts.length} by ${tops.length}`));
    if (viewport.fits && (lefts.length !== 3 || tops.length !== 2))
      problems.push(at(`${lefts.length} by ${tops.length} tiles, expected 3 by 2`));
    if (sideBySide && lefts.length < 2) problems.push(at("one tile per row beside the other card"));
    for (const tile of tiles) {
      if (tile.scrollWidth > tile.clientWidth + EPSILON || tile.scrollHeight > tile.clientHeight + EPSILON)
        problems.push(at(`tile "${tile.textContent}" is cut`));
      for (const part of qa("[data-stat-label], [data-stat-value]", tile))
        if (box(part).right > box(tile).right + EPSILON || box(part).bottom > box(tile).bottom + EPSILON)
          problems.push(at(`"${part.textContent}" sticks out of its tile`));
    }
    const h = (sel: string) => {
      const el = q(sel, card);
      return el === null ? "-" : px(box(el).height);
    };
    parts.push(
      `${index + 1}: header ${h("[data-view-header]")}, grid ${h("[data-stat-grid]")}, tile ${h("[data-stat-grid] > [data-stat-tile]")}, table part ${h("[data-page-card-table]")}, row ${h("tbody tr")}`,
    );
    const header = q("[data-view-header]", card);
    const headline = q("[data-view-header] [data-stat-headline]", card);
    const badge = q("[data-view-badge]", card);
    if (header === null || headline === null || !visible(headline)) problems.push(at("no headline in the header"));
    else if (box(headline).right > box(card).right + EPSILON || box(headline).left < box(card).left - EPSILON)
      problems.push(at("the headline sticks out of the card"));
    const badgeText = badge?.firstElementChild ?? null;
    if (badge === null || !visible(badge) || badge.textContent !== spec.badge) problems.push(at("no badge"));
    else if (badgeText !== null && badgeText.scrollWidth > badgeText.clientWidth + EPSILON)
      problems.push(at("the badge is cut"));
    // The actions of both views, shown (not only on hover), inside the card and the window, big enough to hit.
    const actions = [...qa("a[data-expand-view]", card), ...qa("button[aria-label^='More for']", card)];
    if (actions.length !== 4) problems.push(at(`${actions.length} actions, expected 4`));
    for (const action of actions) {
      const r = box(action);
      if (!visible(action) || r.width < 24 || r.height < 24) problems.push(at("an action is hidden or too small"));
      else if (r.left < box(card).left - EPSILON || r.right > box(card).right + EPSILON || r.right > W + EPSILON)
        problems.push(at("an action is out of reach"));
    }
    // The three latest rows, whole: a table that has to scroll sideways hides columns.
    const rows = qa("tbody tr", card);
    const expected = LATEST[spec.stat.replace("-stat", "-table")] ?? [];
    const dates = rows.map((r) => r.querySelector("td")?.textContent ?? "");
    if (dates.join() !== expected.join()) problems.push(at(`rows ${dates.join(", ")}`));
    const count = q("[data-view-count]", card);
    if (count === null || !visible(count) || !/^3 of 6 rows$/.test(count.textContent ?? ""))
      problems.push(at("the row count is not shown"));
    const wrapper = q("table", card)?.parentElement ?? null;
    if (wrapper !== null && viewport.fits && wrapper.scrollWidth > wrapper.clientWidth + EPSILON)
      problems.push(at(`the table scrolls sideways (${px(wrapper.scrollWidth)} in ${px(wrapper.clientWidth)})`));
    for (const chip of qa("[data-external-link] > span", card))
      if (chip.scrollWidth > chip.clientWidth + EPSILON) problems.push(at(`the link "${chip.textContent}" is cut`));
    for (const cell of qa("td, th", card))
      if (cell.scrollHeight > cell.clientHeight + EPSILON && style(cell).overflow !== "visible")
        problems.push(at(`a cell is cut: "${cell.textContent}"`));
    // Tiny text: every piece of text in the card, as the browser computed it.
    for (const el of qa("*", card)) {
      if (!Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim() !== ""))
        continue;
      if (!visible(el) || el.closest(".sr-only") !== null) continue;
      const size = Number.parseFloat(style(el).fontSize);
      const read = el.closest(READ_TEXT) !== null && el.closest(CHIP) === null;
      if (size < (read ? MIN_TEXT_PX : MIN_CHIP_PX) - 0.01)
        problems.push(at(`text of ${size}px: ${el.tagName.toLowerCase()} "${el.textContent?.slice(0, 24)}"`));
      smallest = Math.min(smallest, size);
    }
  });

  // The page outline's rail sits in the right margin: it never covers a card.
  const rail = q("[data-page-outline='rail'] [data-outline-panel]");
  if (rail !== null && visible(rail) && cards.some((card) => box(card).right > box(rail).left + EPSILON))
    problems.push("the page outline covers a card");

  const heights = cards.map((c) => px(box(c).height)).join(" and ");
  const report =
    `sidebar ${px(side)}, page column ${px(content.width)}, cards ${sideBySide ? "side by side" : "stacked"} ` +
    `${px(a.width)} wide, ${heights} high, from ${px(Math.min(a.top, b.top) + win.scrollY)} to ${px(bottom)} ` +
    `in a ${H}px window (${fitsNow ? "no scroll" : `${px(bottom - H)} below`}); tiles ${shapes.join(" / ")}; ` +
    `smallest text ${smallest}px; page ${px(root.scrollHeight)} high; head: title at ${px(title === null ? 0 : box(title).top)}, ` +
    `tabs end at ${px(tabs === null ? 0 : box(tabs).bottom)}; ${parts.join("; ")}`;
  return { problems, report };
}

/** The page drawn in each window, both themes where the goal applies. */
async function checkWindows(): Promise<FleetCheck[]> {
  const results: FleetCheck[] = [];
  const original = window.matchMedia;
  const runs: [Viewport, "light" | "dark"][] = VIEWPORTS.flatMap((v) =>
    v.fits
      ? ([
          [v, "light"],
          [v, "dark"],
        ] as [Viewport, "light" | "dark"][])
      : [[v, "light"] as [Viewport, "light"]],
  );
  for (const [viewport, theme] of runs) {
    const name = `Fleet page in a ${viewport.label} window (${theme}): sidebar, head, two cards${viewport.fits ? " whole in the first screen, tiles 3 by 2" : ", no overflow"}`;
    const opened = await openWindow(viewport, theme);
    if (typeof opened === "string") {
      results.push({ name, ok: false, detail: opened });
      continue;
    }
    // The page's media queries in script (the sidebar's narrow mode, the outline's rail) ask the frame's window.
    window.matchMedia = (query: string) => opened.win.matchMedia(query);
    let unmount: (() => void) | undefined;
    try {
      unmount = mountPage(opened, theme);
      await opened.doc.fonts?.ready;
      await sleep(80);
      const { problems, report } = measurePage(opened, viewport);
      results.push({
        name,
        ok: problems.length === 0,
        detail: problems.length === 0 ? report : `${problems.slice(0, 6).join("; ")} [${report}]`,
      });
    } catch (error) {
      results.push({ name, ok: false, detail: error instanceof Error ? error.message : String(error) });
    } finally {
      unmount?.();
      window.matchMedia = original;
      opened.dispose();
    }
  }
  return results;
}

// ---------------------------------------------------------------------------------------------------------------
// The checks.
// ---------------------------------------------------------------------------------------------------------------

/** Widths of the page's own column: a wide screen, a wide laptop, a tablet, just under 48rem, and a phone. */
const WIDTHS: readonly (readonly [number, string])[] = [
  [1600, "wide screen"],
  [1180, "wide laptop"],
  [900, "tablet, columns side by side"],
  [700, "just under the columns' width, stacked"],
  [360, "phone, stacked"],
];

/** The two themes at a width that has both columns and at the phone's. */
const THEME_WIDTHS: readonly number[] = [1180, 360];

const verdict = (name: string, problems: readonly string[], ok: string): FleetCheck => ({
  name,
  ok: problems.length === 0,
  detail: problems.length === 0 ? ok : problems.slice(0, 4).join("; "),
});

export async function checkFleetCards(): Promise<FleetCheck[]> {
  const results: FleetCheck[] = [];
  const pageBefore = document.documentElement.scrollWidth;
  const html = document.documentElement;
  const themeBefore = html.dataset["theme"];

  const blocks = composePage(PAGE, VIEWS);
  const [layout] = blocks;
  const composed =
    blocks.length === 1 &&
    layout?.kind === "columns" &&
    layout.columns.every((column) => column.length === 2 && column[1]?.kind === "card");
  results.push({
    name: "The fleet page composes as two columns, each with a heading and a card",
    ok: composed,
    detail: composed ? "one columns block, two cards" : `composed: ${blocks.map((b) => b.kind).join(", ")}`,
  });
  if (!composed) return results;

  try {
    for (const [width, label] of WIDTHS) {
      const fixture = mount(width, blocks);
      try {
        await settled();
        const problems = layoutProblems(fixture.stage, width);
        const grid = tilesOf(fixture.stage.querySelector("[data-page-card]") ?? fixture.stage);
        const shape = `${distinct(grid.map((t) => rect(t).left)).length} by ${distinct(grid.map((t) => rect(t).top)).length} tiles`;
        // A wide page has the room for three by two: the rule above must not pass by showing less than that.
        if (width === 1600 && shape !== "3 by 2 tiles")
          problems.push(`the wide page shows ${shape}, expected 3 by 2 tiles`);
        results.push(
          verdict(
            `Fleet cards at ${width}px (${label}): columns, tiles, header, rows and actions`,
            problems,
            `${shape}`,
          ),
        );
        const outline = outlineProblems(fixture.stage);
        results.push(
          verdict(
            `Fleet cards at ${width}px: one outline entry per card`,
            outline,
            "each card once, by its stat's title",
          ),
        );
      } finally {
        fixture.dispose();
      }
    }

    // Both themes, each drawn again from the stylesheet's own tokens.
    const grounds = new Map<string, string>();
    for (const theme of ["light", "dark"] as const) {
      html.dataset["theme"] = theme;
      for (const width of THEME_WIDTHS) {
        const fixture = mount(width, blocks, theme);
        try {
          await settled();
          const { problems, ground } = themeProblems(fixture.stage);
          const layoutOnly = layoutProblems(fixture.stage, width);
          grounds.set(`${theme}`, ground === null ? "" : ground.join(","));
          results.push(
            verdict(
              `Fleet cards in the ${theme} theme at ${width}px: tone tint, text contrast and layout`,
              [...problems, ...layoutOnly],
              "tinted headline, AA text, no overflow",
            ),
          );
        } finally {
          fixture.dispose();
        }
      }
    }
    // The whole page, in windows of the sizes owners have.
    results.push(...(await checkWindows()));
    results.push({
      name: "The two themes draw the cards in different colours, so the checks above tell them apart",
      ok:
        grounds.get("light") !== undefined &&
        grounds.get("light") !== "" &&
        grounds.get("light") !== grounds.get("dark"),
      detail: `light ${grounds.get("light")}, dark ${grounds.get("dark")}`,
    });
  } finally {
    if (themeBefore === undefined) delete html.dataset["theme"];
    else html.dataset["theme"] = themeBefore;
  }

  const left = document.querySelectorAll(`[${FIXTURE}]`).length;
  const after = document.documentElement.scrollWidth;
  results.push({
    name: "The fleet fixtures leave the page unchanged",
    ok: left === 0 && after <= pageBefore + EPSILON,
    detail:
      left === 0 && after <= pageBefore + EPSILON
        ? `page width ${pageBefore}px, no fixture left`
        : `page width ${pageBefore}px before, ${after}px after; ${left} fixtures left`,
  });
  return results;
}
