/**
 * Self-test for the desktop zoom (docs/operations/sidebar-settings.md, "Desktop zoom"), in the built app: what a unit
 * test cannot see. It presses the real shortcuts at the window, reads the window's actual zoom from the layout
 * (`innerWidth`: the app's page zoom divides the width in CSS pixels), reads the settings file back through the
 * app's own `settings_read`, uses the Settings controls, makes a save fail on purpose, and lays out a real chart and
 * real Markdown tables while the zoom changes under them. It reads nothing from the vault, and leaves the settings
 * file as it found it. `checkZoom(root, Chart)` is called by the built walkthrough (self-test.ts), once the app is
 * rendered and the chart chunk has been loaded (the Chart is passed in, so this file never loads Vega itself).
 *
 * In web mode (`lares serve`) there is no desktop zoom: the same keys must reach the browser untouched and Settings
 * has no zoom row. The checks say so instead of silently passing.
 *
 * Not covered here, because it needs a restart of the app: that a saved zoom is applied when the app starts. Rust's
 * `zoom_factor` and `brain_zoom` tests cover the rule, and the release checklist covers reopening the app.
 */
import type { ChartRow } from "@lares/core";
import { type ReactNode, StrictMode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type ChartComponent from "./chart.tsx";
import { DESKTOP, invoke } from "./ipc.ts";
import { Markdown } from "./markdown.tsx";

export interface ZoomCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

type ChartType = typeof ChartComponent;

/** Sub-pixel rounding and borders: a box this close to a limit is on it. */
const EPSILON = 1.5;
/** How far the measured zoom may be from the asked one (a fraction): window widths are whole pixels. */
const RATIO_TOLERANCE = 0.015;
const SETTLE_MS = 5000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Polls until `probe` returns null (nothing wrong) or the time is up; returns the last problem. */
async function until(probe: () => string | null | Promise<string | null>, ms = SETTLE_MS): Promise<string | null> {
  const end = performance.now() + ms;
  let problem = await probe();
  while (problem !== null && performance.now() < end) {
    await sleep(50);
    problem = await probe();
  }
  return problem;
}

// --- keys ---------------------------------------------------------------------------------------------------------

type Key = KeyboardEventInit & { readonly key: string; readonly code: string };

/** A key as the browser reports it, for the layouts and keypads the shortcut has to know. */
const KEYS = {
  /** US: = is its own key; Ctrl on Linux and Windows. */
  inUs: { key: "=", code: "Equal", ctrlKey: true },
  /** US: + is Shift and =; Command on macOS. */
  inUsShift: { key: "+", code: "Equal", shiftKey: true, metaKey: true },
  /** Spanish ISO: + is a key of its own (the key right of ñ's neighbour). */
  inSpanish: { key: "+", code: "BracketRight", metaKey: true },
  inSpanishCtrl: { key: "+", code: "BracketRight", ctrlKey: true },
  inKeypad: { key: "+", code: "NumpadAdd", ctrlKey: true },
  outUs: { key: "-", code: "Minus", ctrlKey: true },
  /** Spanish ISO: - is the key where the US layout has /. */
  outSpanish: { key: "-", code: "Slash", metaKey: true },
  outKeypad: { key: "-", code: "NumpadSubtract", metaKey: true },
  resetUs: { key: "0", code: "Digit0", ctrlKey: true },
  resetKeypad: { key: "0", code: "Numpad0", metaKey: true },
} as const satisfies Record<string, Key>;

/** Dispatches a keydown at the focused element, as the webview does; returns it to read `defaultPrevented`. */
function press(key: Key): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...key });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return event;
}

function pressMany(key: Key, times: number): void {
  for (let i = 0; i < times; i++) press(key);
}

// --- the settings file and the window ------------------------------------------------------------------------------

type SettingsFile = Record<string, unknown>;

async function readFile(): Promise<{ readonly text: string; readonly file: SettingsFile }> {
  const text = await invoke<string>("settings_read");
  return { text, file: JSON.parse(text) as SettingsFile };
}

const ZOOM_KEY = /^b\.[0-9a-f]{16}\.zoom$/;

