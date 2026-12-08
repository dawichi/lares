/**
 * `--self-test` (LARES-040): run inside the built app, these checks prove what the maintainer asked for when
 * the app is built with `cargo build --release` instead of the Tauri CLI:
 *   1. the UI is the embedded bundle (custom protocol), never a dev server;
 *   2. the strict CSP is applied (eval, inline script and network are blocked);
 *   3. the capability ACL holds: only the vault commands are allowed, every core plugin command is denied.
 * The results go back to Rust, which prints them and exits 0 (all passed) or 1.
 */
import { buildSnapshot, readVaultFiles } from "@lares/core";
import { invoke } from "./ipc.ts";
import { TauriVaultReader } from "./tauri-reader.ts";

export interface Check {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

async function rejects(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise;
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function blocked(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }
}

/** An inline <script> must not run under script-src 'self'. */
function inlineScriptRuns(): Promise<boolean> {
  return new Promise((resolve) => {
    const flag = "__laresInline";
    const script = document.createElement("script");
    script.textContent = `window.${flag} = true;`;
    document.head.append(script);
    setTimeout(() => resolve((window as unknown as Record<string, unknown>)[flag] === true), 50);
  });
}

/** Waits until the page shows an h1 and is no longer loading; returns the h1 or the failure text. */
async function settled(root: HTMLElement): Promise<{ title: string; failed: string | null }> {
  for (let i = 0; i < 100; i++) {
    await new Promise((r) => setTimeout(r, 50));
    const failed = root.querySelector('[role="alert"]');
    if (failed !== null) return { title: "", failed: failed.textContent ?? "failed" };
    const h1 = root.querySelector("h1");
    if (h1 !== null && root.querySelector('[aria-busy="true"]') === null)
      return { title: h1.textContent ?? "", failed: null };
  }
  return { title: "", failed: "timed out" };
}

/** Mounts the real app and visits every view of LARES-041 (spec/ui.md, Views). */
export async function checkViews(root: HTMLElement, mount: () => void): Promise<Check[]> {
  const checks: Check[] = [];
  const views: [string, string, (root: HTMLElement) => string | null][] = [
    [
      "#/agenda",
      "Agenda",
      (r) =>
        r.querySelector("h2") === null && r.textContent?.includes("Nothing dated") !== true ? "no day groups" : null,
    ],
    ["#/agenda/board", "Agenda", (r) => (r.querySelectorAll("h3").length === 0 ? "no board columns" : null)],
    ["#/areas", "Areas", (r) => (r.querySelector('a[href^="#/areas/"]') === null ? "no area links" : null)],
    ["#/areas/media-log", "media-log", (r) => (r.querySelector("dl") === null ? "no status fields" : null)],
    ["#/data", "Data", (r) => (r.querySelector('a[href^="#/data/"]') === null ? "no tables listed" : null)],
    ["#/data/registry/loops", "loops", (r) => (r.querySelector("table th") === null ? "no table" : null)],
    [
      "#/data/dataset/events",
      "events",
      (r) => (r.querySelector("table") === null && r.textContent?.includes("No rows") !== true ? "no table" : null),
    ],
    ["#/issues", "Data issues", () => null],
    ["#/views", "Views", (r) => (r.querySelector('a[href^="#/views/"]') === null ? "no views listed" : null)],
    ["#/changes", "Changes", (r) => (r.querySelector('a[href^="#/changes/"]') === null ? "no commits listed" : null)],
  ];
  // Any CSP violation from here on (for example eval inside Vega) fails the chart checks below.
  const violations: string[] = [];
  document.addEventListener("securitypolicyviolation", (e) =>
    violations.push(`${e.effectiveDirective} ${e.blockedURI}`),
  );
  // chart.tsx announces its own evaluation; resource timing doesn't record the tauri:// protocol.
  let chartModuleLoaded = false;
  document.addEventListener("lares:chart-module-loaded", () => {
    chartModuleLoaded = true;
  });
  const chartChunkLoaded = () => chartModuleLoaded;
  window.location.hash = "#/agenda";
  const startup = performance.now();
  mount();
  const initial = await settled(root);
  checks.push({
    name: "startup reaches the agenda",
    ok: initial.failed === null && initial.title === "Agenda",
    detail: initial.failed ?? `${initial.title} ready in ${Math.round(performance.now() - startup)} ms from mount`,
  });
  checks.push({
    name: "the Vega chunk is not loaded before a chart opens",
    ok: !chartChunkLoaded(),
    detail: chartChunkLoaded() ? "loaded at startup" : "not loaded",
  });
  for (const [hash, title, check] of views) {
    window.location.hash = hash;
    const page = await settled(root);
    const problem = page.failed ?? (page.title !== title ? `h1 is "${page.title}"` : check(root));
    checks.push({ name: `view ${hash} renders`, ok: problem === null, detail: problem ?? page.title });
  }
  // Changes: an agent commit opens with its files, and a file's diff loads when opened (LARES-043).
  {
    window.location.hash = "#/changes";
    await settled(root);
    const agentRow = [...root.querySelectorAll("li")].find((li) => li.textContent?.includes("agent:"));
    const link = agentRow?.querySelector<HTMLAnchorElement>('a[href^="#/changes/"]');
    let problem: string | null = link === undefined || link === null ? "no agent commit listed" : null;
    let detail = "";
    if (problem === null && link) {
      window.location.hash = link.getAttribute("href") ?? "";
      const page = await settled(root);
      const file = root.querySelector<HTMLButtonElement>("button[aria-expanded]");
      const hidden = root.textContent?.includes("outside the dashboard allow-list") === true;
      problem = page.failed ?? (file === null ? "no changed files" : !hidden ? "no hidden-files note" : null);
      if (problem === null && file !== null) {
        file.click();
        let lines = 0;
        for (let i = 0; i < 100 && lines === 0; i++) {
          await new Promise((r) => setTimeout(r, 50));
          lines = root.querySelectorAll("[data-diff] pre span").length;
        }
        const failed = root.querySelector('[role="alert"]');
        problem = failed !== null ? (failed.textContent ?? "failed") : lines === 0 ? "no diff lines" : null;
        detail = `${page.title}: ${lines} diff lines`;
      }
    }
    checks.push({
      name: "an agent commit opens with its files and a diff",
      ok: problem === null,
      detail: problem ?? detail,
    });
  }
  // Budget (LARES-050): finance-ledger's built-in page renders its categories, and a month opens its transactions.
  {
    window.location.hash = "#/budget";
    const page = await settled(root);
    const categories = root.querySelectorAll("[data-category]").length;
    const month = root.querySelector<HTMLButtonElement>("[data-category] button[aria-pressed]");
    month?.click();
    await new Promise((r) => setTimeout(r, 100));
    const rows = root.querySelectorAll("[data-month-transactions] li").length;
    const problem =
      page.failed ??
      (page.title !== "Budget"
        ? `h1 is "${page.title}"`
        : categories === 0
          ? "no categories"
          : rows === 0
            ? "a month showed no transactions"
            : null);
    // Filtering by a holder of a joint account says that joint accounts count at their full amount.
    const holder = [...root.querySelectorAll<HTMLSelectElement>("select")].find((el) =>
      [...el.options].some((o) => o.text === "Everyone"),
    );
    const person = holder === undefined ? undefined : [...holder.options].find((o) => o.value !== "")?.value;
    if (holder !== undefined && person !== undefined) {
      holder.value = person;
      holder.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 100));
    }
    const note = root.querySelector("[data-joint-note]")?.textContent ?? "";
    checks.push({
      name: "a holder filter that includes a joint account says it counts at full amount",
      ok: note.includes("full amount"),
      detail: note || "no note",
    });
    checks.push({
      name: "the budget page renders, and a month opens its transactions",
      ok: problem === null,
      detail: problem ?? `${categories} categories, ${rows} transactions`,
    });
  }
  // Customization prompts (LARES-044): the panel opens with a prompt for the agent, naming only view files.
  {
    window.location.hash = "#/views";
    await settled(root);
    const button = root.querySelector<HTMLButtonElement>("[data-customize] button[aria-expanded]");
    button?.click();
    await new Promise((r) => setTimeout(r, 100));
    const text = root.querySelector<HTMLTextAreaElement>("textarea[data-prompt]")?.value ?? "";
    const problem =
      button === null
        ? "no New view button"
        : !text.includes("`.lares/views/`")
          ? "no prompt naming .lares/views/"
          : text.includes(".lares/app")
            ? "the prompt names the dashboard's code"
            : null;
    checks.push({
      name: "a customization prompt opens, naming only view files",
      ok: problem === null,
      detail: problem ?? `${text.length} characters`,
    });
  }
  // A chart renders under the unchanged strict CSP (no 'unsafe-eval'), on its page and on an area page.
  for (const [hash, title, chart] of [
    ["#/views/games-by-status", "Games by status", null],
    ["#/areas/media-log", "media-log", "Spend by platform"],
    ["#/areas/media-log", "media-log", "Books and films finished"],
    ["#/areas/car", "car", "Car costs by kind"],
    ["#/areas/hobby", "hobby", "Hobby spend by kind"],
    ["#/areas/career", "career", "Interview activity"],
  ] as const) {
    window.location.hash = hash;
    const page = await settled(root);
    const scope = chart === null ? "[data-chart]" : `section[aria-label="${chart}"] [data-chart]`;
    let marks = 0;
    for (let i = 0; i < 100 && marks === 0; i++) {
      await new Promise((r) => setTimeout(r, 50));
      marks = root.querySelectorAll(`${scope} svg path, ${scope} svg rect`).length;
    }
    const failed =
      page.failed ?? (page.title !== title ? `h1 is "${page.title}"` : marks === 0 ? "no chart marks drawn" : null);
    checks.push({
      name: `chart renders on ${hash}${chart === null ? "" : ` (${chart})`}`,
      ok: failed === null,
      detail: failed ?? `${marks} SVG marks`,
    });
  }
  checks.push({
    name: "the Vega chunk loads on demand",
    ok: chartChunkLoaded(),
    detail: chartChunkLoaded() ? "loaded" : "never loaded",
  });
  // The Vega-Lite compile worker can't make any request and has no access to the token's storage.
  const { probeCompiler } = await import("./chart.tsx");
  const reach = await probeCompiler().catch((e: unknown) => ({ error: String(e) }) as Record<string, string>);
  const allowed = Object.entries(reach).filter(([k, v]) => k !== "sessionStorage" && !v.startsWith("refused"));
  checks.push({
    name: "the compile worker can't make requests or read the token",
    ok: allowed.length === 0 && reach["sessionStorage"] === "undefined" && Object.keys(reach).length > 1,
    detail: JSON.stringify(reach),
  });
  checks.push({
    name: "charts cause no CSP violation (no eval, no loading)",
    ok: violations.length === 0,
    detail: violations.length === 0 ? "none" : violations.join("; "),
  });

  const nav = root.querySelector('nav[aria-label="Main"]');
  checks.push({
    name: "navigation landmark with the seven sections (Budget, as finance-ledger is installed)",
    ok: nav?.querySelectorAll("a").length === 7 && nav.querySelector('a[href="#/budget"]') !== null,
    detail: `${nav?.querySelectorAll("a").length ?? 0} links`,
  });
  return checks;
}

