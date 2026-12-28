/**
 * What turns a view's chart and rows into a Vega view (LARES-042), apart from the compile worker and the page:
 * the themed spec, the rows with their dates read as local dates, and the view that runs under the strict CSP
 * (the expression interpreter, no loading, SVG). `chart.tsx` draws with these in the page. The tests run the same
 * functions with the renderer set to `none`, so they cover the pipeline that draws a chart and not a copy of it
 * (test/chart-render.test.ts). No DOM is needed to import this module.
 */
import type { ChartRow } from "@lares/core";
import { parse, View } from "vega";
import { expressionInterpreter } from "vega-interpreter";
import { localDateRows } from "./lib/chart-rows.ts";
import { type ChartTokens, themedSpec } from "./lib/chart-theme.ts";
import type { VegaTooltipHandler } from "./lib/chart-tooltip.ts";
import { DATA_NAME, vegaWithRows } from "./vega-spec.ts";

const refused = () => Promise.reject(new Error("Lares views can't load data: the rows come from your brain."));
/** A Vega loader that refuses every request: the rows come from the page, never from the chart. */
export const noLoading = { load: refused, sanitize: refused, http: refused, file: refused };

export interface ChartInput {
  readonly chart: Readonly<Record<string, unknown>>;
  readonly rows: readonly ChartRow[];
  readonly tokens: ChartTokens;
  /** The container's width in px. */
  readonly width: number;
  readonly thumbnail?: boolean;
}

/** The Vega-Lite spec the compile worker receives: the themed chart, with the named data source and no rows. */
export function chartSpec(input: ChartInput): Record<string, unknown> {
  return {
    ...themedSpec(input.chart, input.rows, {
      tokens: input.tokens,
      width: input.width,
      ...(input.thumbnail === true ? { thumbnail: true } : {}),
    }),
    data: { name: DATA_NAME },
  };
}

export interface ChartViewOptions {
  readonly renderer?: "svg" | "none";
  readonly container?: HTMLElement;
  readonly hover?: boolean;
  readonly tooltip?: VegaTooltipHandler;
}

/** The Vega view of a compiled chart, with the chart's rows attached (dates as local dates). */
export function chartView(
  compiled: unknown,
  input: Pick<ChartInput, "chart" | "rows">,
  options: ChartViewOptions = {},
): View {
  const runtime = parse(vegaWithRows(compiled, localDateRows(input.chart, input.rows)) as never, undefined, {
    ast: true,
  });
  return new View(runtime, {
    expr: expressionInterpreter,
    loader: noLoading as never,
    renderer: options.renderer ?? "svg",
    ...(options.container === undefined ? {} : { container: options.container }),
    ...(options.hover === undefined ? {} : { hover: options.hover }),
    ...(options.tooltip === undefined ? {} : { tooltip: options.tooltip }),
  });
}
