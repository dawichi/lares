/**
 * `lares scan <file or folder>...` (v0.3.0, docs/operations/portability.md): a local, read-only secret check of
 * files you are about to import into a vault, run before they reach it.
 * - the same rules as the pre-write hook and the Git pre-commit hook (docs/security/secret-scan.md), all of them,
 *   whatever the file's path is;
 * - it never prints a value, a hint or a line of content: only the path, the line and column, and the rule;
 * - it never follows a symlink and never reads a special file. A symlink anywhere in the selection stops the
 *   command before anything is scanned, so a clean-looking partial result cannot be mistaken for a full one;
 * - `workspaces/` at the vault root is reserved for data that is not part of the vault: a selection inside it is
 *   refused and a folder walk skips it. `.git` and `node_modules` folders are skipped and counted;
 * - fail closed: a file it cannot scan (binary or UTF-16, over the size limit) makes the result "not clean".
 * Exit codes: 0 nothing found and everything scanned, 1 findings or files not scanned, 2 usage or refusal.
 */
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { SECRET_RULES, type SecretRule, scanText } from "@lares/core";
import { type CommandResult, isVault } from "./doctor.ts";

export const SCAN_USAGE = `Usage: lares scan <file or folder>... [--vault <path>]
Checks local files for secrets and full financial identifiers before you import them. Read-only; it prints
the path, line and rule of each finding and never the value. Symlinks are refused, not followed.
Exit 0: nothing found. Exit 1: findings, or files that could not be scanned. Exit 2: usage or refusal.`;

/** Largest file the scan reads. A larger file is reported as not scanned, never skipped silently. */
export const SCAN_FILE_LIMIT = 4 * 1024 * 1024;
const MAX_SELECTIONS = 100;
const MAX_FILES = 5000;
const MAX_DEPTH = 32;
/** Folder names a walk skips and counts. `workspaces/` is handled separately, at the vault root only. */
const SKIPPED_FOLDERS = new Set([".git", "node_modules"]);
const RESERVED_ROOT = "workspaces";

/** Control and invisible formatting characters, plus the Unicode line and paragraph separators. */
const CONTROL = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
const CONTROL_ALL = new RegExp(CONTROL.source, "gu");

/** Text for a terminal: nothing from a file name can move the cursor or add a line. */
export const printable = (text: string): string => text.replace(CONTROL_ALL, "?");

/** A refusal: the command stops, with this message and exit code 2. */
export class Refusal extends Error {}

/** A file name that is unsafe to handle on any platform: separators, control or invisible characters. */
export function unsafeName(name: string): boolean {
  return name === "" || name === "." || name === ".." || /[\\/\0]/.test(name) || CONTROL.test(name);
}

/**
 * Reads a regular file without following a symlink at the last component: opened with O_NOFOLLOW where the
 * platform has it, then checked through the open descriptor (so a swap after `lstat` is caught).
 * Returns `null` for a file over `limit`; throws a Refusal for a symlink or a non-regular file.
 */
export function readRegular(path: string, label: string, limit: number): Buffer | null {
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const stat = fstatSync(fd);
    if (!stat.isFile() || lstatSync(path).isSymbolicLink()) throw new Refusal(`${label}: not a regular file.`);
    if (stat.size > limit) return null;
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const read = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (read === 0) break;
      offset += read;
    }
    return bytes.subarray(0, offset);
  } catch (error) {
    if (error instanceof Refusal) throw error;
    // OS errors can quote absolute paths; the label is enough.
    throw new Refusal(`${label}: cannot be read safely (a symlink, or not readable).`);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Case-insensitive containment, so a case-folding file system cannot slip past a reserved-folder check. */
export function within(path: string, dir: string): boolean {
  const a = path.toLowerCase();
  const b = dir.toLowerCase();
  return a === b || a.startsWith(b.endsWith(sep) ? b : `${b}${sep}`);
}

interface Walked {
  /** Absolute path and display path of every regular file to scan. */
  readonly files: { readonly abs: string; readonly display: string }[];
  readonly skipped: Map<string, number>;
  readonly symlinks: string[];
  readonly special: string[];
}

function walk(abs: string, display: string, depth: number, vault: string, out: Walked): void {
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(abs);
  } catch {
    throw new Refusal(`${printable(display)}: not found or not readable.`);
  }
  if (stat.isSymbolicLink()) {
    out.symlinks.push(display);
    return;
  }
  if (stat.isFile()) {
    out.files.push({ abs, display });
    if (out.files.length > MAX_FILES) throw new Refusal(`More than ${MAX_FILES} files selected. Scan fewer folders.`);
    return;
  }
  if (!stat.isDirectory()) {
    out.special.push(display);
    return;
  }
  if (depth > MAX_DEPTH) throw new Refusal(`${printable(display)}: folders nested deeper than ${MAX_DEPTH} levels.`);
  let names: string[];
  try {
    names = readdirSync(abs, { encoding: "utf8" }).sort();
  } catch {
    throw new Refusal(`${printable(display)}: cannot list this folder.`);
  }
  for (const name of names) {
    const child = join(abs, name);
    const shown = `${display.replace(/[\\/]+$/, "")}/${name}`;
    if (unsafeName(name)) throw new Refusal(`${printable(shown)}: a name with control characters or a backslash.`);
    // A skipped folder is only skipped when it really is a folder; a symlink with that name is still refused.
    if (SKIPPED_FOLDERS.has(name.toLowerCase()) || (dirname(child) === vault && name.toLowerCase() === RESERVED_ROOT)) {
      let isFolder = false;
      try {
        isFolder = lstatSync(child).isDirectory();
      } catch {
        // Handled by the walk below.
      }
      if (isFolder) {
        const key = name.toLowerCase() === RESERVED_ROOT ? `${RESERVED_ROOT}/` : `${name.toLowerCase()} folders`;
        out.skipped.set(key, (out.skipped.get(key) ?? 0) + 1);
        continue;
      }
    }
    walk(child, shown, depth + 1, vault, out);
  }
}

