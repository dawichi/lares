/**
 * The Vega-Lite compile worker (LARES-042): a separate JavaScript realm in which vega-lite may patch its own
 * intrinsics. Receives `{ id, spec }` (a chart spec without data) and answers `{ id, vega }` or `{ id, error }`.
 * A `{ id, probe: true }` message makes it report that it can't make requests (self-test).
 */
import "./worker-lockdown.ts";
import { compile } from "vega-lite";

interface Request {
  readonly id: number;
  readonly spec?: unknown;
  readonly probe?: boolean;
}

async function probe(): Promise<Record<string, string>> {
  const attempts: [string, () => unknown][] = [
    ["fetch", () => fetch("/api/launch")],
    ["XMLHttpRequest", () => new XMLHttpRequest()],
    ["WebSocket", () => new WebSocket("ws://127.0.0.1:9/")],
    ["EventSource", () => new EventSource("/api/launch")],
    ["importScripts", () => (globalThis as unknown as { importScripts: (u: string) => void }).importScripts("/x.js")],
  ];
  const results: Record<string, string> = {};
  for (const [name, attempt] of attempts) {
    try {
      await attempt();
      results[name] = "ALLOWED";
    } catch (e) {
      results[name] = `refused (${e instanceof Error ? e.message : String(e)})`;
    }
  }
  results["sessionStorage"] = typeof (globalThis as Record<string, unknown>)["sessionStorage"];
  return results;
}

self.onmessage = async (event: MessageEvent<Request>) => {
  const { id, spec } = event.data;
  if (event.data.probe === true) {
    postMessage({ id, probe: await probe() });
    return;
  }
  try {
    postMessage({ id, vega: JSON.parse(JSON.stringify(compile(spec as never).spec)) });
  } catch (e) {
    postMessage({ id, error: e instanceof Error ? e.message : String(e) });
  }
};