/** The stored zoom entries of the file: this brain's, plus any other brain's. */
const zoomEntries = (file: SettingsFile) => Object.entries(file).filter(([key]) => ZOOM_KEY.test(key));

/** The zoom the window has now, as a fraction of the width it had at 100%. */
const windowZoom = (base: number) => base / window.innerWidth;

const indicatorText = () => document.querySelector("[data-zoom-indicator]")?.textContent ?? null;

interface Brain {
  /** The key this brain's zoom is stored under. */
  readonly key: string;
  /** `innerWidth` at 100%. */
  readonly base: number;
}

/** Waits for the stored zoom, the window's zoom and (when asked) the indicator to agree with `percent`. */
function settledAt(brain: Brain, percent: number, shown: boolean): Promise<string | null> {
  return until(async () => {
    const { file } = await readFile();
    const stored = file[brain.key];
    const expected = percent === 100 ? undefined : String(percent);
    if (stored !== expected) return `stored ${JSON.stringify(stored)}, expected ${JSON.stringify(expected)}`;
    const ratio = windowZoom(brain.base);
    if (Math.abs(ratio - percent / 100) > RATIO_TOLERANCE)
      return `the window is at ${Math.round(ratio * 100)}% (${window.innerWidth}px of ${brain.base}px), expected ${percent}%`;
    if (shown && indicatorText() !== `${percent}%`) return `the indicator shows ${JSON.stringify(indicatorText())}`;
    return null;
  });
}

// --- fixtures -----------------------------------------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const CHART_ROWS: ChartRow[] = MONTHS.map((month, i) => ({ month, amount: 120 + ((i * 37) % 90) }));
const CHART = {
  mark: "bar",
  encoding: {
    x: { field: "month", type: "nominal", sort: null },
    y: { field: "amount", type: "quantitative" },
  },
};

const COLUMNS = Array.from({ length: 12 }, (_, i) => `Column number ${i + 1}`);
const WIDE_TABLE = [
  `| ${COLUMNS.join(" | ")} |`,
  `|${COLUMNS.map(() => "---").join("|")}|`,
  `| ${COLUMNS.map((_, i) => `A cell in column ${i + 1}`).join(" | ")} |`,
].join("\n");
const SHORT_TABLE = ["| Name | Count |", "|---|---|", "| apples | 3 |", "| pears | 5 |"].join("\n");

interface Fixture {
  readonly stage: HTMLElement;
  readonly dispose: () => void;
}

/**
 * A page-like column that is as wide as the window and out of sight, so its boxes are laid out by the real
 * stylesheet. It is mounted once and stays while the zoom changes: what an owner sees when zooming a page that is open.
 */
function mount(node: ReactNode): Fixture {
  const host = document.createElement("div");
  host.setAttribute("data-zoom-fixture", "");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText =
    "position:fixed;top:0;left:0;right:0;padding:0 16px;visibility:hidden;pointer-events:none;z-index:-1;";
  const stage = document.createElement("div");
  stage.className = "flex flex-col gap-6";
  host.append(stage);
  document.body.append(host);
  const root = createRoot(stage);
  flushSync(() => root.render(<StrictMode>{node}</StrictMode>));
  return {
    stage,
    dispose: () => {
      flushSync(() => root.unmount());
      host.remove();
    },
  };
}

const all = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll<HTMLElement>(selector));
const widthOf = (el: Element) => el.getBoundingClientRect().width;
const px = (n: number) => `${Math.round(n)}px`;

/** The box that scrolls a table: the table's parent. */
const wrapperOf = (table: HTMLElement) => table.parentElement as HTMLElement;

function tableByHeader(root: ParentNode, header: string): HTMLElement | null {
  return all(root, "table").find((t) => t.querySelector("th")?.textContent === header) ?? null;
}

// --- the checks ---------------------------------------------------------------------------------------------------

const verdict = (problem: string | null, detail: string) => ({ ok: problem === null, detail: problem ?? detail });

