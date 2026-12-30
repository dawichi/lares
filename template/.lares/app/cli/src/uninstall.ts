/** Read-only inventory for an explicitly selected vault. No removal operation is provided. */
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { hashFile, isLockable, LOCK_PATH, parseLock } from "@lares/core";
import type { CommandResult } from "./doctor.ts";
import { sha256 } from "./lock.ts";

export const UNINSTALL_USAGE = `Usage: lares uninstall --plan --vault <absolute-path> --mode app|detach|demo [--json]
Read-only inventory only; no changes are made and no execution is available.`;

type Mode = "app" | "detach" | "demo";
type Options = { vault: string; mode: Mode; json: boolean };

export function parseUninstall(argv: readonly string[]): Options | { error: string } {
  let vault: string | undefined;
  let mode: Mode | undefined;
  let plan = false;
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--plan" && !plan) plan = true;
    else if (arg === "--json" && !json) json = true;
    else if (arg === "--vault" && vault === undefined) vault = argv[++i];
    else if (arg === "--mode" && mode === undefined) {
      const value = argv[++i];
      if (value !== "app" && value !== "detach" && value !== "demo")
        return { error: "--mode needs app, detach or demo" };
      mode = value;
    } else return { error: "Unexpected uninstall argument." };
  }
  if (!plan || !vault || !isAbsolute(vault) || !mode)
    return { error: "--plan, an absolute --vault and --mode are required" };
  return { vault, mode, json };
}

// Check each component below a trusted root without traversing symlinks.
function regular(root: string, parts: readonly string[], directory = false): boolean {
  try {
    let path = root;
    for (let i = 0; i < parts.length; i++) {
      path = join(path, parts[i] as string);
      const stat = lstatSync(path);
      if (i < parts.length - 1 || directory) {
        if (!stat.isDirectory()) return false;
      } else if (!stat.isFile()) return false;
    }
    return true;
  } catch {
    return false;
  }
}

// Lock keys are untrusted. Only inspect source files in fixed framework trees.
function safeFrameworkPath(path: string): boolean {
  if (path.length > 512 || !/^[A-Za-z0-9._/-]+$/.test(path)) return false;
  const parts = path.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || part.startsWith("."))) {
    // The fixed .lares root is the sole allowed dot component.
    if (parts[0] !== ".lares" || parts.slice(1).some((part) => !part || part.startsWith("."))) return false;
  }
  if (!isLockable(path)) return false;
  if (parts.some((part) => /^(?:secret|secrets|credentials|state|data|private|config|local|env)$/i.test(part)))
    return false;
  return /^\.lares\/(?:app\/(?:cli|core|desktop)\/(?:src|test)\/|hooks\/|bin\/|adapters\/)[A-Za-z0-9._/-]+\.(?:ts|tsx|js|json|rs|sh|md)$/.test(
    path,
  );
}

function compareLock(vault: string, files: ReadonlyMap<string, string>) {
  const counts = { unchanged: 0, changed: 0, missing: 0, unverified: 0 };
  // Bound both the number of reads and each file's size.
  let inspected = 0;
  for (const [path, expected] of files) {
    if (!safeFrameworkPath(path) || inspected >= 2000) {
      counts.unverified++;
      continue;
    }
    inspected++;
    const parts = path.split("/");
    let current = vault;
    try {
      for (let i = 0; i < parts.length; i++) {
        current = join(current, parts[i] as string);
        const stat = lstatSync(current);
        if (i < parts.length - 1 ? !stat.isDirectory() : !stat.isFile() || stat.size > 1024 * 1024) {
          throw new Error("unverified");
        }
      }
      if (hashFile(readFileSync(current, "utf8"), sha256) === expected) counts.unchanged++;
      else counts.changed++;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") counts.missing++;
      else counts.unverified++;
    }
  }
  return counts;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: Terminal control characters must be escaped.
const printable = (value: string) => value.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, "?");

export function uninstall(options: Options, home = homedir()): CommandResult {
  let vault: string;
  try {
    if (!lstatSync(options.vault).isDirectory()) throw new Error();
    vault = realpathSync(options.vault);
    if (!regular(vault, [".lares", "manifest.yaml"])) throw new Error();
  } catch {
    return { code: 2, out: "Expected an existing vault directory with a regular .lares/manifest.yaml." };
  }
  const candidate: string[] = [];
  const preserved = ["Vault data, history, custom files, backups and shared tools are preserved."];
  const manual: string[] = [];
  const blocked: string[] = [];
  let comparison: ReturnType<typeof compareLock> | undefined;
  if (options.mode === "app") {
    const applications = join(home, "Applications");
    try {
      if (!lstatSync(applications).isDirectory()) throw new Error();
      let uncertain = 0;
      for (const name of readdirSync(applications)
        .filter((entry) => entry.endsWith(".app"))
        .sort()) {
        const app = join(applications, name);
        if (!regular(applications, [name, "Contents", "Resources", "vault.json"])) continue;
        try {
          const binding: unknown = JSON.parse(readFileSync(join(app, "Contents/Resources/vault.json"), "utf8"));
          if (
            typeof binding !== "object" ||
            binding === null ||
            !("format" in binding) ||
            !("vault" in binding) ||
            binding.format !== "lares-macos-v1" ||
            typeof binding.vault !== "string" ||
            !isAbsolute(binding.vault)
          ) {
            uncertain++;
          } else if (binding.vault === vault) candidate.push(app);
        } catch {
          uncertain++;
        }
      }
      if (uncertain) manual.push(`${uncertain} app bundle(s) have uncertain ownership; their names are omitted.`);
    } catch {
      manual.push(
        "Applications directory is missing, inaccessible or not a regular directory; app inventory is incomplete.",
      );
    }
    manual.push("Build output ownership has not been verified; build directories are not candidates.");
  } else if (options.mode === "detach") {
    if (regular(vault, LOCK_PATH.split("/"))) {
      try {
        const lock = parseLock(readFileSync(join(vault, LOCK_PATH), "utf8"));
        if (lock.ok) {
          comparison = compareLock(vault, lock.lock.files);
          manual.push(
            `Framework lock comparison: ${comparison.unchanged} unchanged, ${comparison.changed} locally changed, ${comparison.missing} missing, ${comparison.unverified} unverified.`,
            "Locally changed files are preserved. Unknown additions are untouched and uninspected.",
          );
        } else manual.push("Upstream lock is malformed; framework ownership is unknown.");
      } catch {
        manual.push("Upstream lock is unreadable; framework ownership is unknown.");
      }
    } else manual.push("Upstream lock is missing or not a regular file; framework ownership is unknown.");
    manual.push("Review Git hooks and configuration, agent integrations and backup jobs; dependencies may be shared.");
  } else {
    blocked.push(
      "Disposable demo provenance and continued disposability cannot be established; whole-vault cleanup is blocked.",
    );
  }
  const report = {
    mode: options.mode,
    vault,
    candidate,
    preserved,
    manual,
    blocked,
    ...(comparison ? { comparison } : {}),
    execution: "unavailable",
  };
  return {
    code: 0,
    out: options.json
      ? JSON.stringify(report, null, 2)
      : [
          `Read-only uninstall plan (${options.mode}) for ${printable(vault)}`,
          "Execution is unavailable.",
          ...(
            [
              ["Candidates", candidate],
              ["Preserved", preserved],
              ["Manual / unknown", manual],
              ["Blocked", blocked],
            ] as const
          ).flatMap(([label, items]) => [
            `${label}:`,
            ...(items.length ? items.map((item) => `  - ${printable(item)}`) : ["  - None identified"]),
          ]),
        ].join("\n"),
  };
}
