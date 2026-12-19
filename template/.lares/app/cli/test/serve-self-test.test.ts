/**
 * The web self-test's report channel (scripts/selftest-web.ts): `PUT /api/self-test-report`, in self-test mode only.
 * The full walkthrough reports 100+ checks, far over what a request line carries, so the report is a JSON body:
 * checked, kept in memory, never written. Normal mode never accepts it, and every rejection delivers nothing.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  REPORT_LIMITS,
  type RunningServer,
  type SelfTestCheck,
  startServer,
  TOKEN_HEADER,
} from "../src/serve/server.ts";
import { fullVault } from "./git-vault.ts";

const temp = realpathSync(mkdtempSync(join(tmpdir(), "lares-report-")));
const vault = fullVault();
afterAll(() => {
  rmSync(temp, { recursive: true, force: true });
  vault.cleanup();
});

const json = { "Content-Type": "application/json" };

/** A report as the UI sends it: many checks with realistic, long details (more than 32 KiB in all). */
function bigReport(count = 140): SelfTestCheck[] {
  return Array.from({ length: count }, (_, i) => ({
    name: `view #/areas/car/costs check ${i}`,
    ok: i % 17 !== 0,
    detail: `${"Costs by kind · 2026 · ".repeat(14)}n=${i} é€ "quoted" \\ back`,
  }));
}

async function state(server: RunningServer): Promise<"delivered" | "pending"> {
  return Promise.race([server.report.then(() => "delivered" as const), Bun.sleep(40).then(() => "pending" as const)]);
}

function selfTestServer(): RunningServer {
  return startServer({
    vault: vault.dir,
    allow: ["."],
    assets: new Map(),
    selfTest: true,
    settingsDir: join(temp, "never-written"),
  });
}

const put = (server: RunningServer, headers: Record<string, string>, body: string) =>
  fetch(`http://127.0.0.1:${server.port}/api/self-test-report`, { method: "PUT", headers, body });

