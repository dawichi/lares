/**
 * The web-mode self-test (LARES-042/045): `lares serve` on a Git copy of the demo vault (./selftest-vault.ts),
 * opened in the dashboard's `--web-self-test` window (a real browser engine with no IPC). The page runs the same
 * self-test as the desktop app, in web mode, and reports through the token-protected API. Exit 0 when every
 * check passes.
 *
 * Usage: LARES_DASHBOARD_BIN=<built lares-dashboard> bun scripts/selftest-web.ts
 * Isolation: the window runs with a temporary HOME (incognito, so it keeps nothing), deleted at the end.
 */
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadAssets } from "../template/.lares/app/cli/src/serve/command.ts";
import { startServer } from "../template/.lares/app/cli/src/serve/server.ts";
import { selfTestVault } from "./selftest-vault.ts";

const REPO = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const BIN = process.env["LARES_DASHBOARD_BIN"];
if (BIN === undefined) {
  console.error("Set LARES_DASHBOARD_BIN to a built lares-dashboard (see docs/architecture/dashboard.md).");
  process.exit(2);
}

const vault = selfTestVault();
// Everything that can throw runs inside the `try`, so a failed start also removes the temporary folders.
let home: string | undefined;
let server: ReturnType<typeof startServer> | undefined;
let browser: ReturnType<typeof Bun.spawn> | undefined;
let timeout: ReturnType<typeof setTimeout> | undefined;
let code = 1;
try {
  home = realpathSync(mkdtempSync(join(tmpdir(), "lares-websafe-")));
  server = startServer({
    vault: vault.dir,
    allow: ["."],
    assets: loadAssets(process.env["LARES_UI_DIST"] ?? join(REPO, "template/.lares/app/desktop/ui/dist")),
    selfTest: true,
    // The dashboard's settings file goes to the temporary HOME, never the real config folder.
    settingsDir: join(home, "settings"),
  });
  browser = Bun.spawn([BIN, "--web-self-test", server.url], {
    env: { ...process.env, HOME: home, CFFIXED_USER_HOME: home },
    stdout: "ignore",
    stderr: "inherit",
  });
  const checks = await Promise.race([
    server.report,
    // The window stays open after it reports, so an exit normally means no report is coming. One sent just
    // before the exit may still be arriving, so it gets a second to win the race.
    browser.exited.then(async (exit): Promise<never> => {
      await Bun.sleep(1000);
      throw new Error(`the dashboard exited (code ${exit}) before reporting`);
    }),
    new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new Error("no report within 120 s")), 120_000);
    }),
  ]);
  for (const c of checks) console.log(`${c.ok ? "✓" : "✗"} ${c.name}: ${c.detail.slice(0, 200)}`);
  const failed = checks.filter((c) => !c.ok).length;
  console.log(`\nWeb-mode self-test: ${checks.length - failed}/${checks.length} passed.`);
  code = failed === 0 && checks.length > 0 ? 0 : 1;
} catch (error) {
  console.error(`Web-mode self-test failed: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  clearTimeout(timeout);
  browser?.kill();
  await browser?.exited;
  server?.stop();
  if (home !== undefined) rmSync(home, { recursive: true, force: true });
  vault.cleanup();
}
process.exit(code);