/** What a chart in the fixture looks like at the zoom it is in: null when it is laid out well. */
function chartProblem(stage: HTMLElement): string | null {
  const chart = stage.querySelector<HTMLElement>("[data-chart]");
  const svg = chart?.querySelector("svg");
  if (chart === null || chart === undefined || svg === null || svg === undefined) return "no chart is drawn";
  const room = chart.clientWidth;
  const width = widthOf(svg);
  if (width > room + EPSILON) return `the chart is ${px(width)} wide in a box of ${px(room)}`;
  if (width < room - 4)
    return `the chart is ${px(width)} wide and leaves ${px(room - width)} of its ${px(room)} box empty`;
  const bars = Array.from(svg.querySelectorAll(".mark-rect path"))
    .map((bar) => bar.getBoundingClientRect())
    .filter((box) => box.width > 0)
    .sort((a, b) => a.left - b.left);
  if (bars.length !== MONTHS.length) return `${bars.length} bars are drawn, expected ${MONTHS.length}`;
  const frame = svg.getBoundingClientRect();
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const next = bars[i + 1];
    if (bar === undefined) continue;
    if (bar.left < frame.left - EPSILON || bar.right > frame.right + EPSILON)
      return `bar ${i + 1} is outside the chart`;
    if (next !== undefined && bar.right > next.left + 0.5)
      return `bar ${i + 1} (${px(bar.width)} wide) overlaps bar ${i + 2} at ${px(room)} wide`;
  }
  return null;
}

/** The tables of the fixture: inside their column, and scrolling in their own box only when they are wider. */
function tableProblem(stage: HTMLElement): string | null {
  const column = widthOf(stage);
  const wide = tableByHeader(stage, "Column number 1");
  const short = tableByHeader(stage, "Name");
  if (wide === null || short === null) return "a table is missing";
  for (const [name, table] of [
    ["the wide table", wide],
    ["the short table", short],
  ] as const) {
    const wrapper = wrapperOf(table);
    if (widthOf(wrapper) > column + EPSILON)
      return `${name}'s box is ${px(widthOf(wrapper))} in a column of ${px(column)}`;
    if (wrapper.scrollWidth > wrapper.clientWidth + EPSILON && getComputedStyle(wrapper).overflowX !== "auto")
      return `${name} overflows its box (${px(wrapper.scrollWidth)} in ${px(wrapper.clientWidth)}) and does not scroll`;
  }
  if (stage.scrollWidth > stage.clientWidth + EPSILON)
    return `the column is widened by its content (${px(stage.scrollWidth)} in ${px(stage.clientWidth)})`;
  return null;
}

/** The first menu of Settings, opened the way the self-test opens Radix menus (the keyboard). */
async function menuProblem(): Promise<string | null> {
  const trigger = document.querySelector<HTMLElement>('main button[aria-label^="More for"]');
  if (trigger === null) return "no menu button on the Settings page";
  const menuNow = () => document.querySelector<HTMLElement>('[role="menu"]');
  trigger.scrollIntoView({ block: "center" });
  trigger.focus();
  trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  const missing = await until(() => (menuNow() === null ? "the menu didn't open" : null));
  const menu = menuNow();
  if (missing !== null || menu === null) return missing ?? "the menu didn't open";
  await sleep(150);
  const box = menu.getBoundingClientRect();
  const outside =
    box.left < -EPSILON ||
    box.top < -EPSILON ||
    box.right > window.innerWidth + EPSILON ||
    box.bottom > window.innerHeight + EPSILON;
  const problem =
    box.width <= 0 || box.height <= 0
      ? "the menu has no size"
      : outside
        ? `the menu is at ${px(box.left)},${px(box.top)} to ${px(box.right)},${px(box.bottom)} in a window of ${window.innerWidth}x${window.innerHeight}`
        : null;
  document.activeElement?.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
  await until(() => (menuNow() === null ? null : "the menu stayed open"), 2000);
  return problem;
}

async function showSettings(): Promise<string | null> {
  if (window.location.hash !== "#/settings") window.location.hash = "#/settings";
  return until(() => (document.querySelector("[data-settings-status]") === null ? "Settings isn't shown" : null));
}

