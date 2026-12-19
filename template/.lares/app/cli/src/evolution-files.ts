import { Buffer } from "node:buffer";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { isInstalledOrBuilt, normalizeForHash } from "@lares/core";
import { type FileImage, isolatedGit, safePath, textImage } from "./release.ts";

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

export function safeLocation(root: string, path: string): string {
  safePath(path);
  const parts = path.split("/");
  let current = root;
  for (const part of parts.slice(0, -1)) {
    current = join(current, part);
    try {
      if (!lstatSync(current).isDirectory()) throw new Error(`Unsafe parent for ${path}.`);
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }
  return join(root, path);
}

export function readImage(root: string, path: string, allowLink = false): FileImage | null {
  const file = safeLocation(root, path);
  try {
    const stat = lstatSync(file);
    if (allowLink && stat.isSymbolicLink())
      return { bytes: Buffer.alloc(0), executable: false, symlink: readlinkSync(file).replaceAll("\\", "/") };
    if (!stat.isFile()) throw new Error(`Expected a regular file at ${path}.`);
    return { bytes: readFileSync(file), executable: (stat.mode & 0o111) !== 0 };
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

export function putImage(root: string, path: string, file: FileImage | null, ownerOnly = false): void {
  const target = safeLocation(root, path);
  if (file === null) {
    try {
      unlinkSync(target);
    } catch (error) {
      if (!missing(error)) throw error;
    }
    return;
  }
  mkdirSync(dirname(target), { recursive: true });
  const temp = join(dirname(target), `.lares-write-${crypto.randomUUID()}`);
  try {
    if (file.symlink !== undefined) symlinkSync(file.symlink, temp, "dir");
    else {
      writeFileSync(temp, file.bytes, { flag: "wx", mode: ownerOnly ? 0o600 : 0o666 });
      if (process.platform !== "win32") chmodSync(temp, ownerOnly ? 0o600 : file.executable ? 0o755 : 0o644);
    }
    renameSync(temp, target);
  } catch (error) {
    try {
      unlinkSync(temp);
    } catch (cleanup) {
      if (!missing(cleanup)) throw new Error(`Could not clean the temporary file for ${path}.`, { cause: error });
    }
    throw error;
  }
}

export function appFiles(root: string, dir = ".lares/app"): string[] {
  try {
    const local = safeLocation(root, dir);
    if (!lstatSync(local).isDirectory()) throw new Error(`Expected a directory at ${dir}.`);
    return readdirSync(local, { withFileTypes: true }).flatMap((entry) => {
      const path = `${dir}/${entry.name}`;
      if (isInstalledOrBuilt(path)) return [];
      return entry.isDirectory() ? appFiles(root, path) : [path];
    });
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

function normalizedText(file: FileImage): string | null {
  if (file.bytes.includes(0) || file.symlink !== undefined) return null;
  const text = file.bytes.toString("utf8");
  return Buffer.from(text).equals(file.bytes) ? normalizeForHash(text) : null;
}

export function sameImage(a: FileImage | null, b: FileImage | null): boolean {
  return a === null || b === null
    ? a === b
    : a.symlink === b.symlink &&
        (process.platform === "win32" || a.executable === b.executable) &&
        a.bytes.equals(b.bytes);
}

export function mergeImages(
  scratch: string,
  base: FileImage | null,
  ours: FileImage | null,
  theirs: FileImage | null,
): FileImage | null {
  const same = (a: FileImage | null, b: FileImage | null) =>
    sameImage(a, b) ||
    (a !== null &&
      b !== null &&
      a.executable === b.executable &&
      normalizedText(a) !== null &&
      normalizedText(a) === normalizedText(b));
  if (same(ours, theirs) || same(base, theirs)) return ours;
  if (same(ours, base)) return theirs;
  if (base === null || ours === null || theirs === null) throw new Error("add/add or modify/delete conflict");
  const inputs = [ours, base, theirs].map(normalizedText);
  if (inputs.some((text) => text === null)) throw new Error("binary or symlink conflict");
  const executable = ours.executable === base.executable ? theirs.executable : ours.executable;
  const files = ["ours", "base", "theirs"];
  for (const [i, path] of files.entries()) writeFileSync(join(scratch, path), inputs[i] as string);
  const merged = isolatedGit(scratch, ["merge-file", "-p", ...files]);
  if (merged.exitCode !== 0) throw new Error("overlapping edits");
  return { bytes: Buffer.from(merged.stdout), executable };
}

export function skillLink(agentDir: string, skill: string, skillText: string, pointer: boolean) {
  const link = `${agentDir}/${skill}`;
  if (!pointer) {
    const target = relative(dirname(link), `.lares/skills/${skill}`).replaceAll("\\", "/");
    return { path: link, file: { bytes: Buffer.alloc(0), executable: false, symlink: target } };
  }
  const front = /^---\r?\n[\s\S]*?\r?\n---\r?\n/.exec(skillText)?.[0] ?? "";
  return {
    path: `${link}/SKILL.md`,
    file: textImage(`${front}\nRead and follow \`.lares/skills/${skill}/SKILL.md\` in the vault root.\n`),
  };
}