describe("self-test report (self-test mode)", () => {
  test("a report over 32 KiB, with 100+ real checks, is accepted whole and delivered in memory", async () => {
    const server = selfTestServer();
    try {
      const checks = bigReport();
      const body = JSON.stringify(checks);
      expect(checks.length).toBeGreaterThan(100);
      expect(Buffer.byteLength(body)).toBeGreaterThan(32 * 1024);
      // The same call the UI makes: `web("self-test-report", {}, payload)`.
      const response = await put(server, { [TOKEN_HEADER]: server.token, ...json }, body);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ received: checks.length });
      expect(await server.report).toEqual(checks);
      // Nothing reached the disk: no settings folder, no file in the vault.
      expect(existsSync(join(temp, "never-written"))).toBe(false);
      expect(existsSync(join(vault.dir, "self-test-report"))).toBe(false);
    } finally {
      server.stop();
    }
  });

  test("a charset on the content type is fine, and failed checks keep their detail", async () => {
    const server = selfTestServer();
    try {
      const checks = [{ name: "csp", ok: false, detail: "violation: style-src" }];
      const response = await put(
        server,
        { [TOKEN_HEADER]: server.token, "Content-Type": "application/json; charset=utf-8" },
        JSON.stringify(checks),
      );
      expect(response.status).toBe(200);
      expect(await server.report).toEqual(checks);
    } finally {
      server.stop();
    }
  });

  test("the old query-string report is gone: GET is refused and delivers nothing", async () => {
    const server = selfTestServer();
    try {
      const query = encodeURIComponent(JSON.stringify([{ name: "a", ok: true, detail: "" }]));
      const response = await fetch(`http://127.0.0.1:${server.port}/api/self-test-report?checks=${query}`, {
        headers: { [TOKEN_HEADER]: server.token },
      });
      expect(response.status).toBe(405);
      expect(await state(server)).toBe("pending");
    } finally {
      server.stop();
    }
  });

  test("auth, Host, Origin and fetch-site rules apply as for settings, and a refusal delivers nothing", async () => {
    const server = selfTestServer();
    try {
      const body = JSON.stringify(bigReport(3));
      const auth = { [TOKEN_HEADER]: server.token, ...json };
      const cases: [string, Record<string, string>, number][] = [
        ["no token", { ...json }, 401],
        ["wrong token", { [TOKEN_HEADER]: "0".repeat(64), ...json }, 401],
        ["short token", { [TOKEN_HEADER]: server.token.slice(1), ...json }, 401],
        ["foreign Host", { ...auth, Host: "attacker.example" }, 421],
        ["wrong port", { ...auth, Host: "127.0.0.1:1" }, 421],
        ["cross Origin", { ...auth, Origin: "http://attacker.example" }, 403],
        ["cross-site fetch", { ...auth, "Sec-Fetch-Site": "cross-site" }, 403],
      ];
      for (const [name, headers, status] of cases) {
        expect((await put(server, headers, body)).status, name).toBe(status);
      }
      expect(await state(server)).toBe("pending");
      // The page's own origin is accepted.
      const own = await put(server, { ...auth, Origin: `http://localhost:${server.port}` }, body);
      expect(own.status).toBe(200);
      expect(await state(server)).toBe("delivered");
    } finally {
      server.stop();
    }
  });

  test("content type, JSON and shape: every invalid report is refused and the next valid one still lands", async () => {
    const server = selfTestServer();
    try {
      const auth = { [TOKEN_HEADER]: server.token };
      const good = { name: "n", ok: true, detail: "d" };
      const cases: [string, Record<string, string>, string, number][] = [
        ["no content type", { ...auth }, JSON.stringify([good]), 415],
        ["a form", { ...auth, "Content-Type": "application/x-www-form-urlencoded" }, JSON.stringify([good]), 415],
        ["plain text", { ...auth, "Content-Type": "text/plain" }, JSON.stringify([good]), 415],
        ["multipart", { ...auth, "Content-Type": "multipart/form-data; boundary=x" }, JSON.stringify([good]), 415],
        ["not JSON", { ...auth, ...json }, "checks=1", 400],
        ["empty body", { ...auth, ...json }, "", 400],
        ["empty array", { ...auth, ...json }, "[]", 400],
        ["an object", { ...auth, ...json }, JSON.stringify({ checks: [good] }), 400],
        ["null", { ...auth, ...json }, "null", 400],
        ["a string item", { ...auth, ...json }, JSON.stringify([good, "x"]), 400],
        ["a null item", { ...auth, ...json }, JSON.stringify([null]), 400],
        ["an array item", { ...auth, ...json }, JSON.stringify([[good]]), 400],
        ["missing detail", { ...auth, ...json }, JSON.stringify([{ name: "n", ok: true }]), 400],
        ["missing ok", { ...auth, ...json }, JSON.stringify([{ name: "n", detail: "d" }]), 400],
        ["missing name", { ...auth, ...json }, JSON.stringify([{ ok: true, detail: "d" }]), 400],
        ["extra field", { ...auth, ...json }, JSON.stringify([{ ...good, extra: 1 }]), 400],
        ["empty name", { ...auth, ...json }, JSON.stringify([{ ...good, name: "" }]), 400],
        ["numeric name", { ...auth, ...json }, JSON.stringify([{ ...good, name: 1 }]), 400],
        ["ok as a string", { ...auth, ...json }, JSON.stringify([{ ...good, ok: "true" }]), 400],
        ["ok as a number", { ...auth, ...json }, JSON.stringify([{ ...good, ok: 1 }]), 400],
        ["detail not a string", { ...auth, ...json }, JSON.stringify([{ ...good, detail: null }]), 400],
        [
          "name too long",
          { ...auth, ...json },
          JSON.stringify([{ ...good, name: "n".repeat(REPORT_LIMITS.name + 1) }]),
          400,
        ],
        [
          "detail too long",
          { ...auth, ...json },
          JSON.stringify([{ ...good, detail: "d".repeat(REPORT_LIMITS.detail + 1) }]),
          400,
        ],
        [
          "too many checks",
          { ...auth, ...json },
          JSON.stringify(Array.from({ length: REPORT_LIMITS.checks + 1 }, () => good)),
          400,
        ],
        ["a body over the limit", { ...auth, ...json }, "[".padEnd(REPORT_LIMITS.bodyBytes + 1, " "), 413],
      ];
      for (const [name, headers, body, status] of cases) {
        const response = await put(server, headers, body);
        expect(response.status, name).toBe(status);
        expect(await state(server), name).toBe("pending");
      }
      // A good check in the middle of bad ones is not enough: one bad item refuses the whole report.
      expect(
        (
          await put(
            server,
            { ...auth, ...json },
            JSON.stringify(bigReport(2).concat([{ name: "", ok: true, detail: "" }])),
          )
        ).status,
      ).toBe(400);
      expect(await state(server)).toBe("pending");
      const ok = await put(server, { ...auth, ...json }, JSON.stringify([good]));
      expect(ok.status).toBe(200);
      expect(await server.report).toEqual([good]);
    } finally {
      server.stop();
    }
  });

  test("a streamed body over the limit is cut off without a declared length", async () => {
    const server = selfTestServer();
    try {
      const chunk = new TextEncoder().encode(" ".repeat(1024 * 1024));
      let sent = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent++ < 6) controller.enqueue(chunk);
          else controller.close();
        },
      });
      const response = await fetch(`http://127.0.0.1:${server.port}/api/self-test-report`, {
        method: "PUT",
        headers: { [TOKEN_HEADER]: server.token, ...json },
        body: stream,
      });
      expect(response.status).toBe(413);
      expect(await state(server)).toBe("pending");
    } finally {
      server.stop();
    }
  });

  test("other PUT targets and methods stay refused in self-test mode", async () => {
    const server = selfTestServer();
    try {
      const auth = { [TOKEN_HEADER]: server.token, ...json };
      for (const path of ["/api/read?path=README.md", "/api/launch", "/api/list?path="]) {
        const response = await fetch(`http://127.0.0.1:${server.port}${path}`, {
          method: "PUT",
          headers: auth,
          body: "[]",
        });
        expect(response.status, path).toBe(405);
      }
      for (const method of ["POST", "DELETE", "PATCH"]) {
        const response = await fetch(`http://127.0.0.1:${server.port}/api/self-test-report`, {
          method,
          headers: auth,
          body: JSON.stringify(bigReport(1)),
        });
        expect(response.status, method).toBe(405);
      }
      expect(await state(server)).toBe("pending");
    } finally {
      server.stop();
    }
  });
});

describe("self-test report (normal mode)", () => {
  test("the route does not exist: PUT is a 405 like any other write and GET an unknown API, with or without a token", async () => {
    const server = startServer({ vault: vault.dir, allow: ["."], assets: new Map(), settingsDir: null });
    try {
      const url = `http://127.0.0.1:${server.port}/api/self-test-report`;
      const body = JSON.stringify(bigReport());
      for (const headers of [{ ...json }, { [TOKEN_HEADER]: server.token, ...json }]) {
        const response = await fetch(url, { method: "PUT", headers, body });
        expect(response.status).toBe(405);
        expect(response.headers.get("allow")).toBe("GET");
      }
      const get = await fetch(`${url}?checks=%5B%5D`, { headers: { [TOKEN_HEADER]: server.token } });
      expect(get.status).toBe(404);
      expect((await fetch(`${url}?checks=%5B%5D`)).status).toBe(401);
      expect(await state(server)).toBe("pending");
      // The launch mode a page sees is still "normal".
      const launch = await fetch(`http://127.0.0.1:${server.port}/api/launch`, {
        headers: { [TOKEN_HEADER]: server.token },
      });
      expect(await launch.json()).toMatchObject({ mode: "normal" });
    } finally {
      server.stop();
    }
  });
});