/** The intrinsics are frozen by harden.js before any other script, overrides still work, pollution fails. */
function hardenChecks(): Check[] {
  const checks: Check[] = [];
  const first = document.scripts[0]?.getAttribute("src") ?? "";
  checks.push({ name: "harden.js is the first script", ok: first.endsWith("harden.js"), detail: first || "none" });
  const intrinsics: [string, object][] = [
    ["Object.prototype", Object.prototype],
    ["Array.prototype", Array.prototype],
    ["Function.prototype", Function.prototype],
    ["String.prototype", String.prototype],
    ["Promise.prototype", Promise.prototype],
    ["Map.prototype", Map.prototype],
    ["Set.prototype", Set.prototype],
    ["Object", Object],
    ["JSON", JSON],
  ];
  const thawed = intrinsics.filter(([, o]) => !Object.isFrozen(o)).map(([n]) => n);
  checks.push({
    name: "intrinsics are frozen",
    ok: thawed.length === 0,
    detail: thawed.join(", ") || `${intrinsics.length} frozen`,
  });
  const attempts: [string, () => void][] = [
    ["Object.prototype.polluted", () => Object.defineProperty(Object.prototype, "polluted", { value: 1 })],
    ["Array.prototype.map", () => Object.defineProperty(Array.prototype, "map", { value: () => [] })],
    ["Set.prototype.toJSON", () => Object.defineProperty(Set.prototype, "toJSON", { value: () => [] })],
    ["JSON.parse", () => Object.defineProperty(JSON, "parse", { value: () => ({}) })],
  ];
  const succeeded = attempts.filter(([, attempt]) => {
    try {
      attempt();
      return true;
    } catch {
      return false;
    }
  });
  checks.push({
    name: "prototype pollution attempts fail",
    ok: succeeded.length === 0 && ({} as Record<string, unknown>)["polluted"] === undefined,
    detail: succeeded.length === 0 ? `${attempts.length} refused` : `allowed: ${succeeded.map(([n]) => n).join(", ")}`,
  });
  const own = { toString: () => "" } as { toString: () => string };
  own.toString = () => "own";
  checks.push({
    name: "overrides on derived objects still work (SES taming)",
    ok: String(own) === "own",
    detail: String(own),
  });
  return checks;
}

