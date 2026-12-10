import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { Glob } from "bun";

// Core must not reach any runtime API (ADR 0007). Biome blocks static imports;
// this test also catches dynamic import() and require() of runtime modules.
const FORBIDDEN =
  /(?:from\s+|import\s*\(\s*|require\s*\(\s*)["'](?:bun(?::[\w/-]+)?|node:[\w/-]+|fs|fs\/promises|path|os|child_process|process|@tauri-apps\/[\w/-]+)["']/;
const FORBIDDEN_GLOBALS = /\b(?:Bun|Deno|process|window|document|__TAURI__)\s*[.[]/;
/** Core never reads the wall clock (TEST-003): dates are passed in. Date.UTC arithmetic is fine. */
const WALL_CLOCK = /\bDate\.now\s*\(|\bnew\s+Date\s*\(\s*\)|\bperformance\.now\s*\(/;

/** Removes comments so prose such as "schema document." is not mistaken for code. */
const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/.*$/gm, "$1");

const srcDir = fileURLToPath(new URL("../src/", import.meta.url));

describe("core purity", () => {
  test("core sources import no runtime modules and use no runtime globals", async () => {
    const offenders: string[] = [];
    for await (const file of new Glob("**/*.ts").scan(srcDir)) {
      const text = stripComments(await Bun.file(srcDir + file).text());
      if (FORBIDDEN.test(text) || FORBIDDEN_GLOBALS.test(text) || WALL_CLOCK.test(text)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });

  test("the forbidden-import pattern detects violations", () => {
    expect(FORBIDDEN.test(`import { readFile } from "node:fs";`)).toBe(true);
    expect(FORBIDDEN.test(`const m = await import("bun");`)).toBe(true);
    expect(FORBIDDEN.test(`import { x } from "./local.ts";`)).toBe(false);
    expect(FORBIDDEN_GLOBALS.test(`Bun.file("x")`)).toBe(true);
    expect(WALL_CLOCK.test("const t = Date.now();")).toBe(true);
    expect(WALL_CLOCK.test("const d = new Date();")).toBe(true);
    expect(WALL_CLOCK.test("Date.UTC(2026, 0, 1)")).toBe(false);
  });
});
