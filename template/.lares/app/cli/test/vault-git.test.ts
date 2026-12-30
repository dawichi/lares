/**
 * The Git history module's helpers and `lares serve`'s argument checks (LARES-043). The shared Git conformance suite
 * runs upstream.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { startServer, TOKEN_HEADER } from "../src/serve/server.ts";
import { commitFrom, records, withoutPartialChar } from "../src/serve/vault-git.ts";
import { fullVault } from "./git-vault.ts";

const vault = fullVault();
afterAll(() => vault.cleanup());

describe.skipIf(process.platform === "win32")("lares serve Git history arguments", () => {
  test("HTTP: skip and limit must be whole numbers", async () => {
    const server = startServer({ vault: vault.dir, allow: ["."], assets: new Map() });
    try {
      const get = async (query: string) => {
        const r = await fetch(`http://127.0.0.1:${server.port}/api/git/log?${query}`, {
          headers: { [TOKEN_HEADER]: server.token },
        });
        return [r.status, ((await r.json()) as { message?: string }).message];
      };
      expect(await get("skip=-1&limit=5")).toEqual([400, "skip must be a whole number"]);
      expect(await get("skip=0&limit=abc")).toEqual([400, "limit must be from 1 to 200"]);
      expect(await get("limit=5")).toEqual([400, "skip must be a whole number"]);
    } finally {
      server.stop();
    }
  });
});

describe("helpers (same behaviour as the Rust unit tests)", () => {
  test("a cut patch never ends inside a character", () => {
    const b = (s: string) => Buffer.from(s, "utf8");
    expect(withoutPartialChar(b("ab"))).toEqual(b("ab"));
    expect(withoutPartialChar(b("añ"))).toEqual(b("añ"));
    expect(withoutPartialChar(b("añ").subarray(0, 2))).toEqual(b("a"));
    expect(withoutPartialChar(b("a€").subarray(0, 3))).toEqual(b("a"));
    expect(withoutPartialChar(Buffer.from([0x61, 0xff]))).toEqual(Buffer.from([0x61, 0xff]));
    // An invalid sequence at the cut is kept, as in Rust (E0 must be followed by A0..BF).
    expect(withoutPartialChar(Buffer.from([0x61, 0xe0, 0x80]))).toEqual(Buffer.from([0x61, 0xe0, 0x80]));
  });

  test("a UTC date reads the same from any Git version (newer Git prints Z)", () => {
    const date = (d: string) => commitFrom(["a", "", "n", d, "", "s"]).date;
    expect(date("2026-12-01T09:00:00Z")).toBe("2026-12-01T09:00:00+00:00");
    expect(date("2026-12-01T09:00:00+00:00")).toBe("2026-12-01T09:00:00+00:00");
    expect(date("2026-12-01T10:00:00+01:00")).toBe("2026-12-01T10:00:00+01:00");
  });

  test("records split on NUL with a trailing terminator", () => {
    expect(records(Buffer.from(""), 2, "log")).toEqual([]);
    expect(records(Buffer.from("a\0b\0c\0\0"), 2, "log")).toEqual([
      ["a", "b"],
      ["c", ""],
    ]);
    expect(() => records(Buffer.from("a\0b\0c\0"), 2, "log")).toThrow("git log: unexpected output");
  });
});
