/**
 * Screenshots of every dashboard page for a design review, in light and dark mode at a laptop size (1440×900).
 * `lares serve` runs on a throwaway Git copy of the demo vault (./selftest-vault.ts), opened in a headless Chrome
 * or Chromium driven over the DevTools protocol. Nothing is installed: point LARES_CHROME at a browser binary.
 *
 * Usage: LARES_CHROME=<chrome binary> bun scripts/dashboard-screenshots.ts <output folder> [name filter]
 * Build the UI first (`vite build` in template/.lares/app/desktop/ui). The browser profile, the settings folder
 * and the vault copy are temporary and deleted at the end; the PNG files stay in the output folder.
 * Upstream-only (a review aid, not part of the suite); the browser is Blink, not the desktop app's WebKit.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadAssets } from "../template/.lares/app/cli/src/serve/command.ts";
import { startServer } from "../template/.lares/app/cli/src/serve/server.ts";
import { selfTestVault } from "./selftest-vault.ts";

const CHROME = process.env["LARES_CHROME"];
const OUT = process.argv[2];
const ONLY = process.argv[3];
if (CHROME === undefined || OUT === undefined) {
  console.error("Usage: LARES_CHROME=<chrome binary> bun scripts/dashboard-screenshots.ts <output folder> [filter]");
  process.exit(2);
}

interface Shot {
  readonly name: string;
  readonly hash: string;
  /** Runs in the page after it settles (open a dialog, expand a panel). */
  readonly action?: string;
}

const SHOTS: readonly Shot[] = [
  { name: "daily", hash: "#/daily" },
  { name: "knowledge", hash: "#/knowledge" },
  { name: "agenda-list", hash: "#/agenda/list" },
  { name: "agenda-board", hash: "#/agenda/board" },
  { name: "agenda-calendar", hash: "#/agenda/calendar" },
  { name: "areas", hash: "#/areas" },
  { name: "area-finance", hash: "#/areas/finance-ledger" },
  { name: "area-media-log", hash: "#/areas/media-log" },
  { name: "note", hash: "#/notes/areas/career/interviews/rook.md" },
  {
    name: "links-chips",
    hash: "#/notes/areas/side-projects/inkweather.md",
    action: `document.querySelector("[data-note-body] h2:last-of-type")?.scrollIntoView({ block: "start" })`,
  },
  {
    name: "links-internal",
    hash: "#/notes/areas/side-projects/inkweather.md",
    action: `document.querySelector('[data-note-body] a[href="#/notes/knowledge/craft/paper-tests.md"]')?.click()`,
  },
  { name: "links-tickets-board", hash: "#/areas/side-projects/tickets" },
  { name: "area-car-overview", hash: "#/areas/car" },
  { name: "area-car-costs", hash: "#/areas/car/costs" },
  { name: "area-car-table", hash: "#/areas/car/table" },
  { name: "area-career-pipeline", hash: "#/areas/career/pipeline" },
  { name: "area-career-timeline", hash: "#/areas/career/timeline" },
  { name: "area-hobby-backlog", hash: "#/areas/hobby/backlog" },
  {
    name: "record-sheet",
    hash: "#/areas/career/pipeline",
    action: `document.querySelector("[data-board-item] [data-open-record]")?.click()`,
  },
  { name: "views", hash: "#/views" },
  { name: "view", hash: "#/views/games-by-status" },
  { name: "budget", hash: "#/budget" },
  {
    name: "budget-details",
    hash: "#/budget",
    action: `(() => { const b = [...document.querySelectorAll("[data-category]")].find((c) => c.querySelector("[data-exceptional]")) ?? document.querySelector("[data-category]"); b.scrollIntoView({ block: "start" }); window.scrollBy(0, -24); b.querySelector("[data-limit-bar]").click(); setTimeout(() => b.querySelector("button[aria-pressed]")?.click(), 150); })()`,
  },
  { name: "raw-data", hash: "#/data" },
  { name: "raw-data-table", hash: "#/data/dataset/finance-ledger.transactions" },
  { name: "issues", hash: "#/issues" },
  { name: "changes", hash: "#/changes" },
  {
    name: "commit",
    hash: "#/changes",
    action: `(() => { const a = [...document.querySelectorAll("main li")].find((l) => l.textContent.includes("agent:"))?.querySelector("a"); if (a) location.hash = a.getAttribute("href"); })()`,
  },
  { name: "settings", hash: "#/settings" },
  {
    name: "prompt-dialog",
    hash: "#/views",
    action: `document.querySelector("[data-page-actions] [data-customize] button")?.click()`,
  },
  {
    name: "row-menu",
    hash: "#/agenda/list",
    action: `(() => { const t = document.querySelector("[data-row-menu]"); t.focus(); t.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); })()`,
  },
  {
    name: "item-sheet",
    hash: "#/agenda/list",
    action: `document.querySelector("[data-agenda-row] [data-open-item]")?.click()`,
  },
  {
    name: "sidebar-collapsed",
    hash: "#/agenda/list",
    action: `document.querySelector('button[aria-label="Collapse the sidebar"]')?.click()`,
  },
];

