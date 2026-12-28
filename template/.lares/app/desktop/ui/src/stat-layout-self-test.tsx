/**
 * Self-test for the layout of stat views (views/ViewKinds.tsx, styles.css "Stat tiles"): the geometry a unit test
 * cannot see. It renders the real `ViewChart` over a made-up dataset into a temporary, invisible fixture in the live
 * document (so the real stylesheet, fonts and theme apply), measures the laid-out boxes at several container
 * widths, and removes the fixture again. It reads nothing from the vault and writes nothing. Nothing calls
 * `checkStatLayout()` yet: the walkthrough (self-test.ts) adds it to its list of checks.
 */
import { buildSnapshot, type VaultPath, type ViewRecord, vaultPath } from "@lares/core";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "./components/ui/tooltip.tsx";
import { EMPTY_SETTINGS, SettingsProvider } from "./settings.tsx";
import { VaultContext, type VaultState } from "./vault.tsx";
import { ViewChart } from "./views/ViewKinds.tsx";

export interface StatLayoutCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** Sub-pixel rounding and borders: a box this close to a limit is on it. */
const EPSILON = 1.5;
const REM = 16;

const files = new Map<VaultPath, string>([
  [
    vaultPath(".lares/schemas/datasets/stat-fixture.resource.json"),
    JSON.stringify({
      name: "stat-fixture",
      path: "stat-fixture.csv",
      schema: {
        fields: [
          { name: "day", type: "date" },
          { name: "amount_eur", type: "number" },
          { name: "units", type: "integer" },
        ],
      },
    }),
  ],
  [vaultPath("stat-fixture.csv"), "day,amount_eur,units\n2026-12-05,1200000000.5,4\n2026-12-20,34.5,5\n"],
]);

const snapshot = buildSnapshot(files);
const state: VaultState = {
  kind: "ready",
  snapshot,
  files,
  documents: new Set<string>(),
  name: "Fixture",
  today: "2026-12-27",
  checked: 0,
} as unknown as VaultState;

const TONES = ["chart-1", "chart-2", "chart-3", "chart-4", "chart-5", "chart-6"] as const;
const tile = (i: number, extra: Record<string, unknown> = {}) => ({
  label: `Tile ${i + 1}`,
  aggregate: "sum",
  field: i === 0 ? "amount_eur" : "units",
  ...extra,
});

