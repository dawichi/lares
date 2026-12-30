import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type RunningServer, SECURITY_HEADERS, startServer, TOKEN_HEADER } from "../src/serve/server.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "lares-serve-")));
mkdirSync(join(root, ".lares"));
mkdirSync(join(root, "areas"));
writeFileSync(join(root, "areas/a.md"), "a\n");
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("lares serve hardening", () => {
  let server: RunningServer;
  beforeAll(() => {
    server = startServer({
      vault: root,
      allow: ["."],
      assets: new Map([
        ["/index.html", { body: new TextEncoder().encode("<!doctype html>"), type: "text/html; charset=utf-8" }],
      ]),
    });
  });
  afterAll(() => server.stop());
  const api = (headers: Record<string, string> = {}, init: RequestInit = {}) =>
    fetch(`http://127.0.0.1:${server.port}/api/read?path=areas/a.md`, {
      ...init,
      headers: { [TOKEN_HEADER]: server.token, ...headers },
    });

  test("binds to loopback only, on a random port, with a 256-bit token in the URL fragment", async () => {
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/#token=[0-9a-f]{64}$/);
    expect(server.port).toBeGreaterThan(0);
    const other = startServer({ vault: root, allow: ["."], assets: new Map() });
    expect(other.port).not.toBe(server.port);
    expect(other.token).not.toBe(server.token);
    other.stop();
    // Not reachable on a non-loopback address of this machine (the socket is bound to 127.0.0.1).
    const { networkInterfaces } = await import("node:os");
    const external = Object.values(networkInterfaces())
      .flat()
      .find((i) => i !== undefined && i.family === "IPv4" && !i.internal);
    if (external !== undefined) {
      const reached = await fetch(`http://${external.address}:${server.port}/`, { signal: AbortSignal.timeout(1000) })
        .then(() => true)
        .catch(() => false);
      expect(reached).toBe(false);
    }
  });

  test("a valid request is answered", async () => {
    const response = await api();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text: "a\n" });
  });

  test("a missing or wrong token is refused", async () => {
    expect((await fetch(`http://127.0.0.1:${server.port}/api/list?path=`)).status).toBe(401);
    expect((await api({ [TOKEN_HEADER]: "0".repeat(64) })).status).toBe(401);
    expect((await api({ [TOKEN_HEADER]: server.token.slice(1) })).status).toBe(401);
  });

  test("a foreign Host (DNS rebinding) or Origin is refused", async () => {
    expect((await api({ Host: `attacker.example:${server.port}` })).status).toBe(421);
    expect((await api({ Host: "127.0.0.1:1" })).status).toBe(421);
    expect((await api({ Origin: "http://attacker.example" })).status).toBe(403);
    expect((await api({ Origin: `http://127.0.0.1:${server.port}` })).status).toBe(200);
    expect((await api({ Origin: `http://localhost:${server.port}` })).status).toBe(200);
    expect((await api({ "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
  });

  test("only GET: writes and other methods are refused (the settings PUT is the one exception)", async () => {
    for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
      const response = await api({}, { method });
      expect(response.status, method).toBe(405);
    }
    for (const method of ["POST", "DELETE", "PATCH"]) {
      const response = await fetch(`http://127.0.0.1:${server.port}/api/settings`, {
        method,
        headers: { [TOKEN_HEADER]: server.token },
      });
      expect(response.status, method).toBe(405);
    }
  });

  test("every response carries the security headers; the UI shell needs no token but holds no vault data", async () => {
    const responses = [
      await api(),
      await fetch(`http://127.0.0.1:${server.port}/`),
      await fetch(`http://127.0.0.1:${server.port}/nope`),
      await fetch(`http://127.0.0.1:${server.port}/api/list?path=`),
      await api({ Host: "evil:1" }),
    ];
    for (const r of responses) {
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) expect(r.headers.get(name), name).toBe(value);
      expect(r.headers.get("set-cookie")).toBeNull();
    }
    expect(responses[1]?.status).toBe(200);
    expect(responses[2]?.status).toBe(404);
  });
});
