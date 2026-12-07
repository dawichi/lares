/**
 * Keeps demo-vault/.lares/ in sync with template/.lares/ (Q-005 outcome).
 *
 * Framework files under template/.lares/ (except app/, which the demo vault runs from the
 * template directly) are copied byte-for-byte into demo-vault/.lares/. The list of synced paths is
 * recorded in demo-vault/.lares/synced-from-template.txt so files removed from the template are
 * also removed from the demo vault. Other files in demo-vault/.lares/ are vault-local (like a
 * real vault's own schemas) and are left alone.
 *
 * Usage: bun scripts/sync-demo-vault.ts          # write
 *        bun scripts/sync-demo-vault.ts --check  # fail if out of sync (used by `bun run check`)
 */
import { chmodSync, statSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Glob } from "bun";

export const TEMPLATE_DIR = "template/.lares";
export const DEMO_DIR = "demo-vault/.lares";
export const LIST_FILE = "synced-from-template.txt";
const EXCLUDED_PREFIXES = ["app/"];

export async function templateFiles(templateDir: string): Promise<string[]> {
  const files: string[] = [];
  for await (const file of new Glob("**/*").scan({ cwd: templateDir, dot: true, onlyFiles: true })) {
    const posix = file.replaceAll("\\", "/");
    if (!EXCLUDED_PREFIXES.some((prefix) => posix.startsWith(prefix))) files.push(posix);
  }
  return files.sort();
}

async function readOrNull(path: string): Promise<string | null> {
  const file = Bun.file(path);
  return (await file.exists()) ? await file.text() : null;
}

/** Git tracks only the executable bit (hook scripts need it). */
function executable(path: string): boolean {
  return (statSync(path).mode & 0o111) !== 0;
}

export interface SyncProblem {
  path: string;
  problem: "missing" | "different" | "mode" | "orphan" | "list-outdated";
}

export async function findProblems(templateDir: string, demoDir: string): Promise<SyncProblem[]> {
  const expected = await templateFiles(templateDir);
  const problems: SyncProblem[] = [];
  for (const path of expected) {
    const demo = await readOrNull(join(demoDir, path));
    if (demo === null) problems.push({ path, problem: "missing" });
    else if (demo !== (await Bun.file(join(templateDir, path)).text())) problems.push({ path, problem: "different" });
    else if (executable(join(demoDir, path)) !== executable(join(templateDir, path)))
      problems.push({ path, problem: "mode" });
  }
  const listed = ((await readOrNull(join(demoDir, LIST_FILE))) ?? "").split("\n").filter(Boolean);
  for (const path of listed) {
    if (!expected.includes(path) && (await readOrNull(join(demoDir, path))) !== null) {
      problems.push({ path, problem: "orphan" });
    }
  }
  if (listed.join("\n") !== expected.join("\n")) problems.push({ path: LIST_FILE, problem: "list-outdated" });
  return problems;
}

export async function sync(templateDir: string, demoDir: string): Promise<void> {
  const expected = await templateFiles(templateDir);
  const listed = ((await readOrNull(join(demoDir, LIST_FILE))) ?? "").split("\n").filter(Boolean);
  for (const path of listed) if (!expected.includes(path)) await rm(join(demoDir, path), { force: true });
  for (const path of expected) {
    await mkdir(dirname(join(demoDir, path)), { recursive: true });
    await Bun.write(join(demoDir, path), Bun.file(join(templateDir, path)));
    chmodSync(join(demoDir, path), statSync(join(templateDir, path)).mode & 0o777);
  }
  await Bun.write(join(demoDir, LIST_FILE), `${expected.join("\n")}\n`);
}

if (import.meta.main) {
  if (Bun.argv.includes("--check")) {
    const problems = await findProblems(TEMPLATE_DIR, DEMO_DIR);
    if (problems.length > 0) {
      console.error("demo-vault/.lares is out of sync with template/.lares. Run: bun run sync:demo");
      for (const p of problems) console.error(`  ${p.problem}: ${p.path}`);
      process.exit(1);
    }
    console.log("Demo vault in sync with template.");
  } else {
    await sync(TEMPLATE_DIR, DEMO_DIR);
    console.log(`Synced ${TEMPLATE_DIR} → ${DEMO_DIR}.`);
  }
}
