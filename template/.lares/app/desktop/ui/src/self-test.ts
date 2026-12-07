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
