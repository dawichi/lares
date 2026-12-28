/**
 * Charts drawn in this process's time zone (`TZ`), printed as one JSON array. test/chart-render.test.ts starts one
 * process per time zone, because a process reads its time zone once.
 * Usage: `bun test/chart-render-probe.ts '<json array of inputs>'`.
 * The page freezes its intrinsics before Vega runs (public/harden.js), so the probe does the same after compiling.
 */
import { type RenderInput, renderCharts } from "./chart-render-helper.ts";

const inputs = JSON.parse(process.argv[2] ?? "[]") as RenderInput[];
console.log(JSON.stringify(await renderCharts(inputs, () => import("../public/harden.js"))));
