import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { Glob } from "bun";
import { checkVault } from "../src/validate.ts";
import { type VaultPath, vaultPath } from "../src/vault-path.ts";

const REPO = new URL("../../../../../", import.meta.url).pathname;
const FIXTURES = join(REPO, "fixtures");

async function readTree(dir: string, into: Map<VaultPath, string>, skip = new Set<string>()): Promise<void> {
  for await (const file of new Glob("**/*").scan({ cwd: dir, dot: true, onlyFiles: true })) {
    const rel = relative(dir, join(dir, file)).replaceAll("\\", "/");
    if (skip.has(rel)) continue;
    into.set(vaultPath(rel), await Bun.file(join(dir, file)).text());
  }
}

/** template schemas → fixtures/base → case overlay (see fixtures/README.md). */
async function composeFixture(kind: string, name: string): Promise<Map<VaultPath, string>> {
  const files = new Map<VaultPath, string>();
  const schemas = new Map<VaultPath, string>();
  await readTree(join(REPO, "template/.lares/schemas"), schemas);
  for (const [path, text] of schemas) files.set(vaultPath(`.lares/schemas/${path}`), text);
  await readTree(join(FIXTURES, "base"), files);
  await readTree(join(FIXTURES, kind, name), files, new Set(["expected.json"]));
  return files;
}

interface Expected {
  issues: { code: string; path: string; line?: number }[];
}

for (const kind of ["invalid", "valid"]) {
  describe(`fixtures/${kind}`, async () => {
    for (const name of await readdir(join(FIXTURES, kind))) {
      test(name, async () => {
        const expected = (await Bun.file(join(FIXTURES, kind, name, "expected.json")).json()) as Expected;
        const { issues } = checkVault(await composeFixture(kind, name));
        const errors = issues.filter((i) => i.severity === "error");
        const actual = new Set(errors.map((i) => `${i.code} ${i.path}`));
        expect([...actual].sort()).toEqual([...new Set(expected.issues.map((i) => `${i.code} ${i.path}`))].sort());
        for (const want of expected.issues) {
          if (want.line === undefined) continue;
          const lines = errors.filter((i) => i.code === want.code && i.path === want.path).map((i) => i.line);
          expect(lines).toContain(want.line);
          expect(new Set(lines)).toEqual(new Set([want.line]));
        }
      });
    }
  });
}

test("the demo vault is clean", async () => {
  const files = new Map<VaultPath, string>();
  await readTree(join(REPO, "demo-vault"), files);
  expect(checkVault(files).issues).toEqual([]);
});