function statView(tiles: Record<string, unknown>[], extra: Record<string, unknown> = {}): ViewRecord {
  return {
    name: "stat-fixture",
    path: ".lares/views/stat-fixture.view.yaml",
    title: "Fixture numbers",
    placement: { page: true },
    source: { dataset: "stat-fixture" },
    kind: "stat",
    stat: { period: { field: "day", unit: "month" }, tiles },
    ...extra,
  } as unknown as ViewRecord;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface Fixture {
  readonly stage: HTMLElement;
  readonly dispose: () => void;
}

/** The fixture is out of sight and out of reach, but laid out, so every box has a real size. */
function mount(width: number, node: ReactNode): Fixture {
  const host = document.createElement("div");
  host.setAttribute("data-stat-layout-fixture", "");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = "position:fixed;top:0;left:-20000px;visibility:hidden;pointer-events:none;";
  const stage = document.createElement("div");
  stage.className = "flex flex-col bg-background text-foreground";
  stage.style.width = `${width}px`;
  host.append(stage);
  document.body.append(host);
  const root = createRoot(stage);
  flushSync(() =>
    root.render(
      <VaultContext.Provider value={{ state, reload: () => {} }}>
        <SettingsProvider initial={EMPTY_SETTINGS} brainScope={null}>
          <TooltipProvider delayDuration={300}>{node}</TooltipProvider>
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

const all = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll<HTMLElement>(selector));
const distinct = (values: number[]) => new Set(values.map((v) => Math.round(v))).size;

/** The columns and rows of the tiles in a grid, read from where the boxes are. */
function shape(stage: HTMLElement): { columns: number; rows: number } {
  const boxes = all(stage, "[data-stat-grid] > [data-stat-tile]").map((t) => t.getBoundingClientRect());
  return { columns: distinct(boxes.map((b) => b.left)), rows: distinct(boxes.map((b) => b.top)) };
}

/** A colour of any CSS notation (a mixed colour included) as sRGB bytes, by painting it. */
function rgba(color: string): [number, number, number] | null {
  const context = document.createElement("canvas").getContext("2d");
  if (context === null) return null;
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = "#010203";
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const data = context.getImageData(0, 0, 1, 1).data;
  return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0];
}
function contrast(a: string, b: string): number | null {
  const [ca, cb] = [rgba(a), rgba(b)];
  if (ca === null || cb === null) return null;
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const lum = ([r, g, b]: [number, number, number]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const [hi, lo] = [lum(ca), lum(cb)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

type Verdict = string | null;

async function run(
  name: string,
  width: number,
  node: ReactNode,
  check: (stage: HTMLElement) => Verdict,
): Promise<StatLayoutCheck> {
  let fixture: Fixture | null = null;
  try {
    fixture = mount(width, node);
    await document.fonts?.ready;
    await sleep(30);
    const problem = check(fixture.stage);
    return { name, ok: problem === null, detail: problem ?? `${width}px wide` };
  } catch (error) {
    return { name, ok: false, detail: error instanceof Error ? error.message : String(error) };
  } finally {
    fixture?.dispose();
  }
}

/** The room a view gets in rem; the grid's breakpoints are in rem of the container. */
const wide = (rem: number) => Math.round(rem * REM) + 2;

const expectShape = (stage: HTMLElement, columns: number, rows: number): Verdict => {
  const got = shape(stage);
  return got.columns === columns && got.rows === rows
    ? null
    : `${got.columns} columns by ${got.rows} rows, expected ${columns} by ${rows}`;
};

const noOverflow = (stage: HTMLElement): Verdict => {
  if (stage.scrollWidth > stage.clientWidth + EPSILON) return "the view is wider than its room";
  for (const tile of all(stage, "[data-stat-tile]"))
    if (tile.scrollWidth > tile.clientWidth + EPSILON) return `the tile "${tile.textContent ?? ""}" overflows`;
  return null;
};

/**
 * Renders stat views at several container widths and checks the laid-out boxes: the columns of the grid, that a long
 * amount stays inside its tile, where the headline and the badge go, and that a tone's label is readable.
 */
export async function checkStatLayout(): Promise<StatLayoutCheck[]> {
  const pageBefore = document.documentElement.scrollWidth;
  const results: StatLayoutCheck[] = [];
  const six = statView(Array.from({ length: 6 }, (_, i) => tile(i, { tone: TONES[i] })));
  const eight = statView(Array.from({ length: 8 }, (_, i) => tile(i)));
  const four = statView(Array.from({ length: 4 }, (_, i) => tile(i)));
  const chart = (view: ViewRecord) => <ViewChart view={view} snapshot={snapshot} heading />;

  results.push(
    await run("six tiles are three by two when they fit", wide(40), chart(six), (s) => expectShape(s, 3, 2)),
    await run("six tiles shrink to two columns, then one", wide(28), chart(six), (s) => expectShape(s, 2, 3)),
    await run("six tiles are one column when narrow", wide(16), chart(six), (s) => expectShape(s, 1, 6)),
    await run("eight tiles fit in two rows when wide", wide(48), chart(eight), (s) => expectShape(s, 4, 2)),
    await run("four tiles are four across when wide", wide(48), chart(four), (s) => expectShape(s, 4, 1)),
    await run("four tiles shrink to two by two", wide(36), chart(four), (s) => expectShape(s, 2, 2)),
    await run("a long amount stays inside its tile in the narrowest three-column grid", wide(34), chart(six), (s) => {
      const first = all(s, "[data-stat-value]")[0];
      return first === undefined
        ? "no value"
        : (noOverflow(s) ?? (first.textContent?.includes("1,200,000,035.00") ? null : "wrong amount"));
    }),
    await run("a narrow view never scrolls sideways", wide(12), chart(six), noOverflow),
  );

  const headlined = statView([tile(0, { headline: true, tone: "chart-2" }), tile(1), tile(2)], { badge: "Q4 2026" });
  const menu = (
    <button type="button" data-stat-menu="">
      More
    </button>
  );
  const withMenu = <ViewChart view={headlined} snapshot={snapshot} heading menu={menu} />;
  results.push(
    await run("the headline is on the title's line at the right, beside the badge, once", wide(48), withMenu, (s) => {
      const headline = all(s, "[data-stat-headline]");
      const title = s.querySelector("h3")?.getBoundingClientRect();
      const badge = s.querySelector("[data-view-badge]")?.getBoundingClientRect();
      const box = headline[0]?.getBoundingClientRect();
      const button = s.querySelector("[data-stat-menu]")?.getBoundingClientRect();
      if (headline.length !== 1 || !title || !badge || !box || !button) return "missing title, badge, headline or menu";
      if (badge.left < title.right - EPSILON) return "the badge is not after the title";
      if (box.left < badge.right - EPSILON) return "the headline is not at the right of the badge";
      if (Math.abs(box.top - title.top) > box.height) return "the headline is not on the title's line";
      if (button.left < box.right - EPSILON) return "the menu is not at the far right";
      return noOverflow(s);
    }),
    await run("a narrow header puts the headline below and keeps everything inside", wide(14), withMenu, (s) => {
      const box = s.querySelector("[data-stat-headline]")?.getBoundingClientRect();
      const bounds = s.getBoundingClientRect();
      if (!box) return "no headline";
      if (box.right > bounds.right + EPSILON || box.left < bounds.left - EPSILON)
        return "the headline is outside its room";
      return noOverflow(s);
    }),
    await run("a toned tile's label is AA on its tint, and the tile has a tint", wide(40), chart(six), (s) => {
      for (const tile of all(s, "[data-stat-tone]")) {
        const style = getComputedStyle(tile);
        const label = tile.querySelector("[data-stat-label]");
        if (label === null) return "no label";
        const background = rgba(style.backgroundColor);
        const card = rgba(getComputedStyle(document.body).getPropertyValue("--card").trim() || "#ffffff");
        if (background === null) return "no tile colour";
        if (card !== null && background.join() === card.join())
          return `${tile.getAttribute("data-stat-tone")} has no tint`;
        const ratio = contrast(getComputedStyle(label).color, style.backgroundColor);
        if (ratio === null) return "the label's colour can't be read";
        if (ratio < 4.5) return `${tile.getAttribute("data-stat-tone")} label is ${ratio.toFixed(2)}:1`;
      }
      return null;
    }),
  );

  const grew = document.documentElement.scrollWidth - pageBefore;
  results.push({
    name: "the stat fixtures leave the page's width alone",
    ok: grew <= EPSILON,
    detail: grew <= EPSILON ? "the page did not grow" : `the page grew by ${Math.round(grew)}px`,
  });
  return results;
}
