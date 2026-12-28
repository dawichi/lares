/**
 * Draws a chart through the dashboard's own pipeline (src/chart-pipeline.ts: the theme, the compile, the page's check
 * of the compiled result, the rows with local dates, Vega with the expression interpreter) without a window, and
 * reads what Vega would paint from its scene graph. Shared by test/chart-render.test.ts (this process's time zone)
 * and test/chart-render-probe.ts (one process per time zone). Fictional rows only.
 */
import type { ChartRow } from "@lares/core";
import { compile } from "vega-lite";
import { chartSpec, chartView } from "../src/chart-pipeline.ts";
import type { ChartTokens } from "../src/lib/chart-theme.ts";

export const TOKENS: ChartTokens = {
  foreground: "#29251f",
  muted: "#6e675e",
  faint: "#eae5dd",
  primary: "#3f6c9e",
  categorical: ["#c1", "#c2", "#c3", "#c4", "#c5", "#c6"],
  sequential: ["#a", "#b", "#c", "#d", "#e"],
  font: "IBM Plex Sans",
};

export interface RenderInput {
  readonly chart: Readonly<Record<string, unknown>>;
  readonly rows: readonly ChartRow[];
  readonly width?: number;
  readonly thumbnail?: boolean;
  readonly tokens?: ChartTokens;
}

export interface Bar {
  /** The painted rectangle, in the chart's own pixels. */
  readonly y: number;
  readonly height: number;
  readonly fill: string | null;
  /** The aggregated tuple the bar draws, dates as local `YYYY-MM-DDTHH:mm`. */
  readonly datum: Record<string, unknown>;
}

export interface Rendered {
  readonly bars: readonly Bar[];
  /** The domain of each scale, dates as local `YYYY-MM-DD`. */
  readonly domains: Record<string, readonly unknown[]>;
  /** How many axis, gridline or legend marks were painted (a thumbnail paints none). */
  readonly furniture: number;
  /** The text of the axis labels. */
  readonly labels: readonly string[];
}

interface Node {
  readonly marktype?: string;
  readonly role?: string;
  readonly items?: Node[];
  readonly datum?: Record<string, unknown>;
  readonly y?: number;
  readonly height?: number;
  readonly fill?: string;
  readonly text?: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** A date as the local calendar day it falls on; anything else unchanged. */
export function localDay(value: unknown): unknown {
  if (!(value instanceof Date)) return value;
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

/** A date as the local day and time it falls on; anything else unchanged. */
export function localStamp(value: unknown): unknown {
  if (!(value instanceof Date)) return value;
  return `${localDay(value)}T${pad(value.getHours())}:${pad(value.getMinutes())}`;
}

function marksOf(node: Node, out: Node[] = []): Node[] {
  if (node.marktype !== undefined) out.push(node);
  for (const child of node.items ?? []) marksOf(child, out);
  return out;
}

function compileChart(input: RenderInput): unknown {
  const spec = chartSpec({
    chart: input.chart,
    rows: input.rows,
    tokens: input.tokens ?? TOKENS,
    width: input.width ?? 600,
    ...(input.thumbnail === true ? { thumbnail: true } : {}),
  });
  return JSON.parse(JSON.stringify(compile(spec as Parameters<typeof compile>[0]).spec));
}

async function runChart(input: RenderInput, compiled: unknown): Promise<Rendered> {
  const view = chartView(compiled, input, { renderer: "none" });
  try {
    await view.runAsync();
    const marks = marksOf(view.scenegraph().root as unknown as Node);
    const bars = marks
      .filter((m) => m.marktype === "rect" && m.role === "mark")
      .flatMap((m) => m.items ?? [])
      .map((item) => ({
        y: item.y ?? Number.NaN,
        height: item.height ?? Number.NaN,
        fill: item.fill ?? null,
        datum: Object.fromEntries(Object.entries(item.datum ?? {}).map(([k, v]) => [k, localStamp(v)])),
      }));
    const domains: Record<string, readonly unknown[]> = {};
    for (const name of ["x", "y", "color"]) {
      try {
        domains[name] = (view.scale(name).domain() as unknown[]).map(localDay);
      } catch {
        // No such scale in this chart.
      }
    }
    const furniture = marks.filter((m) => /^(axis|legend)/.test(m.role ?? "")).length;
    const labels = marks
      .filter((m) => m.role === "axis-label")
      .flatMap((m) => m.items ?? [])
      .map((item) => String(item.text ?? ""));
    return { bars, domains, furniture, labels };
  } finally {
    view.finalize();
  }
}

/**
 * Compiles and runs charts without a window and reports the bars and scales Vega produced. `afterCompile` runs
 * between the two steps (the probe freezes the intrinsics there, as the page does, after the worker's compile).
 */
export async function renderCharts(
  inputs: readonly RenderInput[],
  afterCompile?: () => Promise<unknown>,
): Promise<Rendered[]> {
  const compiled = inputs.map(compileChart);
  await afterCompile?.();
  const out: Rendered[] = [];
  for (const [i, input] of inputs.entries()) out.push(await runChart(input, compiled[i]));
  return out;
}

export async function renderChart(input: RenderInput): Promise<Rendered> {
  return (await renderCharts([input]))[0] as Rendered;
}
