import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const SRC = join(import.meta.dir, "../src");

/** The files a module loads when it is evaluated: its static, non-type imports and re-exports (never `import()`). */
function staticImports(file: string): string[] {
  const text = readFileSync(file, "utf8");
  const specifiers: string[] = [];
  for (const m of text.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^;'"]*?\bfrom\s*["']([^"']+)["']/gm))
    specifiers.push(m[1] ?? "");
  for (const m of text.matchAll(/^\s*import\s*["']([^"']+)["']/gm)) specifiers.push(m[1] ?? "");
  return specifiers
    .filter((s) => s.startsWith("."))
    .map((s) => resolve(dirname(file), s))
    .filter((path) => existsSync(path));
}

/** Everything evaluated when `entry` loads, through static imports only. */
function startupModules(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    queue.push(...staticImports(file));
  }
  return seen;
}

test("a normal start never evaluates the self-test: it is reached only through import()", () => {
  const entry = join(SRC, "main.tsx");
  const startup = [...startupModules(entry)].map((path) => relative(SRC, path));
  // A walk that found nothing would pass for the wrong reason.
  expect(startup).toContain("App.tsx");
  expect(startup).toContain("self-test-scope.ts");
  // The scope helper is tiny and shared on purpose; every other self-test module stays out of the entry chunk's reach.
  const bundled = startup.filter((path) => /self-test/.test(path) && path !== "self-test-scope.ts");
  expect(bundled).toEqual([]);
  expect(readFileSync(entry, "utf8")).toContain('import("./self-test.ts")');
});

test("the self-test chunk is only ever loaded by main.tsx", () => {
  // Another static importer would pull the whole chunk (about 140 kB) back into every start.
  const importers: string[] = [];
  for (const name of new Bun.Glob("**/*.{ts,tsx}").scanSync({ cwd: SRC })) {
    const text = readFileSync(join(SRC, name), "utf8");
    if (/\bfrom\s*["']\.{1,2}\/(?:[^"']*\/)?self-test\.ts["']/.test(text)) importers.push(name);
  }
  expect(importers).toEqual([]);
});
