/**
 * `lares dashboard [--build] [--self-test]` (LARES-040): builds and starts the desktop app.
 *
 * Built from source in the vault (ADR 0002, 0005) with plain tools, no Tauri CLI: `vite build` for the UI,
 * then `cargo build --release --locked`, which embeds the UI (the `custom-protocol` feature is always on).
 * The app gets the vault root and the allow-list from `manifest.yaml` (`dashboard.allow`) at launch.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { MANIFEST_PATH, parseDashboardConfig, parseYamlMapping } from "@lares/core";
import { type CommandResult, isVault } from "./doctor.ts";
import { appLocation, installMacApp } from "./macos-app.ts";

export interface DashboardOptions {
  readonly vault: string;
  readonly build: boolean;
  readonly selfTest: boolean;
  readonly installApp?: boolean;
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
  if (options.installApp && (process.platform !== "darwin" || options.selfTest))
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

  const desktop = join(vault, ".lares/app/desktop");
  if (options.build) {
    const ui = await run(["bun", "run", "build"], join(desktop, "ui"));
    if (ui !== 0) return { code: 1, out: "The dashboard UI build (vite build) failed." };
    const app = await run(dashboardCargoBuild(vault), desktop);
    if (app === null) {
      return { code: 2, out: "cargo could not be run. Install Rust (see the README requirements) and retry." };
    }
    if (app !== 0) return { code: 1, out: "The dashboard build (cargo build) failed." };
  }
  const binary = dashboardBinary(vault);
  if (!existsSync(binary)) return { code: 2, out: "The dashboard is not built yet. Run `lares dashboard --build`." };
  if (process.platform === "darwin" && !options.selfTest) {
    try {
      const current = appLocation(vault);
      if (options.installApp || current.managed) {
        const path = options.installApp || options.build ? await installMacApp(vault, binary, run) : current.path;
        const opened = await run(["/usr/bin/open", path], vault);
        return opened === 0 ? { code: 0, out: `Opened ${path}` } : { code: 2, out: `Could not open ${path}` };
      }
    } catch (error) {
      return { code: 2, out: error instanceof Error ? error.message : "Could not install Lares.app." };
    }
  }
  const code = await run([binary, ...launchArgs(vault, config.allow, options.selfTest)], vault);
  return { code: code ?? 2, out: "" };
}
