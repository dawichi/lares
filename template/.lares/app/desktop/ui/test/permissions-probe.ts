/**
 * Run by permissions.test.ts in its own process, because ipc.ts picks web or desktop once per process: the
 * production `loadVault` in web mode, over HTTP against `lares serve`'s server. Prints what it saw as JSON.
 */
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { startServer } from "../../../cli/src/serve/server.ts";
import type { VaultState } from "../src/vault.tsx";

const base = realpathSync(mkdtempSync(join(tmpdir(), "lares-perm-")));
const vault = join(base, "vault");
const put = (path: string, text: string) => {
  mkdirSync(dirname(join(vault, path)), { recursive: true });
  writeFileSync(join(vault, path), text);
};
put(".lares/manifest.yaml", "vault:\n  name: example\n  timezone: Europe/Lisbon\n");
put(
  ".lares/schemas/datasets/events.resource.json",
  JSON.stringify({ name: "events", path: "events.csv", schema: { fields: [{ name: "date", type: "date" }] } }),
);
put("events.csv", "date\n2027-01-02\n");
put("home/note.md", "Invented note.\n");
put("work/deep/plan.md", "Invented plan.\n");

const server = startServer({ vault, allow: ["."], assets: new Map(), token: "a".repeat(64), settingsDir: null });
const origin = `http://127.0.0.1:${server.port}`;
let requests: string[] = [];
const realFetch = globalThis.fetch;
const globals = globalThis as unknown as Record<string, unknown>;
globals["window"] = { location: { protocol: "http:", host: `127.0.0.1:${server.port}`, hash: "", pathname: "/" } };
globals["sessionStorage"] = { setItem() {}, getItem: () => server.token };
globals["fetch"] = (url: string, init?: RequestInit) => {
  const { pathname, searchParams } = new URL(url, origin);
  requests.push(`${pathname.slice("/api/".length)} ${searchParams.get("path") ?? ""}`);
  return realFetch(`${origin}${url}`, init);
};
const { loadVault } = await import("../src/vault.tsx");

async function seen(previous?: VaultState) {
  requests = [];
  const state = await loadVault(previous);
  if (state.kind !== "ready") return { state, result: { kind: state.kind, ...state } };
  return {
    state,
    result: {
      kind: state.kind,
      files: [...state.files.keys()].map(String).sort(),
      missing: state.missing,
      partial: state.partial,
      unreadable: state.snapshot.issues.filter((i) => i.code === "file.unreadable").map((i) => String(i.path)),
      requests: [...requests].sort(),
    },
  };
}

/** Runs `body` with each path at its mode, and always restores them. */
async function withModes<T>(modes: Record<string, number>, body: () => Promise<T>): Promise<T> {
  const before = Object.keys(modes).map((path) => [path, statSync(join(vault, path)).mode & 0o777] as const);
  try {
    for (const [path, mode] of Object.entries(modes)) chmodSync(join(vault, path), mode);
    return await body();
  } finally {
    for (const [path, mode] of before) chmodSync(join(vault, path), mode);
  }
}

async function scenario(modes: Record<string, number>) {
  const first = await seen();
  const lost = await withModes(modes, () => seen(first.state));
  const back = await seen(lost.state);
  return { first: first.result, lost: lost.result, back: back.result };
}

/** The same on every platform: the path resolver refuses these, as macOS does for an unreadable entry. */
async function simulated(refused: string[]) {
  const real = realpathSync.native;
  const targets = new Set(refused.map((path) => join(vault, path)));
  const first = await seen();
  realpathSync.native = ((path: string) => {
    if (targets.has(path)) throw Object.assign(new Error("EACCES"), { code: "EACCES" });
    return real(path);
  }) as typeof real;
  let lost: Awaited<ReturnType<typeof seen>>;
  try {
    lost = await seen(first.state);
  } finally {
    realpathSync.native = real;
  }
  const back = await seen(lost.state);
  return { first: first.result, lost: lost.result, back: back.result };
}

const bits = process.platform !== "win32" && process.getuid?.() !== 0;
try {
  const out: Record<string, unknown> = { simulated: await simulated(["events.csv", "work/deep/plan.md"]) };
  if (bits) {
    out["unenterable"] = await scenario({ "work/deep": 0o400 });
    out["roots"] = [];
    for (const mode of [0o000, 0o100, 0o400]) (out["roots"] as unknown[]).push(await scenario({ "": mode }));
  }
  if (bits && process.platform === "darwin") {
    out["files"] = await scenario({ "events.csv": 0o000, "work/deep/plan.md": 0o000 });
    out["folder"] = await scenario({ "work/deep": 0o000 });
  }
  console.log(JSON.stringify(out));
} finally {
  server.stop();
  rmSync(base, { recursive: true, force: true });
}