/** The path with every component resolved except the last, which must stay as written (never a followed link). */
function canonical(abs: string): string {
  try {
    return join(realpathSync(dirname(abs)), basename(abs));
  } catch {
    return abs;
  }
}

/** Components of `abs` below `anchor` that are symlinks (a selection must not be reached through a link). */
function linkedComponent(abs: string, anchor: string): string | null {
  let current = anchor;
  const rest = abs.slice(anchor.length).split(sep).filter(Boolean);
  for (const part of rest) {
    current = join(current, part);
    try {
      if (lstatSync(current).isSymbolicLink()) return current;
    } catch {
      return null;
    }
  }
  return null;
}

export async function scanCommand(
  args: readonly string[],
  vault: string,
  cwd: string = process.cwd(),
): Promise<CommandResult> {
  if (args.includes("--help")) return { code: 0, out: SCAN_USAGE };
  const unknown = args.find((arg) => arg.startsWith("--"));
  if (unknown !== undefined) return { code: 2, out: `Unknown option: ${printable(unknown)}\n\n${SCAN_USAGE}` };
  if (args.length === 0 || args.length > MAX_SELECTIONS || args.some((arg) => arg === ""))
    return { code: 2, out: SCAN_USAGE };
  if (!isVault(vault)) return { code: 2, out: `Not a Lares vault: ${printable(vault)}` };
  try {
    const root = realpathSync(vault);
    const reserved = join(root, RESERVED_ROOT);
    const walked: Walked = { files: [], skipped: new Map(), symlinks: [], special: [] };
    for (const arg of new Set(args)) {
      // Links are checked on the path as typed, below the current folder or the vault. Folders above them
      // (such as a /tmp that is itself an alias) are the system's own and are resolved.
      const raw = resolve(cwd, arg);
      const anchor = [cwd, root, vault].map((dir) => resolve(dir)).find((dir) => within(raw, dir)) ?? dirname(raw);
      if (linkedComponent(raw, anchor) !== null) {
        walked.symlinks.push(arg);
        continue;
      }
      const abs = canonical(raw);
      if (within(abs, reserved))
        throw new Refusal(`${printable(arg)}: workspaces/ is reserved for data that is not part of the vault.`);
      walk(abs, arg, 0, root, walked);
    }
    if (walked.symlinks.length > 0 || walked.special.length > 0) {
      return {
        code: 2,
        out: [
          "Refused: nothing was scanned. Symlinks and special files are never followed or read.",
          ...walked.symlinks.map((path) => `  symlink: ${printable(path)}`),
          ...walked.special.map((path) => `  not a regular file: ${printable(path)}`),
          "Select the real files instead.",
        ].join("\n"),
      };
    }
    const findings: string[] = [];
    const unscanned: string[] = [];
    let bytes = 0;
    let scanned = 0;
    let flagged = 0;
    for (const { abs, display } of walked.files) {
      const data = readRegular(abs, printable(display), SCAN_FILE_LIMIT);
      if (data === null) {
        unscanned.push(`${printable(display)}: over ${SCAN_FILE_LIMIT / 1024 / 1024} MiB`);
        continue;
      }
      if (data.includes(0)) {
        unscanned.push(`${printable(display)}: binary or UTF-16 (cannot be checked)`);
        continue;
      }
      bytes += data.length;
      scanned++;
      // A synthetic path applies every rule, whatever the file's name suggests.
      const hits = scanText("import.txt", data.toString("utf8"));
      if (hits.length > 0) flagged++;
      for (const hit of hits)
        findings.push(
          `  ${printable(display)}:${hit.line}:${hit.column}  ${hit.rule}: ${SECRET_RULES[hit.rule as SecretRule]}`,
        );
    }
    const lines = [`Scanned ${scanned} files (${(bytes / 1024).toFixed(1)} KiB). No values are printed.`];
    if (findings.length > 0) lines.push(`Found ${findings.length} possible secrets in ${flagged} files:`, ...findings);
    if (unscanned.length > 0) lines.push("Not scanned (treat as not clean):", ...unscanned.map((line) => `  ${line}`));
    if (walked.skipped.size > 0)
      lines.push(`Skipped: ${[...walked.skipped].map(([name, count]) => `${name} (${count})`).join(", ")}.`);
    if (findings.length === 0 && unscanned.length === 0)
      lines.push("Nothing found by the built-in rules. That is not a guarantee: read what you import.");
    else
      lines.push("Reword each match as a reference to your password manager, or leave the file out, then scan again.");
    return { code: findings.length > 0 || unscanned.length > 0 ? 1 : 0, out: lines.join("\n") };
  } catch (error) {
    return { code: 2, out: error instanceof Refusal ? error.message : "Could not read the selection safely." };
  }
}
