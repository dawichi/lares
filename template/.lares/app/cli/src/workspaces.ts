/** Machine-local grants. A copied vault never silently grants access on another machine. */
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { CommandResult } from "./doctor.ts";

export const GRANTS = ".lares/state/workspaces.json";
type Grant = { path: string; kind: "workspace" | "output" };

const real = realpathSync.native;
function inside(root: string, file: string): boolean {
  const part = relative(root, file);
  return !isAbsolute(part) && part !== ".." && !part.startsWith(`..${sep}`);
}

function config(root: string): string {
  const path = join(root, GRANTS);
  for (const entry of [join(root, ".lares"), dirname(path), path]) {
    if (lstatSync(entry, { throwIfNoEntry: false })?.isSymbolicLink())
      throw new Error("Workspace settings cannot use symlinks.");
  }
  return path;
}

export function grants(root: string): Grant[] {
  const path = config(root);
  if (!existsSync(path)) return [];
  const data: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (
    !Array.isArray(data) ||
    !data.every(
      (g) => g && typeof g.path === "string" && isAbsolute(g.path) && (g.kind === "workspace" || g.kind === "output"),
    )
  )
    throw new Error("Invalid workspace settings.");
  return data as Grant[];
}

function validate(root: string, path: string): void {
  const vault = real(root);
  if (
    !lstatSync(path).isDirectory() ||
    real(path) !== path ||
    dirname(path) === path ||
    inside(path, vault) ||
    inside(path, homedir()) ||
    /[\p{Cc}\p{Cf}]/u.test(path)
  )
    throw new Error("Choose a dedicated, existing, plain directory.");
  if (inside(vault, path) && (!inside(join(vault, "workspaces"), path) || path === join(vault, "workspaces")))
    throw new Error("Internal grants belong under workspaces/<name>.");
  for (let p = path; p !== vault; p = dirname(p)) {
    if (
      existsSync(join(p, ".lares", "manifest.yaml")) ||
      p.split(sep).some((c) => [".git", ".ssh", ".gnupg", ".lares"].includes(c.toLowerCase()))
    )
      throw new Error("Another vault or protected directory cannot be a workspace.");
    if (p === dirname(p)) break;
  }
}

/** Walk existing ancestors before accepting a new path. Refuse even a dangling symlink. */
function covers(root: string, g: Grant, file: string): boolean {
  if (!inside(g.path, file)) return false;
  validate(root, g.path);
  for (let p = file; relative(g.path, p) !== ""; p = dirname(p)) {
    if (p === dirname(p)) return false;
    if (lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink() || existsSync(join(p, ".lares", "manifest.yaml")))
      return false;
  }
  return true;
}

/** Folders no grant opens, wherever they are: Git's and Lares's own files, and keys. */
export function isProtectedLocation(file: string): boolean {
  return file.split(sep).some((c) => [".git", ".lares", ".ssh", ".gnupg"].includes(c.toLowerCase()));
}

export function grantedWrite(root: string, path: string): boolean {
  try {
    const file = resolve(real(root), path);
    if (isProtectedLocation(file)) return false;
    return grants(root).some((g) => file !== g.path && covers(root, g, file));
  } catch {
    return false;
  }
}

/** Require both checkout and shared Git directory to belong to the same approved tree.
 * In particular git discovery must never fall back to the enclosing vault. */
export function workspaceRepo(root: string, cwd: string): boolean {
  try {
    if (process.env["GIT_DIR"] || process.env["GIT_WORK_TREE"] || process.env["GIT_COMMON_DIR"]) return false;
    const dir = real(cwd);
    const grant = grants(root).find((g) => g.kind === "workspace" && covers(root, g, dir));
    if (!grant) return false;
    const result = Bun.spawnSync(
      ["git", "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir", "--absolute-git-dir"],
      { cwd: dir, timeout: 3000, stderr: "ignore" },
    );
    const paths = result.stdout.toString().trimEnd().split(/\r?\n/);
    return (
      result.exitCode === 0 && paths.length === 3 && paths.every((p) => isAbsolute(p) && covers(root, grant, real(p)))
    );
  } catch {
    return false;
  }
}

export function workspaceCommand(args: readonly string[], root: string): CommandResult {
  try {
    const [op, name, option] = args;
    const entries = grants(root);
    if (op === "--help")
      return { code: 0, out: "Usage: lares workspace list | add <folder> [--output] | remove <folder>" };
    if (op === "list" || args.length === 0) return { code: 0, out: JSON.stringify(entries, null, 2) };
    if (
      !name ||
      !["add", "remove"].includes(op ?? "") ||
      args.length > 3 ||
      (option !== undefined && (option !== "--output" || op !== "add"))
    )
      return { code: 2, out: "Usage: lares workspace list | add <folder> [--output] | remove <folder>" };
    const requested = resolve(real(root), name);
    if (op === "add" && lstatSync(requested).isSymbolicLink()) throw new Error("Use a plain directory.");
    const path = op === "add" ? real(requested) : requested;
    const next = entries.filter((g) => g.path !== path);
    if (op === "add") {
      validate(root, path);
      if (next.some((g) => inside(g.path, path) || inside(path, g.path)))
        throw new Error("Workspace grants cannot overlap.");
      if (inside(real(root), path)) {
        const ignored = Bun.spawnSync(["git", "check-ignore", "-q", "--", "workspaces/"], { cwd: root });
        if (ignored.exitCode !== 0) throw new Error("Add /workspaces/ to the vault .gitignore first.");
      }
      next.push({ path, kind: option ? "output" : "workspace" });
    } else if (next.length === entries.length) throw new Error("No matching grant.");
    const target = config(root);
    mkdirSync(dirname(target), { recursive: true });
    const ignore = join(dirname(target), ".gitignore");
    if (!existsSync(ignore)) writeFileSync(ignore, "# Local state only\n*\n", { flag: "wx", mode: 0o600 });
    const tmp = `${target}.${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    renameSync(tmp, target);
    return { code: 0, out: JSON.stringify(next, null, 2) };
  } catch (error) {
    return { code: 1, out: error instanceof Error ? error.message : "Cannot edit workspace settings." };
  }
}

export function workspaceProblems(root: string): string[] {
  try {
    const problems: string[] = [];
    for (const g of grants(root)) {
      try {
        validate(root, g.path);
      } catch {
        problems.push("Unavailable or unsafe grant. Review lares workspace list.");
      }
    }
    const dir = join(root, "workspaces");
    if (existsSync(dir)) {
      const listed = Bun.spawnSync(["git", "ls-files", "-z", "--", "workspaces"], { cwd: root });
      if (listed.exitCode !== 0 || listed.stdout.length)
        problems.push("Check vault history. Nothing inside workspaces/ may be tracked.");
    }
    if (
      existsSync(dir) &&
      (!lstatSync(dir).isDirectory() ||
        Bun.spawnSync(["git", "check-ignore", "-q", "--", "workspaces/"], { cwd: root }).exitCode !== 0)
    )
      problems.push("workspaces/ must be a plain, Git-ignored directory.");
    return problems;
  } catch {
    return ["Invalid local workspace configuration."];
  }
}
