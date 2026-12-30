/**
 * `lares dashboard [--build] [--self-test]` (LARES-040): builds and starts the desktop app.
 *
 * Built from source in the vault (ADR 0002, 0005) with plain tools, no Tauri CLI: `vite build` for the UI,
 * then `cargo build --release --locked`, which embeds the UI (the `custom-protocol` feature is always on).
 * The app gets the vault root and the allow-list from `manifest.yaml` (`dashboard.allow`) at launch. On macOS the
 * installed app is named by `dashboard.app_name` (default "Lares"); the executable, icon and identifier stay fixed.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { appDisplayName, MANIFEST_PATH, parseDashboardConfig, parseDashboardUi, parseYamlMapping } from "@lares/core";
import { currentBuild, INSTALL_GUIDANCE, markBuild, startBuild } from "./dashboard-build.ts";
import { type CommandResult, isVault } from "./doctor.ts";
import { appLocation, bundleName, installedAppCurrent, installMacApp } from "./macos-app.ts";

export interface DashboardOptions {
  readonly vault: string;
  readonly build: boolean;
  readonly selfTest: boolean;
  readonly installApp?: boolean;
  /** The home folder that holds `Applications/`, and the platform. Both are injected by tests. */
  readonly home?: string;
  readonly platform?: string;
}

/** Runs a command in the foreground with inherited output; the exit code, or null when it can't start. */
export type ForegroundRunner = (cmd: readonly string[], cwd: string) => Promise<number | null>;

export const foreground: ForegroundRunner = async (cmd, cwd) => {
  try {
    return await Bun.spawn([...cmd], { cwd, stdin: "inherit", stdout: "inherit", stderr: "inherit" }).exited;
  } catch {
    return null;
  }
};

/**
 * Where a vault's dashboard is built. Always passed to cargo as `--target-dir`, so a CARGO_TARGET_DIR set in the
 * environment (or in a Cargo config) can't move the binary somewhere `lares dashboard` and upgrades don't look.
 */
export function dashboardTargetDir(vault: string): string {
  return join(vault, ".lares/app/desktop/target");
}

export function dashboardBinary(vault: string, platform: string = process.platform): string {
  return join(dashboardTargetDir(vault), "release", platform === "win32" ? "lares-dashboard.exe" : "lares-dashboard");
}

/** The cargo command that builds a vault's dashboard (run in `.lares/app/desktop`). */
export function dashboardCargoBuild(vault: string): string[] {
  return [
    "cargo",
    "build",
    "--release",
    "--locked",
    "--target-dir",
    dashboardTargetDir(vault),
    "-p",
    "lares-dashboard",
  ];
}

/** The launch arguments: the vault and its allow-list. */
export function launchArgs(vault: string, allow: readonly string[], selfTest: boolean): string[] {
  return ["--vault", vault, ...allow.flatMap((a) => ["--allow", a]), ...(selfTest ? ["--self-test"] : [])];
}

export async function dashboard(options: DashboardOptions, run: ForegroundRunner = foreground): Promise<CommandResult> {
  const platform = options.platform ?? process.platform;
  const home = options.home ?? homedir();
  if (options.installApp && (platform !== "darwin" || options.selfTest))
    return { code: 2, out: "--install-app is for macOS desktop launches only." };
  const vault = resolve(options.vault);
  if (!isVault(vault)) return { code: 2, out: `Not a Lares vault: ${vault} (no .lares/ folder).` };
  let manifest: Record<string, unknown> | null = null;
  try {
    const parsed = parseYamlMapping(readFileSync(join(vault, MANIFEST_PATH), "utf8"));
    if (!parsed.ok) return { code: 2, out: "Invalid dashboard manifest." };
    manifest = parsed.value;
  } catch {
    return { code: 2, out: "Could not read the dashboard manifest." };
  }
  const config = parseDashboardConfig(manifest);
  if (!config.ok) return { code: 2, out: `${MANIFEST_PATH}: ${config.message}` };

  const mode = parseDashboardUi(manifest);
  if (!mode.ok) return { code: 2, out: `${MANIFEST_PATH}: ${mode.message}` };
  if (mode.ui === "none" || mode.ui === "web")
    return {
      code: 2,
      out: `dashboard.ui is ${mode.ui}; set it to desktop in a reviewed change to use the desktop dashboard.`,
    };
  const desktop = join(vault, ".lares/app/desktop");
  if (options.build) {
    try {
      startBuild(vault, "desktop", mode.ui);
      startBuild(vault, "web", mode.ui);
    } catch (error) {
      return { code: 2, out: `Could not prepare dashboard build stamps: ${String(error)}` };
    }
    const ui = await run(["bun", "run", "build"], join(desktop, "ui"));
    if (ui !== 0)
      return {
        code: 1,
        out: `The dashboard UI build (vite build) failed.${mode.ui === undefined ? "" : ` ${INSTALL_GUIDANCE}`}`,
      };
    try {
      if (mode.ui !== undefined) markBuild(vault, "web", true);
    } catch (error) {
      return { code: 2, out: `Could not record dashboard build: ${String(error)}` };
    }
    const app = await run(dashboardCargoBuild(vault), desktop);
    if (app === null) {
      return { code: 2, out: "cargo could not be run. Install Rust (see the README requirements) and retry." };
    }
    if (app !== 0) return { code: 1, out: "The dashboard build (cargo build) failed." };
    try {
      if (mode.ui !== undefined) markBuild(vault, "desktop", true);
    } catch (error) {
      return { code: 2, out: `Could not record dashboard build: ${String(error)}` };
    }
  }
  const binary = dashboardBinary(vault);
  if (!existsSync(binary)) return { code: 2, out: "The dashboard is not built yet. Run `lares dashboard --build`." };
  if (mode.ui !== undefined && !currentBuild(vault, "desktop"))
    return { code: 2, out: "The desktop dashboard build is stale. Run `lares dashboard --build`." };
  if (platform === "darwin" && !options.selfTest) {
    try {
      const name = bundleName(appDisplayName(manifest));
      const current = appLocation(vault, home, name);
      if (options.installApp || current.managed) {
        const matches =
          current.installed !== undefined &&
          mode.ui !== undefined &&
          (await installedAppCurrent(current.installed, binary, run));
        const reinstall = options.installApp || options.build || (mode.ui !== undefined && !matches);
        // Without a reinstall the app keeps the name it was installed under, even if the manifest changed since.
        const path = reinstall
          ? await installMacApp(vault, binary, run, home, name)
          : (current.installed ?? current.path);
        const opened = await run(["/usr/bin/open", path], vault);
        if (opened !== 0) return { code: 2, out: `Could not open ${path}` };
        const stale = !reinstall && path !== current.path;
        return {
          code: 0,
          out: stale
            ? `Opened ${path}\nThe manifest names this app "${name}". Run \`lares dashboard --install-app\` to rename it.`
            : `Opened ${path}`,
        };
      }
    } catch (error) {
      return { code: 2, out: error instanceof Error ? error.message : "Could not install Lares.app." };
    }
  }
  const name = appDisplayName(manifest);
  const code = await run(
    [binary, ...launchArgs(vault, config.allow, options.selfTest), ...(name === "Lares" ? [] : ["--title", name])],
    vault,
  );
  return { code: code ?? 2, out: "" };
}
