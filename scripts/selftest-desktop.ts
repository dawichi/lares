/**
 * The desktop self-test (LARES-040, LARES-043, LARES-067): the built app's `--self-test`, twice:
 *   1. on a Git copy of the demo vault (./selftest-vault.ts), so every view, the Changes view included, has data
 *      and the full walkthrough runs;
 *   2. on a fresh vault, as /setup leaves it (no modules, no data), where the app runs the checks every vault
 *      passes. This pass used to time out: the walkthrough only fits the demo vault.
 * Exit 0 when every check of both passes passes.
 *
 * Usage: LARES_DASHBOARD_BIN=<built lares-dashboard> bun scripts/selftest-desktop.ts
 * Isolation: the app runs with a temporary HOME (incognito, so it keeps nothing); all folders are deleted.
 */
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freshTestVault, selfTestVault } from "./selftest-vault.ts";

const BIN = process.env["LARES_DASHBOARD_BIN"];
if (BIN === undefined) {
  console.error("Set LARES_DASHBOARD_BIN to a built lares-dashboard (see docs/architecture/dashboard.md).");
  process.exit(2);
}
const dashboard = BIN;

async function pass(label: string, make: () => { dir: string; cleanup: () => void }): Promise<boolean> {
  const vault = make();
  const home = realpathSync(mkdtempSync(join(tmpdir(), "lares-selftest-home-")));
  const started = performance.now();
  try {
    const app = Bun.spawn([dashboard, "--vault", vault.dir, "--allow", ".", "--self-test"], {
      env: { ...process.env, HOME: home, CFFIXED_USER_HOME: home },
      stdout: "pipe",
      stderr: "inherit",
    });
    const out = await new Response(app.stdout).text();
    const code = await app.exited;
    const start = out.indexOf("[");
    if (start < 0) {
      console.log(`✗ ${label}: the app reported nothing (exit ${code})`);
      return false;
    }
    const checks = JSON.parse(out.slice(start)) as { name: string; ok: boolean; detail: string }[];
    for (const c of checks) console.log(`${c.ok ? "✓" : "✗"} ${c.name}: ${c.detail.slice(0, 200)}`);
    const failed = checks.filter((c) => !c.ok).length;
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    console.log(`\nDesktop self-test, ${label}: ${checks.length - failed}/${checks.length} passed in ${seconds} s.\n`);
    return code === 0 && failed === 0;
  } catch (error) {
    console.error(`Desktop self-test, ${label}, failed: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  } finally {
    vault.cleanup();
    rmSync(home, { recursive: true, force: true });
  }
}

const demo = await pass("demo vault", selfTestVault);
const fresh = await pass("fresh vault", freshTestVault);
process.exit(demo && fresh ? 0 : 1);
