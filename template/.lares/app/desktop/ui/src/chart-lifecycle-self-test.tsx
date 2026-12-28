/**
 * Self-test for what happens to a chart over time (chart.tsx), in the real page under the real CSP: a chart that
 * could not be drawn and is fixed, a drawing that fails after a good one, and a change of theme. It mounts the
 * production `Chart` (the real theme, the real compile worker, the real stylesheet) with fictional rows into a
 * temporary fixture in the live document and removes it again. It reads nothing from the vault and writes nothing.
 * `checkChartLifecycle(Chart)` is called by the built web and desktop walkthrough (self-test.ts), after the series
 * tooltip checks.
 *
 * The fixture is a monthly bar chart that sets no colour of its own, over rows with two readings in March, so one
 * drawing also shows that a month is one bar and a mean is a mean (issue 16): Feb 50, Mar 70 (80 and 60), Apr 40.
 * What the operating system's own switch does under the System theme cannot be triggered from a page: its rules are
 * unit-tested (test/chart-appearance.test.ts), and the check here covers the part the page can drive, a change of
 * the `data-theme` attribute without remounting the chart.
 */
import type { ChartRow } from "@lares/core";
import { createRoot } from "react-dom/client";
import type ChartComponent from "./chart.tsx";

export interface ChartLifecycleCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

type ChartType = typeof ChartComponent;
type Item = { datum?: Record<string, unknown> };

const FIXTURE = "data-chart-lifecycle-fixture";
const BARS = ".mark-rect.role-mark path";
const THEMES = ["light", "dark"] as const;

/** Two readings in March (80 and 60), none on the same day, the first and the last day of a month among them. */
const ROWS: readonly ChartRow[] = [
  { date: "2026-02-28", amount_eur: 50 },
  { date: "2026-03-01", amount_eur: 80 },
  { date: "2026-03-31", amount_eur: 60 },
  { date: "2026-04-01", amount_eur: 40 },
];
const GOOD: Record<string, unknown> = {
  mark: "bar",
  encoding: {
    x: { field: "date", timeUnit: "yearmonth", type: "ordinal", title: null },
    y: { aggregate: "mean", field: "amount_eur", type: "quantitative" },
  },
};
/** The compiler refuses an expression it can't parse, so this chart can't be drawn. */
const BROKEN: Record<string, unknown> = { ...GOOD, transform: [{ calculate: "datum.amount_eur +* 2", as: "broken" }] };

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor<T>(found: () => T | null | undefined | false, tries = 100): Promise<T | null> {
  for (let i = 0; i < tries; i++) {
    const value = found();
    if (value !== null && value !== undefined && value !== false) return value;
    await pause(50);
  }
  return null;
}

const itemOf = (el: Element) => (el as unknown as { __data__?: Item }).__data__;
/** The month (0 is January) a bar stands for: Vega keeps the start of the month as a date in the viewer's time zone. */
const monthOf = (el: Element) => {
  const start = itemOf(el)?.datum?.["yearmonth_date"];
  return (start instanceof Date ? start : new Date(start as number | string)).getMonth();
};