const out = resolve(OUT);
mkdirSync(out, { recursive: true });
const temp = realpathSync(mkdtempSync(join(tmpdir(), "lares-shots-")));
const vault = selfTestVault({ personalized: false });
const server = startServer({
  vault: vault.dir,
  allow: ["."],
  assets: loadAssets(
    process.env["LARES_UI_DIST"] ?? resolve(import.meta.dir, "../template/.lares/app/desktop/ui/dist"),
  ),
  settingsDir: join(temp, "settings"),
});
const chrome = Bun.spawn(
  [
    CHROME,
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${join(temp, "profile")}`,
    "--no-first-run",
    "--use-mock-keychain",
    "--disable-background-networking",
    "--no-default-browser-check",
    "--disable-extensions",
    "--hide-scrollbars",
    "--window-size=1440,900",
    "about:blank",
  ],
  { stdout: "ignore", stderr: "ignore" },
);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function devtoolsPort(): Promise<number> {
  for (let i = 0; i < 100; i++) {
    try {
      return Number(readFileSync(join(temp, "profile/DevToolsActivePort"), "utf8").split("\n")[0]);
    } catch {
      await sleep(100);
    }
  }
  throw new Error("the browser did not start");
}

let code = 1;
try {
  const port = await devtoolsPort();
  const pages = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as {
    type: string;
    webSocketDebuggerUrl: string;
  }[];
  const target = pages.find((p) => p.type === "page");
  if (target === undefined) throw new Error("no page target");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => socket.addEventListener("open", r, { once: true }));
  let id = 0;
  const waiting = new Map<number, (value: Record<string, unknown>) => void>();
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as {
      id?: number;
      result?: Record<string, unknown>;
      error?: unknown;
    };
    if (message.id !== undefined) waiting.get(message.id)?.(message.result ?? { error: message.error });
  });
  const send = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<Record<string, unknown>>((done) => {
      const n = ++id;
      waiting.set(n, done);
      socket.send(JSON.stringify({ id: n, method, params }));
    });
  const evaluate = async (expression: string) =>
    (
      (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }))["result"] as {
        value?: unknown;
      }
    )?.value;
  const settle = async () => {
    for (let i = 0; i < 100; i++) {
      const ready = await evaluate(
        `document.querySelector("main h1") !== null && document.querySelector('[aria-busy="true"]') === null`,
      );
      if (ready === true) break;
      await sleep(50);
    }
    await sleep(700);
  };

  await send("Emulation.setDeviceMetricsOverride", {
    width: Number(process.env["LARES_SHOT_WIDTH"] ?? 1440),
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send("Page.navigate", { url: server.url });
  await settle();
  for (const theme of ["light", "dark"] as const) {
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
    for (const shot of SHOTS) {
      if (ONLY !== undefined && !shot.name.includes(ONLY)) continue;
      // Each shot starts on another page and at the top, with the sidebar open and no dialog.
      await evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
      await evaluate(`location.hash = "#/"; undefined`);
      await sleep(100);
      await evaluate(
        `(() => { const e = document.querySelector('button[aria-label="Expand the sidebar"]'); if (e) e.click(); })()`,
      );
      await evaluate(`location.hash = ${JSON.stringify(shot.hash)}; window.scrollTo(0, 0); undefined`);
      await settle();
      if (shot.action !== undefined) {
        await evaluate(shot.action);
        await settle();
      }
      const image = (await send("Page.captureScreenshot", { format: "png" }))["data"] as string;
      const file = join(out, `${shot.name}-${theme}.png`);
      writeFileSync(file, Buffer.from(image, "base64"));
      console.log(file);
    }
  }
  socket.close();
  code = 0;
} catch (error) {
  console.error(`Screenshots failed: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  chrome.kill();
  await chrome.exited;
  server.stop();
  vault.cleanup();
  rmSync(temp, { recursive: true, force: true });
}
process.exit(code);
