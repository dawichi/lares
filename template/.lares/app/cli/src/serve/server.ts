/**
 * `lares serve` (LARES-045, ADR 0005): the dashboard in a browser, for machines where the desktop build is
 * blocked. Hardened by default (docs/architecture/dashboard.md, "Web mode"):
 * - binds 127.0.0.1 only, on a random port; the bind address is not configurable;
 * - a random 256-bit token per run is required on every API request (header `X-Lares-Token`; no cookies);
 * - `Host` must be 127.0.0.1:<port> or localhost:<port> (DNS rebinding), and `Origin`, when sent, the same;
 * - GET only, except `PUT /api/settings`: the dashboard's own preferences file, outside the vault, with the
 *   desktop app's closed allow-list of keys and values (./settings.ts), and only with
 *   `Content-Type: application/json` (a cross-site form can't send that without a CORS preflight, which is refused). The read API mirrors the desktop commands through the same rules
 *   (./vault-access.ts, and ./vault-git.ts for the Changes view); nothing in the vault is ever written;
 * - the bundled UI only, from memory; a strict CSP and security headers on every response; no caching.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { checkSettings, readSettings, writeSettings } from "./settings.ts";
import { type AccessError, type AccessErrorKind, Vault } from "./vault-access.ts";
import { gitCommit, gitDiff, gitLog } from "./vault-git.ts";

export const TOKEN_HEADER = "x-lares-token";

export const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": CSP,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
  "X-Frame-Options": "DENY",
  "Cache-Control": "no-store",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), interest-cohort=()",
};

const STATUS: Readonly<Record<AccessErrorKind, number>> = {
  "invalid-path": 400,
  "not-a-file": 400,
  "not-a-directory": 400,
  forbidden: 403,
  "not-allowed": 403,
  "outside-vault": 403,
  "not-found": 404,
  "too-large": 413,
  "not-text": 415,
  config: 500,
  io: 500,
  "invalid-argument": 400,
  "invalid-commit": 400,
  "not-a-repository": 404,
  git: 500,
};

/** A whole number from the query string, or NaN (refused by the Git reads). */
function whole(value: string | null): number {
  return value !== null && /^\d{1,15}$/.test(value) ? Number(value) : Number.NaN;
}

export interface Asset {
  readonly body: Uint8Array;
  readonly type: string;
}

export interface ServeOptions {
  readonly vault: string;
  readonly allow: readonly string[];
  /** The built UI, by URL path (`/index.html`, `/assets/…`). */
  readonly assets: ReadonlyMap<string, Asset>;
  /** Tests only: a fixed token and size limit. */
  readonly token?: string;
  readonly maxBytes?: number;
  /** Self-test (scripts/selftest-web.ts): the UI runs its checks and reports them to /api/self-test-report. */
  readonly selfTest?: boolean;
  /**
   * The dashboard's settings folder, outside the vault (./settings.ts `settingsDir`). `null`: settings are kept
   * for this run only, in memory.
   */
  readonly settingsDir?: string | null;
  /** Tests only: called with "METHOD path status" for every request (no query string, so no secrets). */
  readonly log?: (line: string) => void;
}

export interface SelfTestCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface RunningServer {
  readonly url: string;
  readonly port: number;
  readonly token: string;
  /** Self-test only: resolves with the UI's checks. */
  readonly report: Promise<readonly SelfTestCheck[]>;
  stop(): void;
}

function respond(status: number, body: string | Uint8Array | null, type = "application/json; charset=utf-8"): Response {
  return new Response(body, { status, headers: { ...SECURITY_HEADERS, "Content-Type": type } });
}

const json = (status: number, value: unknown) => respond(status, JSON.stringify(value));
const refuse = (status: number, message: string) => json(status, { error: "refused", message });

function sameToken(given: string | null, token: string): boolean {
  if (given === null) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Starts the server; throws an AccessError (`config`) when the vault or allow-list is invalid. */
export function startServer(options: ServeOptions): RunningServer {
  const vault = Vault.open(options.vault, options.allow, options.maxBytes);
  const token = options.token ?? randomBytes(32).toString("hex");
  let port = 0;
  let memorySettings = "{}";
  const settingsDir = options.settingsDir ?? null;
  let deliver: (checks: readonly SelfTestCheck[]) => void = () => {};
  const report = new Promise<readonly SelfTestCheck[]>((resolve) => {
    deliver = resolve;
  });

  async function handle(request: Request): Promise<Response> {
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    if (!hosts.includes(request.headers.get("host") ?? "")) return refuse(421, "Unknown Host");
    const origin = request.headers.get("origin");
    if (origin !== null && !hosts.some((h) => origin === `http://${h}`)) return refuse(403, "Cross-origin request");
    if (request.headers.get("sec-fetch-site") === "cross-site") return refuse(403, "Cross-site request");
    const url = new URL(request.url);
    const settingsWrite = request.method === "PUT" && url.pathname === "/api/settings";
    if (request.method !== "GET" && !settingsWrite) {
      return new Response(null, { status: 405, headers: { ...SECURITY_HEADERS, Allow: "GET" } });
    }

    if (url.pathname.startsWith("/api/")) {
      if (!sameToken(request.headers.get(TOKEN_HEADER), token)) return refuse(401, "Missing or wrong token");
      const path = url.searchParams.get("path") ?? "";
      try {
        switch (url.pathname) {
          case "/api/settings": {
            if (!settingsWrite)
              return json(200, { text: settingsDir === null ? memorySettings : readSettings(settingsDir) });
            const type = (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
            if (type !== "application/json") return refuse(415, "Settings must be sent as application/json");
            const body = await request.text();
            const checked = checkSettings(body);
            if (!checked.ok) return refuse(400, checked.message);
            if (settingsDir === null) memorySettings = checked.text;
            else writeSettings(settingsDir, checked.text);
            return json(200, { saved: true });
          }
          case "/api/launch":
            return json(200, { mode: options.selfTest === true ? "self-test" : "normal", allow: options.allow });
          case "/api/self-test-report": {
            if (options.selfTest !== true) return refuse(404, "Unknown API");
            const checks = JSON.parse(url.searchParams.get("checks") ?? "[]") as SelfTestCheck[];
            deliver(checks);
            return json(200, { received: checks.length });
          }
          case "/api/list":
            return json(200, vault.list(path));
          case "/api/read":
            return json(200, { text: vault.readText(path) });
          case "/api/git/log":
            return json(
              200,
              await gitLog(vault, whole(url.searchParams.get("skip")), whole(url.searchParams.get("limit"))),
            );
          case "/api/git/commit":
            return json(200, await gitCommit(vault, url.searchParams.get("commit") ?? ""));
          case "/api/git/diff":
            return json(200, await gitDiff(vault, url.searchParams.get("commit") ?? "", path));
          default:
            return refuse(404, "Unknown API");
        }
      } catch (error) {
        const e = error as AccessError;
        const kind = (e.kind ?? "io") as AccessErrorKind;
        return json(STATUS[kind], { error: kind, message: e.message });
      }
    }

    const asset = options.assets.get(url.pathname === "/" ? "/index.html" : url.pathname);
    return asset === undefined
      ? respond(404, "Not found", "text/plain; charset=utf-8")
      : respond(200, asset.body, asset.type);
  }

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const response = await handle(request);
      options.log?.(`${request.method} ${new URL(request.url).pathname} ${response.status}`);
      return response;
    },
  });
  port = server.port ?? 0;
  return {
    url: `http://127.0.0.1:${port}/#token=${token}`,
    port,
    token,
    report,
    stop: () => server.stop(true),
  };
}
