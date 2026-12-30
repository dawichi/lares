/** `lares serve [--build]` (LARES-045): builds the UI if asked, then serves the vault until Ctrl-C. */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { MANIFEST_PATH, parseDashboardConfig, parseDashboardUi, parseYamlMapping } from "@lares/core";
import type { ForegroundRunner } from "../dashboard.ts";
import { currentBuild, INSTALL_GUIDANCE, markBuild, startBuild } from "../dashboard-build.ts";
import { type CommandResult, isVault } from "../doctor.ts";
import { type Asset, startServer } from "./server.ts";
import { settingsDir } from "./settings.ts";
import { AccessError } from "./vault-access.ts";

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
};

/** The built UI as URL path → bytes. Only files with a known type are served. */
export function loadAssets(dist: string): Map<string, Asset> {
  const assets = new Map<string, Asset>();
  const walk = (rel: string) => {
    for (const name of readdirSync(join(dist, rel))) {
      const path = rel === "" ? name : `${rel}/${name}`;
      if (statSync(join(dist, path)).isDirectory()) walk(path);
      else {
        const type = TYPES[extname(name)];
        if (type !== undefined) assets.set(`/${path}`, { body: readFileSync(join(dist, path)), type });
      }
    }
  };
  walk("");
  return assets;
}

export const WEB_MODE_NOTE = `Web mode is a fallback for machines that block the desktop app. The desktop app is safer:
  - any program running on this computer can reach this local address (the token limits what it can read);
  - your browser and its extensions can see the vault data shown in the page.
Use a private window without extensions if you can, and stop the server (Ctrl-C) when you are done.`;

export async function serve(
  options: { readonly vault: string; readonly build: boolean },
  run: ForegroundRunner,
): Promise<CommandResult> {
  const vault = resolve(options.vault);
  if (!isVault(vault)) return { code: 2, out: `Not a Lares vault: ${vault} (no .lares/ folder).` };
  let manifest: Record<string, unknown> | null = null;
  try {
    const parsed = parseYamlMapping(readFileSync(join(vault, MANIFEST_PATH), "utf8"));
    manifest = parsed.ok ? parsed.value : null;
  } catch {
    manifest = null;
  }
  const config = parseDashboardConfig(manifest);
  if (!config.ok) return { code: 2, out: `${MANIFEST_PATH}: ${config.message}` };
  const mode = parseDashboardUi(manifest);
  if (!mode.ok) return { code: 2, out: `${MANIFEST_PATH}: ${mode.message}` };
  if (mode.ui === "none")
    return {
      code: 2,
      out: "dashboard.ui is none; set it to web or desktop in a reviewed change to serve the dashboard.",
    };
  const ui = join(vault, ".lares/app/desktop/ui");
  if (options.build) {
    try {
      startBuild(vault, "web", mode.ui);
    } catch (error) {
      return { code: 2, out: `Could not prepare dashboard build stamp: ${String(error)}` };
    }
    if ((await run(["bun", "run", "build"], ui)) !== 0)
      return {
        code: 1,
        out: `The dashboard UI build (vite build) failed.${mode.ui === undefined ? "" : ` ${INSTALL_GUIDANCE}`}`,
      };
    try {
      if (mode.ui !== undefined) markBuild(vault, "web", true);
    } catch (error) {
      return { code: 2, out: `Could not record dashboard build: ${String(error)}` };
    }
  }
  const dist = join(ui, "dist");
  if (!existsSync(join(dist, "index.html")))
    return { code: 2, out: "The UI is not built yet. Run `lares serve --build`." };
  if (mode.ui !== undefined && !currentBuild(vault, "web"))
    return { code: 2, out: "The dashboard UI build is stale. Run `lares serve --build`." };
  let server: ReturnType<typeof startServer>;
  try {
    server = startServer({
      vault,
      allow: config.allow,
      assets: loadAssets(dist),
      settingsDir: settingsDir(process.env, process.platform),
    });
  } catch (error) {
    return { code: 2, out: error instanceof AccessError ? error.message : String(error) };
  }
  console.log(`${WEB_MODE_NOTE}\n\nOpen this address (it works only while this command runs):\n  ${server.url}\n`);
  await new Promise<void>((done) => {
    process.once("SIGINT", done);
    process.once("SIGTERM", done);
  });
  server.stop();
  return { code: 0, out: "Stopped." };
}
