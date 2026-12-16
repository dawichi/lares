/**
 * Safety probes for `lares doctor` (LARES-010). The rules live in core (`safety/`); this edge only
 * collects probe output: git, marker files, mounts and the platform's encryption tool.
 * Rules and limits: docs/security/platform-checks.md (Q-013).
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  ancestors,
  changedSources,
  classifyFde,
  classifyOsSupport,
  classifySyncedLocation,
  type FdeProbe,
  fdeFinding,
  isWithin,
  NEXTCLOUD_JOURNAL,
  type OsProbe,
  osSupportFinding,
  type Platform,
  parseFindmnt,
  type SafetyFinding,
  SYNC_MARKERS,
  safetyFinding,
} from "@lares/core";
import { integrityFindings } from "./lock.ts";
import type { Runner } from "./process.ts";
import { workspaceProblems } from "./workspaces.ts";

export const HOOKS_PATH = ".lares/hooks";
export const REQUIRED_HOOKS = ["pre-commit", "pre-push"] as const;

export interface SafetyContext {
  /** Absolute vault path. */
  readonly vault: string;
  readonly platform: Platform;
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly bunVersion: string;
  /** `bun:` from manifest.yaml, or null when the manifest is missing or invalid. */
  readonly manifestBun: string | null;
  readonly run: Runner;
  /** Today (YYYY-MM-DD), for the OS support check. */
  readonly today: string;
}

export function hostPlatform(): Platform {
  return process.platform === "win32" ? "win32" : process.platform === "darwin" ? "darwin" : "linux";
}

export function defaultSafetyContext(vault: string, manifestBun: string | null, run: Runner): SafetyContext {
  return {
    vault,
    platform: hostPlatform(),
    home: homedir(),
    env: process.env,
    bunVersion: Bun.version,
    manifestBun,
    run,
    today: new Date().toISOString().slice(0, 10),
  };
}

