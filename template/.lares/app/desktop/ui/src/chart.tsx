/**
 * A Vega-Lite chart under the strict CSP and frozen intrinsics (LARES-042). This module, Vega and the compile
 * worker load only when a view with a chart opens (separate chunks).
 * - Vega-Lite compiles in a worker (vl-worker.ts): a separate realm that receives only the chart spec, never
 *   rows, the token or the read API, and can't make requests (worker-lockdown.ts).
 * - The page validates the result as plain JSON shaped like a Vega spec (vega-spec.ts), then attaches rows.
 * - Vega runs in the page with its expression interpreter (`ast: true`): no eval, no 'unsafe-eval'. Its loader
 *   refuses every request; the renderer is SVG.
 * - The theme makes choices from the container's width when the chart is drawn (the cap on a bar, whether labels lie
 *   flat, how many ticks), and Vega only stretches the finished chart on a resize. So the chart is drawn again when
 *   its container ends up `REDRAW_PX` wider or narrower than it was drawn for: a zoom, a window resize or the sidebar.
 * - The chart is drawn again when its colours change: a change of theme in Settings, or with the System theme the
 *   operating system's own switch (lib/chart-appearance.ts). Its rows' dates are read as local dates
 *   (lib/chart-rows.ts), and an error from one drawing never outlives it: the next drawing starts clean.
 * - Tooltips use a custom handler (lib/chart-tooltip.ts): text nodes only, no native `title`, none on thumbnails.
 *   A label that is a value of the chart's own colour scale gets a swatch in that scale's live colour
 *   (lib/chart-swatch.ts).
 */
import type { ChartRow } from "@lares/core";
import { useEffect, useRef, useState } from "react";
import type { View } from "vega";
import { chartSpec, chartView } from "./chart-pipeline.ts";
import { watchAppearance } from "./lib/chart-appearance.ts";
import { colorEntries, colorScaleNames, swatchColors } from "./lib/chart-swatch.ts";
import type { ChartTokens } from "./lib/chart-theme.ts";
import { createChartTooltip, noTooltip, type SwatchSource } from "./lib/chart-tooltip.ts";
import { DATA_NAME } from "./vega-spec.ts";

// Lets the self-test prove this chunk loads only when a chart opens (LARES-042).
document.dispatchEvent(new Event("lares:chart-module-loaded"));

/** How much the container's width may change, in CSS pixels, before the chart is drawn again for the new width. */
export const REDRAW_PX = 8;
/** A resize is acted on once it has been still for this long, so a drag redraws once, not on every frame. */
const REDRAW_AFTER_MS = 150;

let worker: Worker | null = null;
let nextId = 0;
const pending = new Map<number, (message: Record<string, unknown>) => void>();

function compiler(): Worker {
  if (worker === null) {
    worker = new Worker(new URL("./vl-worker.ts", import.meta.url), { type: "module", name: "vega-lite-compiler" });
    worker.onmessage = (event: MessageEvent<Record<string, unknown>>) => {
      const id = event.data["id"];
      if (typeof id === "number") {
        pending.get(id)?.(event.data);
        pending.delete(id);
      }
    };
  }
  return worker;
}

function ask(message: Record<string, unknown>): Promise<Record<string, unknown>> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("The chart compiler did not answer"));
    }, 15_000);
    pending.set(id, (answer) => {
      clearTimeout(timer);
      resolve(answer);
    });
    compiler().postMessage({ id, ...message });
  });
}

/** Self-test: what the compile worker can reach (every request must be refused). */
export async function probeCompiler(): Promise<Record<string, string>> {
  const answer = await ask({ probe: true });
  return answer["probe"] as Record<string, string>;
}

/** Compiles a Vega-Lite spec (no data) in the worker. */
export async function compileInWorker(spec: Record<string, unknown>): Promise<unknown> {
  const answer = await ask({ spec });
  if (typeof answer["error"] === "string") throw new Error(answer["error"]);
  return answer["vega"];
}

