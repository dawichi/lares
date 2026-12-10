/** Upstream-only test helpers: fixture composition and temporary vaults (not shipped to vaults). */
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Glob } from "bun";
import { type VaultPath, vaultPath } from "../template/.lares/app/core/src/index.ts";

export const REPO = fileURLToPath(new URL("../", import.meta.url));
export const FIXTURES = join(REPO, "fixtures");
export const DEMO_VAULT = join(REPO, "demo-vault");

export interface ExpectedIssues {
  description: string;
  issues: { code: string; path: string; line?: number }[];
}

export async function readTree(
  dir: string,
  into: Map<VaultPath, string> = new Map(),
  skip = new Set<string>(),
): Promise<Map<VaultPath, string>> {
  for await (const file of new Glob("**/*").scan({ cwd: dir, dot: true, onlyFiles: true })) {
    const rel = file.replaceAll("\\", "/");
    if (!skip.has(rel)) into.set(vaultPath(rel), await Bun.file(join(dir, file)).text());
  }
  return into;
}

/** template schemas → fixtures/base → case overlay (see fixtures/README.md). */
export async function composeFixture(kind: string, name: string): Promise<Map<VaultPath, string>> {
  const files = new Map<VaultPath, string>();
  for (const [path, text] of await readTree(join(REPO, "template/.lares/schemas")))
    files.set(vaultPath(`.lares/schemas/${path}`), text);
  await readTree(join(FIXTURES, "base"), files);
  await readTree(join(FIXTURES, kind, name), files, new Set(["expected.json"]));
  return files;
}

export async function readExpected(kind: string, name: string): Promise<ExpectedIssues> {
  return (await Bun.file(join(FIXTURES, kind, name, "expected.json")).json()) as ExpectedIssues;
}

/** Writes files into a fresh temporary directory; returns its path and a cleanup function. */
export async function writeTempVault(
  files: ReadonlyMap<string, string>,
): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), "lares-vault-"));
  for (const [path, text] of files) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await Bun.write(join(dir, path), text);
  }
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}
