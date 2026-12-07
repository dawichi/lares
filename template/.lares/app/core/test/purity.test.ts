import { describe, expect, test } from "bun:test";
import { Glob } from "bun";

// Core must not reach any runtime API (ADR 0007). Biome blocks static imports;
// this test also catches dynamic import() and require() of runtime modules.
const FORBIDDEN =
  /(?:from\s+|import\s*\(\s*|require\s*\(\s*)["'](?:bun(?::[\w/-]+)?|node:[\w/-]+|fs|fs\/promises|path|os|child_process|process|@tauri-apps\/[\w/-]+)["']/;
const FORBIDDEN_GLOBALS = /\b(?:Bun|Deno|process|window|document|__TAURI__)\s*[.[]/;

const srcDir = new URL("../src/", import.meta.url).pathname;

describe("core purity", () => {
  test("core sources import no runtime modules and use no runtime globals", async () => {
    const offenders: string[] = [];
    for await (const file of new Glob("**/*.ts").scan(srcDir)) {
      const text = await Bun.file(srcDir + file).text();
      if (FORBIDDEN.test(text) || FORBIDDEN_GLOBALS.test(text)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });

  test("the forbidden-import pattern detects violations", () => {
    expect(FORBIDDEN.test(`import { readFile } from "node:fs";`)).toBe(true);
    expect(FORBIDDEN.test(`const m = await import("bun");`)).toBe(true);
    expect(FORBIDDEN.test(`import { x } from "./local.ts";`)).toBe(false);
    expect(FORBIDDEN_GLOBALS.test(`Bun.file("x")`)).toBe(true);
  });
});