/** Exercise both the worker and the page-realm Facet operator under the dashboard CSP. */
export async function probeSeries(): Promise<number> {
  const compiled = await compileInWorker({
    data: { name: DATA_NAME },
    mark: "line",
    encoding: {
      x: { field: "x", type: "quantitative" },
      y: { field: "y", type: "quantitative" },
      color: { field: "team", type: "nominal" },
    },
  });
  const rows = ["a", "b"].flatMap((team, i) => [1, 2].map((x) => ({ team, x, y: x + i })));
  const container = document.createElement("div");
  const view = chartView(compiled, { chart: {}, rows }, { container });
  try {
    await view.runAsync();
    return container.querySelectorAll(".mark-line.role-mark path[d]").length;
  } finally {
    view.finalize();
  }
}

/** The design tokens the chart theme needs (spec/ui.md), read from the page, so charts follow the theme. */
function tokens(): ChartTokens {
  const css = getComputedStyle(document.documentElement);
  const token = (name: string) => css.getPropertyValue(`--${name}`).trim();
  return {
    foreground: token("foreground"),
    muted: token("muted-foreground"),
    faint: token("border-faint"),
    primary: token("primary"),
    categorical: [1, 2, 3, 4, 5, 6].map((i) => token(`chart-${i}`)),
    sequential: [1, 2, 3, 4, 5].map((i) => token(`seq-${i}`)),
    font: '"IBM Plex Sans", ui-sans-serif, system-ui, sans-serif',
  };
}

export default function Chart(props: {
  readonly chart: Readonly<Record<string, unknown>>;
  readonly rows: readonly ChartRow[];
  readonly thumbnail?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  // The width the chart was drawn for, and a counter that asks for another drawing when the container's width moved on
  // or the page's colours did.
  const drawnFor = useRef(0);
  const [redraw, setRedraw] = useState(0);
  useEffect(() => {
    const element = container.current;
    if (element === null || typeof ResizeObserver === "undefined") return;
    let timer: number | undefined;
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (Math.abs(element.clientWidth - drawnFor.current) >= REDRAW_PX) setRedraw((n) => n + 1);
      }, REDRAW_AFTER_MS);
    });
    observer.observe(element);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, []);
  // The tokens are read when the chart is drawn, so a new theme (Settings, or the OS under the System theme) needs a
  // new drawing.
  useEffect(
    () =>
      watchAppearance(
        {
          root: document.documentElement,
          matchMedia: (query) => window.matchMedia(query),
          MutationObserver,
        },
        () => setRedraw((n) => n + 1),
      ),
    [],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: `redraw` only asks for another drawing, at the container's width now.
  useEffect(() => {
    const element = container.current;
    if (element === null) return;
    drawnFor.current = element.clientWidth || 600;
    // Each drawing starts clean: an error belongs to the chart and rows that caused it, not to the next ones.
    setError(null);
    let view: View | null = null;
    let cancelled = false;
    const thumbnail = props.thumbnail === true;
    // The colour scales the finished chart paints marks with; read from the live view at each tooltip, so the swatch
    // is the colour the chart has now.
    let colorScales: string[] = [];
    const swatches: SwatchSource = (labels, item) => {
      const live = view;
      if (live === null || colorScales.length === 0) return [];
      return swatchColors(
        labels,
        colorEntries(colorScales, (name) => live.scale(name)),
        item,
      );
    };
    // Thumbnails show no tooltip, not even Vega's native `title`; a view's chart shows one themed element.
    const tooltip = thumbnail ? null : createChartTooltip(undefined, swatches);
    const input = { chart: props.chart, rows: props.rows };
    compileInWorker(chartSpec({ ...input, tokens: tokens(), width: drawnFor.current, thumbnail }))
      .then((compiled) => {
        if (cancelled) return;
        colorScales = colorScaleNames(compiled);
        view = chartView(compiled, input, {
          container: element,
          hover: !thumbnail,
          tooltip: tooltip?.handler ?? noTooltip,
        });
        return view.runAsync();
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        // Nothing of an earlier drawing stays beside the message.
        view?.finalize();
        view = null;
        element.replaceChildren();
        setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
      view?.finalize();
      tooltip?.destroy();
    };
  }, [props.chart, props.rows, props.thumbnail, redraw]);
  // The container stays mounted while there is an error, so the next drawing has an element to draw in.
  return (
    <>
      {error !== null && (
        <p role="alert" className="font-mono text-xs text-destructive">
          The chart couldn't be drawn: {error}
        </p>
      )}
      <div ref={container} data-chart="" className="w-full" aria-hidden={props.thumbnail === true ? true : undefined} />
    </>
  );
}
