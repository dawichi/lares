/**
 * The dashboard's IPC, in the desktop app or in web mode (LARES-045):
 * - desktop: `window.__TAURI__.core.invoke` (withGlobalTauri; no npm package). Rust checks every read.
 * - web (`lares serve`): the same commands over the local read API, with the per-run token. The token
 *   arrives once in the URL fragment (`#token=…`), moves to sessionStorage, and leaves the address bar.
 */
interface TauriGlobal {
  readonly core: { invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> };
}

declare global {
  interface Window {
    readonly __TAURI__?: TauriGlobal;
  }
}

const TOKEN_KEY = "lares-token";

/**
 * Desktop or web, decided by the page's origin: the desktop app's UI is served by Tauri's custom protocol, and
 * a browser can never load a page from it. `window.__TAURI__` alone is not proof: Tauri may inject it into any
 * page it shows (the web self-test window shows `lares serve`), where its commands are denied anyway.
 */
export const DESKTOP =
  window.location.protocol === "tauri:" ||
  (window.location.protocol === "http:" && window.location.host === "tauri.localhost");
const TOKEN_HEADER = "X-Lares-Token";

/** Web mode: take the token from the fragment (first load) or sessionStorage (reloads). */
function webToken(): string | null {
  const match = /^#token=([0-9a-f]{64})$/.exec(window.location.hash);
  if (match?.[1] !== undefined) {
    try {
      sessionStorage.setItem(TOKEN_KEY, match[1]);
    } catch {
      // storage unavailable: the token still works for this page load
    }
    history.replaceState(null, "", `${window.location.pathname}#/agenda`);
    return match[1];
  }
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

const token = DESKTOP ? null : webToken();

async function web<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  if (token === null) throw new Error("No access token: open the address that `lares serve` printed.");
  const query = new URLSearchParams(params).toString();
  const response = await fetch(`/api/${path}${query === "" ? "" : `?${query}`}`, {
    headers: { [TOKEN_HEADER]: token },
  });
  const body = (await response.json()) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof body["message"] === "string" ? body["message"] : `HTTP ${response.status}`);
  return body as T;
}

export function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (DESKTOP) {
    const tauri = window.__TAURI__;
    if (tauri === undefined) return Promise.reject(new Error("The desktop app's IPC is missing."));
    return tauri.core.invoke<T>(command, args);
  }
  const path = typeof args?.["path"] === "string" ? args["path"] : "";
  switch (command) {
    case "launch_info":
      return web<T>("launch");
    case "vault_list":
      return web<T>("list", { path });
    case "vault_read_text":
      return web<{ text: string }>("read", { path }).then((b) => b.text as T);
    case "self_test_report":
      return web<T>("self-test-report", { checks: JSON.stringify(args?.["checks"] ?? []) });
    default:
      return Promise.reject(new Error(`${command} is not available in web mode`));
  }
}

export interface Entry {
  readonly path: string;
  readonly kind: "file" | "directory";
  readonly size: number;
}

export interface LaunchInfo {
  readonly mode: "normal" | "self-test";
  readonly allow: readonly string[];
}