function realpath(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

async function git(ctx: SafetyContext, args: readonly string[]) {
  return ctx.run(["git", "-c", "core.quotePath=false", ...args], { cwd: ctx.vault });
}

/** Git checks: repository root, remotes, hooks, immutable sources. */
async function gitFindings(ctx: SafetyContext): Promise<SafetyFinding[]> {
  const top = await git(ctx, ["rev-parse", "--show-toplevel"]);
  if (top === null) return [safetyFinding("safety.git-unavailable", "git could not be run. Install Git and retry.")];
  if (top.code !== 0) {
    return [safetyFinding("safety.not-git-root", "The vault is not a Git repository. Run /setup or `git init`.")];
  }
  const root = top.stdout.trim();
  if (realpath(root) !== realpath(ctx.vault)) {
    return [
      safetyFinding(
        "safety.not-git-root",
        `The vault is a folder inside another Git repository (${root}). A vault must be its own repository.`,
      ),
    ];
  }

  const findings: SafetyFinding[] = [];
  for (const problem of workspaceProblems(ctx.vault)) findings.push(safetyFinding("safety.workspace", problem));
  const remotes = await git(ctx, ["config", "--local", "--get-regexp", "^remote\\."]);
  if (remotes !== null && remotes.code === 0 && remotes.stdout.trim() !== "") {
    const names = [
      ...new Set(remotes.stdout.split("\n").flatMap((l) => /^remote\.(.+)\.[^.\s]+\s/.exec(l)?.[1] ?? [])),
    ];
    findings.push(
      safetyFinding(
        "safety.git-remote",
        `The vault has a Git remote (${names.join(", ")}). Remove it with \`git remote remove <name>\`: a vault is never pushed.`,
      ),
    );
  }

  const hooksPath = (await git(ctx, ["config", "--get", "core.hooksPath"]))?.stdout.trim() ?? "";
  const hooksOk = hooksPath === HOOKS_PATH || realpath(hooksPath) === realpath(join(ctx.vault, HOOKS_PATH));
  const missing = REQUIRED_HOOKS.filter((hook) => {
    const file = join(ctx.vault, HOOKS_PATH, hook);
    if (!existsSync(file)) return true;
    return ctx.platform !== "win32" && (statSync(file).mode & 0o111) === 0;
  });
  if (!hooksOk || missing.length > 0) {
    const why = !hooksOk
      ? `core.hooksPath is ${hooksPath === "" ? "not set" : `"${hooksPath}"`}`
      : `missing or not executable: ${missing.join(", ")}`;
    findings.push(
      safetyFinding("safety.hooks-not-installed", `Git hooks are not installed (${why}). Run \`lares hooks install\`.`),
    );
  }

  const head = await git(ctx, ["rev-parse", "--verify", "-q", "HEAD"]);
  if (head?.code === 0) {
    const history = await git(ctx, [
      "log",
      "--no-renames",
      "--name-status",
      "--format=",
      "-z",
      "HEAD",
      "--",
      "sources",
    ]);
    const worktree = await git(ctx, ["diff", "--no-renames", "--name-status", "-z", "HEAD", "--", "sources"]);
    const staged = await git(ctx, ["diff", "--cached", "--no-renames", "--name-status", "-z", "HEAD", "--", "sources"]);
    const outputs = [history, worktree, staged].map((r) => r?.stdout ?? "").join("\0");
    for (const path of changedSources(outputs)) {
      findings.push(
        safetyFinding(
          "safety.source-modified",
          "A committed source was modified, deleted or renamed. Sources are immutable: restore it from Git history.",
          path,
        ),
      );
    }
  }
  return findings;
}

function markerProbe(vault: string, platform: Platform): Record<string, string[]> {
  const markers: Record<string, string[]> = {};
  for (const dir of ancestors(vault, platform)) {
    const found: string[] = SYNC_MARKERS.filter((marker) => existsSync(join(dir, marker)));
    try {
      found.push(...readdirSync(dir).filter((entry) => NEXTCLOUD_JOURNAL.test(entry)));
    } catch {
      // unreadable directory: markers there can't be checked
    }
    if (found.length > 0) markers[dir] = found;
  }
  return markers;
}

function readText(path: string): string | null {
  try {
    return existsSync(path) ? readFileSync(path, "utf8") : null;
  } catch {
    return null;
  }
}

function iCloudRoot(home: string): readonly string[] | "unreadable" | null {
  const root = join(home, "Library/Mobile Documents/com~apple~CloudDocs");
  if (!existsSync(root)) return null;
  try {
    return readdirSync(root);
  } catch {
    return "unreadable";
  }
}

/** Finder's iCloud Desktop & Documents flags; a flag that can't be read is null. */
async function finderICloud(ctx: SafetyContext): Promise<{ Desktop: boolean | null; Documents: boolean | null }> {
  const read = async (key: string) => {
    const out = await ctx.run(["defaults", "read", "com.apple.finder", key]);
    const value = out?.code === 0 ? out.stdout.trim() : "";
    return value === "1" ? true : value === "0" ? false : null;
  };
  return { Desktop: await read("FXICloudDriveDesktop"), Documents: await read("FXICloudDriveDocuments") };
}

async function linuxMount(ctx: SafetyContext, vault: string) {
  const out = await ctx.run(["findmnt", "-n", "-r", "-o", "SOURCE,FSTYPE,TARGET", "-T", vault]);
  return out?.code === 0 ? out.stdout : null;
}

async function windowsProbe(ctx: SafetyContext, script: string): Promise<string | null> {
  const out = await ctx.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script]);
  return out?.code === 0 ? out.stdout : null;
}

async function syncFinding(ctx: SafetyContext, vault: string, findmnt: string | null): Promise<SafetyFinding | null> {
  const { platform, home } = ctx;
  const inDesktopOrDocuments =
    platform === "darwin" && ["Desktop", "Documents"].some((d) => isWithin(vault, join(home, d), platform));
  const drive = /^[A-Za-z]:/.exec(vault)?.[0]?.charAt(0);
  const dropboxInfo =
    platform === "win32"
      ? (readText(join(ctx.env["APPDATA"] ?? "", "Dropbox/info.json")) ??
        readText(join(ctx.env["LOCALAPPDATA"] ?? "", "Dropbox/info.json")))
      : readText(join(home, ".dropbox/info.json"));
  const mount = platform === "linux" ? parseFindmnt(findmnt) : null;
  const env: Record<string, string> = {};
  for (const name of ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"]) {
    const value = ctx.env[name];
    if (value !== undefined) env[name] = value;
  }
  return classifySyncedLocation({
    platform,
    home,
    vault,
    env,
    markers: markerProbe(vault, platform),
    dropboxInfo,
    // Read only when needed: reading iCloud Drive can trigger a macOS privacy prompt.
    iCloudRoot: inDesktopOrDocuments ? iCloudRoot(home) : null,
    finderICloud: inDesktopOrDocuments ? await finderICloud(ctx) : null,
    mount: mount === null ? null : { fstype: mount.fstype, target: mount.target },
    volumeLabel:
      platform === "win32" && drive !== undefined
        ? await windowsProbe(ctx, `(Get-Volume -DriveLetter ${drive}).FileSystemLabel`)
        : null,
  });
}