export async function runSelfTest(mode: "desktop" | "web"): Promise<Check[]> {
  const checks: Check[] = [...hardenChecks()];
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });

  // 1. The UI comes from the app bundle: the custom protocol (desktop) or the loopback server (web).
  const { protocol, host } = window.location;
  add(
    mode === "desktop" ? "embedded UI over the custom protocol (no devUrl)" : "UI served by lares serve on loopback",
    mode === "desktop"
      ? (protocol === "tauri:" && host === "localhost") || (protocol === "http:" && host === "tauri.localhost")
      : protocol === "http:" && host.startsWith("127.0.0.1:"),
    `${protocol}//${host}`,
  );

  // 2. CSP.
  // Indirect eval (global scope): the point is to prove the CSP blocks it.
  // biome-ignore lint/security/noGlobalEval: this check must call eval to show the CSP refuses it.
  const indirectEval = globalThis.eval;
  const evalError = blocked(() => indirectEval("1 + 1"));
  add("CSP blocks eval", evalError !== null, evalError ?? "eval ran");
  const fnError = blocked(() => new Function("return 1")());
  add("CSP blocks new Function", fnError !== null, fnError ?? "new Function ran");
  const inline = await inlineScriptRuns();
  add("CSP blocks inline scripts", !inline, inline ? "inline script ran" : "blocked");
  // A failed request alone could be DNS; require the CSP's own connect-src violation report.
  const violation = new Promise<string | null>((resolve) => {
    const onViolation = (event: SecurityPolicyViolationEvent) => {
      if (event.effectiveDirective === "connect-src")
        resolve(`${event.effectiveDirective} blocked ${event.blockedURI}`);
    };
    document.addEventListener("securitypolicyviolation", onViolation);
    setTimeout(() => resolve(null), 2000);
  });
  const network = await rejects(fetch("https://example.com/", { mode: "no-cors" }));
  const reported = await violation;
  add(
    "CSP blocks network requests (connect-src violation)",
    network !== null && reported !== null,
    reported ?? `no CSP violation reported (${network ?? "request allowed"})`,
  );

  // 3. ACL: the vault commands work and keep their rules; core plugin commands are denied.
  const listed = await rejects(invoke("vault_list", { path: "" }));
  add("vault_list is allowed", listed === null, listed ?? "ok");
  const git = await rejects(invoke("vault_read_text", { path: ".git/config" }));
  add("vault_read_text refuses .git", git !== null, git ?? "read .git/config");
  const outside = await rejects(invoke("vault_read_text", { path: "../outside.md" }));
  add("vault_read_text refuses ..", outside !== null, outside ?? "read outside the vault");
  // The Git reads (LARES-043): HEAD's history is readable; refs, options and hidden paths are refused.
  const log = await invoke<{ repository: boolean; commits: readonly { oid: string }[] }>("vault_git_log", {
    skip: 0,
    limit: 5,
  }).catch((e: unknown) => ({ error: String(e) }));
  add(
    "vault_git_log reads HEAD's history",
    "commits" in log && log.repository && log.commits.length > 0,
    JSON.stringify(log).slice(0, 120),
  );
  const ref = await rejects(invoke("vault_git_commit", { commit: "HEAD" }));
  add("vault_git_commit refuses a ref name", ref !== null, ref ?? "read HEAD");
  const head = "commits" in log ? (log.commits[0]?.oid ?? "") : "";
  const hidden = await rejects(invoke("vault_git_diff", { commit: head, path: "sources/demo-bank/statement.csv" }));
  add("vault_git_diff refuses a sources path", hidden !== null, hidden ?? "read a sources diff");
  if (mode === "web") {
    const status = await fetch("/api/launch").then((r) => r.status);
    add("the read API refuses a request without the token", status === 401, `HTTP ${status}`);
  }
  for (const command of mode === "web"
    ? []
    : ["plugin:app|version", "plugin:window|close", "plugin:event|listen", "plugin:webview|print"]) {
    const denied = await rejects(invoke(command, { event: "x", handler: 0, target: { kind: "Any" } }));
    add(`${command} is denied`, denied !== null, denied ?? "allowed");
  }

  // The pipe works end to end: core builds the snapshot from the Rust reads.
  const snapshot = await rejects(
    readVaultFiles(new TauriVaultReader()).then((files) => {
      const s = buildSnapshot(files);
      if (files.size === 0) throw new Error("no files read");
      add(
        `core builds the snapshot through the ${mode === "desktop" ? "Rust reader" : "read API"}`,
        true,
        `${files.size} files, ${s.issues.length} issues`,
      );
    }),
  );
  if (snapshot !== null)
    add(`core builds the snapshot through the ${mode === "desktop" ? "Rust reader" : "read API"}`, false, snapshot);
  return checks;
}
