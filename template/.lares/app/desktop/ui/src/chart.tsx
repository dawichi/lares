/**
 * A Vega-Lite chart under the strict CSP and frozen intrinsics (LARES-042). This module, Vega and the compile
 * worker load only when a view with a chart opens (separate chunks).
 * - Vega-Lite compiles in a worker (vl-worker.ts): a separate realm that receives only the chart spec, never
 *   rows, the token or the read API, and can't make requests (worker-lockdown.ts).
 * - The page validates the result as plain JSON shaped like a Vega spec (vega-spec.ts), then attaches rows.
 * - Vega runs in the page with its expression interpreter (`ast: true`): no eval, no 'unsafe-eval'. Its loader
 *   refuses every request; the renderer is SVG.
 */
import type { ChartRow } from "@lares/core";
import { useEffect, useRef, useState } from "react";
import { parse, View } from "vega";
import { expressionInterpreter } from "vega-interpreter";
import { DATA_NAME, vegaWithRows } from "./vega-spec.ts";

// Lets the self-test prove this chunk loads only when a chart opens (LARES-042).
document.dispatchEvent(new Event("lares:chart-module-loaded"));

const refused = () => Promise.reject(new Error("Lares views can't load data: the rows come from the vault."));
const noLoading = { load: refused, sanitize: refused, http: refused, file: refused };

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

/** Vega config from the design tokens (spec/ui.md), so charts follow light and dark mode. */
function themeConfig(): Record<string, unknown> {
  const css = getComputedStyle(document.documentElement);
  const token = (name: string) => css.getPropertyValue(`--${name}`).trim();
  const ink = token("foreground");
  const muted = token("muted-foreground");
  const line = token("border");
  return {
    background: null,
    font: "ui-sans-serif, system-ui, -apple-system, sans-serif",
    view: { stroke: null },
    axis: {
      labelColor: muted,
      titleColor: ink,
      domainColor: line,
      tickColor: line,
      gridColor: line,
      labelFontSize: 11,
      titleFontSize: 12,
    },
    legend: { labelColor: muted, titleColor: ink },
    title: { color: ink },
    mark: { color: token("primary") },
    range: { category: [token("primary"), token("success"), token("warning"), token("destructive"), muted] },
  };
}

/** A thumbnail (Views grid): the marks only, small, with no axes, legend, title or hover. */
function thumbnailConfig(config: Record<string, unknown>): Record<string, unknown> {
  return {
    ...config,
    axis: { ...(config["axis"] as Record<string, unknown>), disable: true },
    legend: { disable: true },
    padding: 2,
    mark: { ...(config["mark"] as Record<string, unknown>), opacity: 0.8 },
    bar: { cornerRadiusEnd: 3 },
    scale: { bandPaddingInner: 0.35 },
  };
}

export default function Chart(props: {
  readonly chart: Readonly<Record<string, unknown>>;
  readonly rows: readonly ChartRow[];
  readonly thumbnail?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const element = container.current;
    if (element === null) return;
    let view: View | null = null;
    let cancelled = false;
    const thumbnail = props.thumbnail === true;
    const { title: _title, ...chart } = props.chart;
    const spec = thumbnail
      ? {
          ...chart,
          data: { name: DATA_NAME },
          width: "container",
          height: 92,
          autosize: { type: "fit", contains: "padding" },
          config: thumbnailConfig(themeConfig()),
        }
      : {
          ...props.chart,
          data: { name: DATA_NAME },
          width: "container",
          autosize: { type: "fit-x", contains: "padding" },
          config: themeConfig(),
        };
    compileInWorker(spec)
      .then((compiled) => {
        if (cancelled) return;
        const runtime = parse(vegaWithRows(compiled, props.rows) as never, undefined, { ast: true });
        view = new View(runtime, {
          expr: expressionInterpreter,
          loader: noLoading as never,
          renderer: "svg",
          container: element,
          hover: !thumbnail,
        });
        return view.runAsync();
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
      view?.finalize();
    };
  }, [props.chart, props.rows, props.thumbnail]);
  if (error !== null) {
    return (
      <p role="alert" className="font-mono text-xs text-danger">
        The chart couldn't be drawn: {error}
      </p>
    );
  }
  return (
    <div ref={container} data-chart="" className="w-full" aria-hidden={props.thumbnail === true ? true : undefined} />
  );
}
