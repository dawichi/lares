/**
 * The desktop self-test (LARES-040, LARES-043): the built app's `--self-test` on a Git copy of the demo vault
 * (./selftest-vault.ts), so every view, the Changes view included, has data. Exit 0 when every check passes.
 *
 * Usage: LARES_DASHBOARD_BIN=<built lares-dashboard> bun scripts/selftest-desktop.ts
 * Isolation: the app runs with a temporary HOME (incognito, so it keeps nothing); both folders are deleted.
 */
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { selfTestVault } from "./selftest-vault.ts";

const BIN = process.env["LARES_DASHBOARD_BIN"];
if (BIN === undefined) {
  console.error("Set LARES_DASHBOARD_BIN to a built lares-dashboard (see docs/architecture/dashboard.md).");
  process.exit(2);
}
const vault = selfTestVault();
const home = realpathSync(mkdtempSync(join(tmpdir(), "lares-selftest-home-")));
let code = 1;
try {
  const app = Bun.spawn([BIN, "--vault", vault.dir, "--allow", ".", "--self-test"], {
    env: { ...process.env, HOME: home, CFFIXED_USER_HOME: home },
    stdout: "pipe",
    stderr: "inherit",
  });
  const out = await new Response(app.stdout).text();
  code = await app.exited;
  const checks = JSON.parse(out.slice(out.indexOf("["))) as { name: string; ok: boolean; detail: string }[];
  for (const c of checks) console.log(`${c.ok ? "✓" : "✗"} ${c.name}: ${c.detail.slice(0, 200)}`);
  const failed = checks.filter((c) => !c.ok).length;
  console.log(`\nDesktop self-test: ${checks.length - failed}/${checks.length} passed.`);
  if (failed > 0) code = 1;
} catch (error) {
  console.error(`Desktop self-test failed: ${error instanceof Error ? error.message : String(error)}`);
  code = 1;
} finally {
  vault.cleanup();
  rmSync(home, { recursive: true, force: true });
}
process.exit(code);