/**
 * Runs the checks. In the desktop app: the shortcuts, fast repeats, the Settings controls, persistence beside other
 * settings, a failed save, and charts, tables, the page and menus at 200% and 50% while open. In web mode: the keys
 * and Settings are left to the browser.
 */
export async function checkZoom(root: HTMLElement, Chart: ChartType): Promise<ZoomCheck[]> {
  const checks: ZoomCheck[] = [];
  const add = (name: string, problem: string | null, detail: string) =>
    checks.push({ name, ...verdict(problem, detail) });
  const returnTo = window.location.hash;

  if (!DESKTOP) {
    const event = press(KEYS.inUs);
    const reset = press(KEYS.resetUs);
    await sleep(150);
    const { file } = await readFile().catch(() => ({ file: {} as SettingsFile }));
    const settingsShown = await showSettings();
    add(
      "web mode leaves the zoom keys to the browser",
      event.defaultPrevented || reset.defaultPrevented
        ? "a zoom key was claimed by the page"
        : indicatorText() !== null
          ? "an indicator appeared"
          : zoomEntries(file).length > 0
            ? "a zoom was stored"
            : settingsShown !== null
              ? settingsShown
              : root.querySelector("[data-zoom-setting]") !== null
                ? "Settings has a zoom row"
                : null,
      "not claimed, nothing stored, no zoom row",
    );
    window.location.hash = returnTo;
    return checks;
  }

  const info = await invoke<{ brainScope: string | null }>("launch_info");
  if (info.brainScope === null) {
    add("the brain can be told apart, so its zoom can be saved", "launch_info has no brain scope", "");
    return checks;
  }
  const key = `b.${info.brainScope}.zoom`;
  const initial = await readFile();
  const restore = async () => {
    await invoke("settings_write", { settings: initial.text });
  };

  try {
    // The walkthrough starts the UI from the built-in defaults (main.tsx), so a zoom saved before this run, which
    // the app applies at start, would leave the window and the page disagreeing. It runs with a fresh HOME.
    const stored = initial.file[key];
    if (stored !== undefined) {
      add(
        "the run starts without a saved zoom for this brain (use a fresh HOME)",
        `${JSON.stringify(stored)} is saved`,
        "",
      );
      return checks;
    }
    // The window at 100% is the baseline for every measurement below.
    const brain: Brain = { key, base: window.innerWidth };
    press(KEYS.resetUs);
    const start = await settledAt(brain, 100, false);
    add("zoom starts at 100%: no entry for this brain, the window unscaled", start, `window ${brain.base}px wide`);
    if (start !== null) return checks;

    // --- the keyboard ---------------------------------------------------------------------------------------------
    {
      const steps: [string, Key, number][] = [
        ["Ctrl and =", KEYS.inUs, 110],
        ["Command and + (Shift and = on a US layout)", KEYS.inUsShift, 120],
        ["Command and + on a Spanish layout", KEYS.inSpanish, 130],
        ["Ctrl and + on a Spanish layout", KEYS.inSpanishCtrl, 140],
        ["Ctrl and keypad +", KEYS.inKeypad, 150],
        ["Command and - on a Spanish layout", KEYS.outSpanish, 140],
        ["Command and keypad -", KEYS.outKeypad, 130],
        ["Ctrl and -", KEYS.outUs, 120],
      ];
      let problem: string | null = null;
      for (const [name, pressed, percent] of steps) {
        const event = press(pressed);
        if (!event.defaultPrevented) problem = `${name}: the page did not claim the key`;
        problem ??= await settledAt(brain, percent, true).then((p) => (p === null ? null : `${name}: ${p}`));
        if (problem !== null) break;
      }
      add(
        "the shortcuts step the zoom by 10, on US and Spanish layouts and the keypad, and show the percentage",
        problem,
        "110 to 150 and back to 120, each saved, applied and shown",
      );
    }

    // --- reset ----------------------------------------------------------------------------------------------------
    {
      press(KEYS.resetKeypad);
      const problem = await settledAt(brain, 100, true);
      add("Command and keypad 0 resets to 100%: the entry is forgotten, not stored as 100", problem, "reset");
    }

    // --- fast repeated keys ---------------------------------------------------------------------------------------
    {
      pressMany(KEYS.inUs, 5);
      pressMany(KEYS.outUs, 2);
      const first = await settledAt(brain, 130, true);
      pressMany(KEYS.inSpanish, 30);
      const high = await settledAt(brain, 200, true);
      press(KEYS.inUs);
      await sleep(100);
      const capped = indicatorText();
      pressMany(KEYS.outSpanish, 40);
      const low = await settledAt(brain, 50, true);
      const { file } = await readFile();
      add(
        "fast repeated keys end at the zoom they add up to, stop at 200% and 50%, and leave one entry",
        first !== null
          ? `5 in and 2 out: ${first}`
          : high !== null
            ? `30 in: ${high}`
            : capped !== "200%"
              ? `one more at the top shows ${JSON.stringify(capped)}`
              : low !== null
                ? `40 out: ${low}`
                : zoomEntries(file).length !== 1
                  ? `${zoomEntries(file).length} zoom entries`
                  : null,
        "130, 200, 200 again, 50; one entry",
      );
    }

    // --- keys that are not zoom -----------------------------------------------------------------------------------
    {
      press(KEYS.resetUs);
      await settledAt(brain, 100, false);
      const strangers: [string, Key][] = [
        ["a bare + key", { key: "+", code: "Equal" }],
        ["a bare keypad -", { key: "-", code: "NumpadSubtract" }],
        ["Ctrl, Alt and + (AltGr)", { key: "+", code: "BracketRight", ctrlKey: true, altKey: true }],
        ["Command and Ctrl and =", { key: "=", code: "Equal", ctrlKey: true, metaKey: true }],
        ["Ctrl and Insert on the keypad (Num Lock off)", { key: "Insert", code: "Numpad0", ctrlKey: true }],
        ["Ctrl and 9", { key: "9", code: "Digit9", ctrlKey: true }],
      ];
      const claimed = strangers.filter(([, pressed]) => press(pressed).defaultPrevented).map(([name]) => name);
      await sleep(150);
      add(
        "keys without Command or Ctrl, with Alt, or other keys are not taken for zoom",
        claimed.length > 0 ? `claimed: ${claimed.join(", ")}` : await settledAt(brain, 100, false),
        "none claimed, zoom unchanged",
      );
    }

    // --- Settings, Appearance -------------------------------------------------------------------------------------
    {
      const shown = await showSettings();
      const row = () => document.querySelector<HTMLElement>("[data-zoom-setting]");
      const value = () => row()?.querySelector("[data-zoom-value]")?.textContent ?? null;
      const click = (action: string) =>
        row()?.querySelector<HTMLButtonElement>(`[data-zoom-action="${action}"]`)?.click();
      const inside = row()?.closest("section")?.querySelector("h2")?.textContent ?? null;
      const labels = ["in", "out", "reset"].map((a) =>
        row()?.querySelector<HTMLButtonElement>(`[data-zoom-action="${a}"]`),
      );
      let problem: string | null = shown;
      if (problem === null && row() === null) problem = "Settings has no zoom row";
      if (problem === null && inside !== "Appearance") problem = `the zoom row is under ${JSON.stringify(inside)}`;
      if (problem === null && labels.some((b) => b === null || b === undefined)) problem = "a zoom button is missing";
      if (problem === null && value() !== "100%") problem = `the row starts at ${JSON.stringify(value())}`;
      if (problem === null && !labels[2]?.disabled) problem = "reset is enabled at 100%";
      if (problem === null) {
        click("in");
        click("in");
        problem = await until(() =>
          value() === "120%" ? null : `the row shows ${JSON.stringify(value())} after two steps in`,
        );
        problem ??= await settledAt(brain, 120, true);
      }
      if (problem === null) {
        press(KEYS.inUs);
        problem = await until(() =>
          value() === "130%" ? null : `the row shows ${JSON.stringify(value())} after a key`,
        );
        problem ??= await settledAt(brain, 130, true);
      }
      if (problem === null) {
        click("out");
        problem = await settledAt(brain, 120, true);
        click("reset");
        problem ??= await settledAt(brain, 100, true);
        problem ??= await until(() =>
          value() === "100%" && row()?.querySelector<HTMLButtonElement>('[data-zoom-action="reset"]')?.disabled === true
            ? null
            : "the row did not go back to 100%",
        );
      }
      add(
        "Settings, Appearance, has Zoom: buttons and keys agree, and Reset goes to 100%",
        problem,
        "in, in, key, out, reset",
      );
    }

    // --- persisted beside other settings, per brain ---------------------------------------------------------------
    {
      await showSettings();
      press(KEYS.inUs);
      press(KEYS.inUs);
      press(KEYS.inUs);
      let problem = await settledAt(brain, 130, true);
      // Other edits made with the zoom on: a sidebar page, a preference, then the sidebar's defaults restored.
      const page = document.querySelector<HTMLInputElement>('[data-sidebar-page="agenda"]');
      const density = [
        ...document.querySelectorAll<HTMLButtonElement>('[data-preference="density"] button[aria-pressed]'),
      ].find((b) => b.textContent === "Compact");
      if (problem === null && (page === null || density === undefined))
        problem = "the sidebar or density controls are missing";
      if (problem === null) {
        page?.click();
        density?.click();
        problem = await until(async () => {
          const { file } = await readFile();
          const hide = Object.keys(file).find((k) => /^b\.[0-9a-f]{16}\.hide$/.test(k));
          return hide === undefined || file["density"] !== "compact"
            ? "the other edits were not saved"
            : file[key] === "130"
              ? null
              : `the zoom became ${JSON.stringify(file[key])}`;
        });
      }
      problem ??= await settledAt(brain, 130, false);
      if (problem === null) {
        [...document.querySelectorAll<HTMLButtonElement>("button")]
          .find((b) => b.textContent?.includes("Restore defaults"))
          ?.click();
        [...document.querySelectorAll<HTMLButtonElement>('[data-preference="density"] button[aria-pressed]')]
          .find((b) => b.textContent === "Comfortable")
          ?.click();
        problem = await until(async () => {
          const { file } = await readFile();
          const left = Object.keys(file).filter((k) => /^b\.[0-9a-f]{16}\.(hide|start)$/.test(k));
          return left.length > 0
            ? "the sidebar defaults were not restored"
            : file[key] === "130"
              ? null
              : `Restore defaults changed the zoom to ${JSON.stringify(file[key])}`;
        });
      }
      problem ??= await settledAt(brain, 130, false);
      // Another brain's zoom in the same file: kept, and never applied to this window.
      if (problem === null) {
        const { file } = await readFile();
        await invoke("settings_write", { settings: JSON.stringify({ ...file, "b.ffffffffffffffff.zoom": "60" }) });
        await sleep(150);
        problem = await settledAt(brain, 130, false);
        press(KEYS.inUs);
        problem ??= await settledAt(brain, 140, true);
        const after = (await readFile()).file;
        if (problem === null && after["b.ffffffffffffffff.zoom"] !== "60")
          problem = "another brain's zoom was not kept";
        if (problem === null && zoomEntries(after).length !== 2)
          problem = `${zoomEntries(after).length} zoom entries, expected 2`;
        await invoke("settings_write", {
          settings: JSON.stringify(
            Object.fromEntries(Object.entries(after).filter(([k]) => k !== "b.ffffffffffffffff.zoom")),
          ),
        });
      }
      add(
        "the zoom is saved under this brain's opaque key beside other settings, survives other edits and Restore defaults, and is not another brain's",
        problem,
        "130 then 140; hide, density and another brain's 60 kept",
      );
    }

    // --- a save that fails ----------------------------------------------------------------------------------------
    {
      press(KEYS.resetUs);
      await settledAt(brain, 100, false);
      // 31 other brains' entries and the sidebar state: the file is full, so the zoom is the 33rd entry and cannot be saved.
      const full = Object.fromEntries([
        ...Array.from({ length: 31 }, (_, i) => [`b.${(i + 1).toString(16).padStart(16, "0")}.start`, "daily"]),
        ["sidebar", "expanded"],
      ]);
      const fullText = JSON.stringify(full);
      await invoke("settings_write", { settings: fullText });
      press(KEYS.inUs);
      press(KEYS.inUs);
      const toast = await until(() => {
        const found = [...document.querySelectorAll("[data-toast]")].find((t) =>
          t.textContent?.includes("Couldn't change the zoom"),
        );
        return found === undefined ? "no toast says the zoom couldn't change" : null;
      });
      await sleep(200);
      const after = await invoke<string>("settings_read");
      const ratio = windowZoom(brain.base);
      add(
        "a zoom that can't be saved leaves the window at its zoom, puts the percentage back and tells the owner",
        toast !== null
          ? toast
          : after !== fullText
            ? "the file changed although the save failed"
            : Math.abs(ratio - 1) > RATIO_TOLERANCE
              ? `the window is at ${Math.round(ratio * 100)}%`
              : indicatorText() !== "100%"
                ? `the indicator shows ${JSON.stringify(indicatorText())}`
                : null,
        "toast shown, file unchanged, window at 100%, indicator back to 100%",
      );
      await restore();
      press(KEYS.inUs);
      add("after a failed save the next zoom works", await settledAt(brain, 110, true), "110% saved");
      press(KEYS.resetUs);
      await settledAt(brain, 100, false);
    }

    // --- responsiveness: a chart and tables on screen while the zoom changes --------------------------------------
    {
      await showSettings();
      const fixture = mount(
        <>
          <Chart chart={CHART} rows={CHART_ROWS} />
          <Markdown text={WIDE_TABLE} />
          <Markdown text={SHORT_TABLE} />
        </>,
      );
      try {
        await document.fonts?.ready;
        const drawn = await until(() =>
          fixture.stage.querySelector("[data-chart] svg") === null ? "the chart is not drawn" : null,
        );
        add(
          "a chart and tables are laid out at 100% before the zoom changes",
          drawn ?? (await until(() => chartProblem(fixture.stage))) ?? tableProblem(fixture.stage),
          "ok",
        );
        for (const percent of [200, 50, 100] as const) {
          // Past the ends of the range on purpose: the key stops there.
          press(KEYS.resetUs);
          if (percent === 200) pressMany(KEYS.inUs, 12);
          if (percent === 50) pressMany(KEYS.outUs, 7);
          const zoomed = await settledAt(brain, percent, false);
          // The chart redraws when the window resizes, so give it the time a person would.
          const chart = await until(() => chartProblem(fixture.stage), 4000);
          const tables = tableProblem(fixture.stage);
          const wide = tableByHeader(fixture.stage, "Column number 1");
          const scrolls = wide === null ? false : wrapperOf(wide).scrollWidth > wrapperOf(wide).clientWidth + EPSILON;
          add(
            `at ${percent}% a chart that was already on screen fits its box, with no bars on top of each other`,
            zoomed ?? chart,
            `${window.innerWidth}px window`,
          );
          add(
            `at ${percent}% tables stay in the column, and the wide one ${percent === 200 ? "scrolls in its own box" : "fits or scrolls in its own box"}`,
            zoomed ?? tables ?? (percent === 200 && !scrolls ? "the wide table doesn't scroll at 200%" : null),
            scrolls ? "scrolls inside its box" : "fits",
          );
          const page = document.documentElement;
          add(
            `at ${percent}% the page itself never scrolls sideways`,
            zoomed ??
              (page.scrollWidth > page.clientWidth + EPSILON
                ? `the page is ${page.scrollWidth}px in ${page.clientWidth}px`
                : null),
            `${page.scrollWidth}px in ${page.clientWidth}px`,
          );
          if (percent !== 100)
            add(`at ${percent}% a menu opens inside the window`, zoomed ?? (await menuProblem()), "inside");
        }
      } finally {
        fixture.dispose();
      }
    }
  } finally {
    // Leave the file, and the window, as they were found.
    press(KEYS.resetUs);
    await sleep(100);
    await restore().catch(() => undefined);
    window.location.hash = returnTo;
  }
  return checks;
}