/** A colour as the browser computes it, so "#7aa6d6" and "rgb(122, 166, 214)" compare equal. */
function normalize(colour: string): string {
  const probe = document.createElement("span");
  probe.style.color = colour;
  // An unparsable colour must not fall back to the inherited one and match by accident.
  if (probe.style.color === "") return `unparsable ${JSON.stringify(colour)}`;
  document.body.append(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  return computed;
}

/** Mounts the real production Chart in its own React root, and draws other charts into it with `show`. */
function mount(Chart: ChartType) {
  const host = document.createElement("div");
  host.setAttribute(FIXTURE, "");
  host.style.setProperty("position", "fixed");
  host.style.setProperty("left", "8px");
  host.style.setProperty("top", "8px");
  host.style.setProperty("width", "min(640px, calc(100vw - 16px))");
  document.body.append(host);
  const reactRoot = createRoot(host);
  return {
    host,
    show: (chart: Record<string, unknown>) => reactRoot.render(<Chart chart={chart} rows={ROWS} />),
    unmount: () => {
      reactRoot.unmount();
      host.remove();
    },
  };
}

/** The drawn bars: each month's mean, in order, and the month (0 to 11) it stands for. */
function barsOf(host: HTMLElement): { mean: number; month: number }[] {
  return [...host.querySelectorAll(BARS)]
    .map((bar) => ({ mean: Number(itemOf(bar)?.datum?.["mean_amount_eur"]), month: monthOf(bar) }))
    .sort((a, b) => a.month - b.month);
}

const alertOf = (host: HTMLElement) => host.querySelector<HTMLElement>('[role="alert"]');
const drawn = (host: HTMLElement) => (host.querySelectorAll(BARS).length > 0 ? host.querySelector("svg") : null);
const text = (v: unknown) => JSON.stringify(v);

export async function checkChartLifecycle(Chart: ChartType): Promise<ChartLifecycleCheck[]> {
  const checks: ChartLifecycleCheck[] = [];
  const add = (name: string, problem: string | null, detail: string) =>
    checks.push({ name, ok: problem === null, detail: problem ?? detail });
  const html = document.documentElement;
  const themeBefore = html.dataset["theme"];
  const view = mount(Chart);
  try {
    // A drawn chart: one bar per month, a mean as the mean, each reading counted in its own month.
    view.show(GOOD);
    const first = await waitFor(() => drawn(view.host));
    const bars = first === null ? [] : barsOf(view.host);
    const means = bars.map((b) => b.mean);
    const months = bars.map((b) => b.month);
    add(
      "a monthly bar chart draws one bar per month, as the mean of its readings",
      first === null
        ? "the chart was not drawn"
        : text(means) !== text([50, 70, 40])
          ? `bar values ${text(means)}, expected [50,70,40]`
          : null,
      "Feb 50, Mar 70, Apr 40",
    );
    add(
      "the readings of the 1st and the last day of a month are counted in their own month",
      first === null
        ? "the chart was not drawn"
        : text(months) !== text([1, 2, 3])
          ? `months ${text(months)} (0 is January), expected [1,2,3]`
          : null,
      "Feb, Mar, Apr",
    );
    const top = [...view.host.querySelectorAll(".role-axis-label text")].map((el) => el.textContent ?? "");
    add(
      "the value axis ends at the tallest bar, not at the sum of a month's readings",
      first === null
        ? "the chart was not drawn"
        : top.some((label) => /140/.test(label))
          ? `axis labels ${text(top)}`
          : null,
      "no 140 on the axis",
    );

    // A chart that can't be drawn shows its error, and the error goes when the view is fixed.
    view.show(BROKEN);
    const failed = await waitFor(() => alertOf(view.host));
    add(
      "a chart that can't be drawn shows why, and no chart is left beside the message",
      failed === null
        ? "no alert"
        : view.host.querySelector("svg") !== null
          ? "the earlier chart is still on screen"
          : null,
      failed?.textContent?.slice(0, 80) ?? "",
    );
    view.show(GOOD);
    const fixed = await waitFor(() => (alertOf(view.host) === null ? drawn(view.host) : null));
    add(
      "the error goes when the view is fixed, and the chart is drawn again",
      fixed === null ? "the error stayed, or the chart was not drawn" : null,
      "alert removed, bars drawn",
    );

    // A theme change redraws the same chart in the new colours, without mounting it again.
    const container = view.host.querySelector("[data-chart]");
    const seen = new Map<string, string>();
    for (const theme of THEMES) {
      html.dataset["theme"] = theme;
      const token = normalize(getComputedStyle(html).getPropertyValue("--chart-1").trim());
      // The first category is the first colour of the theme's palette.
      const paint = () => {
        const bar = [...view.host.querySelectorAll(BARS)].find((el) => monthOf(el) === 1);
        return bar === undefined ? null : normalize(getComputedStyle(bar).fill);
      };
      const arrived = await waitFor(() => paint() === token);
      seen.set(theme, token);
      add(
        `a change to the ${theme} theme redraws the chart in its colours`,
        arrived === null ? `the first bar is ${paint()}, expected ${token}` : null,
        token,
      );
    }
    add(
      "the themes differ, so the check above can tell a redraw from no redraw",
      seen.get("light") === seen.get("dark") ? "both themes give the same colour" : null,
      `${seen.get("light")} and ${seen.get("dark")}`,
    );
    add(
      "a theme change draws the chart again in place, without mounting it again",
      container !== null && view.host.querySelector("[data-chart]") === container
        ? null
        : "the chart was mounted again",
      "same container",
    );
  } finally {
    view.unmount();
    if (themeBefore === undefined) delete html.dataset["theme"];
    else html.dataset["theme"] = themeBefore;
  }
  return checks;
}