async function fdeProbe(ctx: SafetyContext, vault: string, findmnt: string | null): Promise<FdeProbe> {
  switch (ctx.platform) {
    case "darwin": {
      const out = await ctx.run(["fdesetup", "status"]);
      return { platform: "darwin", fdesetup: out?.code === 0 ? out.stdout : null };
    }
    case "win32": {
      const drive = /^[A-Za-z]:/.exec(vault)?.[0] ?? "C:";
      return {
        platform: "win32",
        bitlocker: await windowsProbe(
          ctx,
          `(New-Object -ComObject Shell.Application).NameSpace('${drive}').Self.ExtendedProperty('System.Volume.BitLockerProtection')`,
        ),
      };
    }
    case "linux": {
      const mount = parseFindmnt(findmnt);
      if (mount === null) return { platform: "linux", findmnt };
      if (mount.fstype === "zfs") {
        const out = await ctx.run(["zfs", "get", "-H", "-o", "value", "encryption", mount.source]);
        return { platform: "linux", findmnt, zfs: out?.code === 0 ? out.stdout : null };
      }
      if (!mount.source.startsWith("/dev/")) return { platform: "linux", findmnt };
      const out = await ctx.run(["lsblk", "-s", "-n", "-r", "-o", "NAME,TYPE", mount.source]);
      return { platform: "linux", findmnt, lsblk: out?.code === 0 ? out.stdout : null };
    }
  }
}

async function osProbe(ctx: SafetyContext): Promise<OsProbe> {
  switch (ctx.platform) {
    case "darwin": {
      const out = await ctx.run(["sw_vers", "-productVersion"]);
      return { platform: "darwin", productVersion: out?.code === 0 ? out.stdout : null };
    }
    case "linux":
      return { platform: "linux", osRelease: readText("/etc/os-release") ?? readText("/usr/lib/os-release") };
    case "win32": {
      const out = await windowsProbe(
        ctx,
        "$k = Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion'; \"$($k.CurrentBuild) $($k.EditionID)\"",
      );
      const [build, edition] = out?.trim().split(" ") ?? [];
      const n = Number(build);
      return { platform: "win32", build: Number.isInteger(n) && n > 0 ? n : null, edition: edition ?? null };
    }
  }
}

/**
 * Synced-folder and FDE findings for a location (used by /setup before the vault exists: pass the folder
 * that will contain it). Nothing is written.
 */
export async function locationFindings(ctx: SafetyContext, path: string): Promise<SafetyFinding[]> {
  const location = realpath(path);
  const findmnt = ctx.platform === "linux" ? await linuxMount(ctx, location) : null;
  const findings: SafetyFinding[] = [];
  const sync = await syncFinding(ctx, location, findmnt);
  if (sync !== null) findings.push(sync);
  const fde = fdeFinding(classifyFde(await fdeProbe(ctx, location, findmnt)));
  if (fde !== null) findings.push(fde);
  return findings;
}

/** Runs every safety check. Never throws; probes that can't run give warnings, never a pass. */
export async function checkSafety(ctx: SafetyContext): Promise<SafetyFinding[]> {
  const vault = realpath(ctx.vault);
  const findmnt = ctx.platform === "linux" ? await linuxMount(ctx, vault) : null;
  const findings = await gitFindings(ctx);
  findings.push(...integrityFindings(ctx.vault));
  if (ctx.manifestBun !== null && ctx.manifestBun !== ctx.bunVersion) {
    findings.push(
      safetyFinding(
        "safety.bun-version",
        `Bun ${ctx.bunVersion} is running, but manifest.yaml pins ${ctx.manifestBun}. Install Bun ${ctx.manifestBun}.`,
      ),
    );
  }
  const sync = await syncFinding(ctx, vault, findmnt);
  if (sync !== null) findings.push(sync);
  const fde = fdeFinding(classifyFde(await fdeProbe(ctx, vault, findmnt)));
  if (fde !== null) findings.push(fde);
  const os = osSupportFinding(classifyOsSupport(await osProbe(ctx), ctx.today));
  if (os !== null) findings.push(os);
  return findings;
}
