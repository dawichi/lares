/**
 * `--self-test` (LARES-040): run inside the built app, these checks prove what the maintainer asked for when
 * the app is built with `cargo build --release` instead of the Tauri CLI:
 *   1. the UI is the embedded bundle (custom protocol), never a dev server;
 *   2. the strict CSP is applied (eval, inline script and network are blocked);
 *   3. the capability ACL holds: only the two vault commands are allowed, every core plugin command is denied.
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
  ];
  window.location.hash = "#/agenda";
  mount();
  for (const [hash, title, check] of views) {
    window.location.hash = hash;
    const page = await settled(root);
    const problem = page.failed ?? (page.title !== title ? `h1 is "${page.title}"` : check(root));
    checks.push({ name: `view ${hash} renders`, ok: problem === null, detail: problem ?? page.title });
  }
  const nav = root.querySelector('nav[aria-label="Main"]');
  checks.push({
    name: "navigation landmark with the four views",
    ok: nav?.querySelectorAll("a").length === 4,
    detail: `${nav?.querySelectorAll("a").length ?? 0} links`,
  });
  return checks;
}

export async function runSelfTest(): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });

  // 1. Embedded assets, not a dev server.
  const { protocol, host } = window.location;
  add(
    "embedded UI over the custom protocol (no devUrl)",
    (protocol === "tauri:" && host === "localhost") || (protocol === "http:" && host === "tauri.localhost"),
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
  for (const command of ["plugin:app|version", "plugin:window|close", "plugin:event|listen", "plugin:webview|print"]) {
    const denied = await rejects(invoke(command, { event: "x", handler: 0, target: { kind: "Any" } }));
    add(`${command} is denied`, denied !== null, denied ?? "allowed");
  }

  // The pipe works end to end: core builds the snapshot from the Rust reads.
  const snapshot = await rejects(
    readVaultFiles(new TauriVaultReader()).then((files) => {
      const s = buildSnapshot(files);
      if (files.size === 0) throw new Error("no files read");
      add("core builds the snapshot through the Rust reader", true, `${files.size} files, ${s.issues.length} issues`);
    }),
  );
  if (snapshot !== null) add("core builds the snapshot through the Rust reader", false, snapshot);
  return checks;
}
