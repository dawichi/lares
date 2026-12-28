/** Read tagged release objects without checking out or running any release code. */
import { Buffer } from "node:buffer";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { isLockable, planModuleInstall } from "@lares/core";

export const RELEASE_TAG = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
export const OBJECT_ID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

export interface FileImage {
  readonly bytes: Buffer;
  readonly executable: boolean;
  readonly symlink?: string;
}

export const textImage = (text: string, executable = false): FileImage => ({ bytes: Buffer.from(text), executable });

/** Portable, canonical paths, safe even on a case-insensitive filesystem. */
export function safePath(path: string): void {
  if (
    !path
      .split("/")
      .every(
        (part) =>
          /^[a-z0-9_@.-]+$/i.test(part) &&
          !part.endsWith(".") &&
          !/^\.(?:git)$/i.test(part) &&
          !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part),
      )
  )
    throw new Error("A path is unsafe or unsupported.");
}

export function upstreamUrl(source: string): boolean {
  try {
    const url = new URL(source);
    return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

function isolatedEnv(): Record<string, string> {
  const env = Object.fromEntries(
    ["PATH", "SystemRoot", "SYSTEMROOT", "WINDIR", "TMP", "TEMP", "TMPDIR"].flatMap((key) => {
      const value = process.env[key];
      return value === undefined ? [] : [[key, value]];
    }),
  );
  return {
    ...env,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_LFS_SKIP_SMUDGE: "1",
    LC_ALL: "C",
  };
}

export function isolatedGit(cwd: string, args: string[], input?: string | Uint8Array) {
  return Bun.spawnSync(["git", ...args], {
    cwd,
    env: isolatedEnv(),
    stdin: input === undefined ? "ignore" : Buffer.from(input),
    timeout: 45_000,
  });
}

export function externalTemp(vault: string): string {
  const temp = realpathSync(tmpdir());
  const root = existsSync(vault) ? realpathSync(vault) : join(realpathSync(dirname(vault)), basename(vault));
  const from = relative(root, temp);
  if (from === "" || (!isAbsolute(from) && from !== ".." && !from.startsWith(`..${sep}`)))
    throw new Error("Use a temporary directory outside the vault.");
  return temp;
}

export class ReleaseCache {
  readonly dir: string;
  readonly repo: string;

  constructor(vault: string) {
    this.dir = mkdtempSync(join(externalTemp(vault), "lares-release-"));
    this.repo = join(this.dir, "objects");
    try {
      mkdirSync(this.repo);
      this.git(["init", "--bare", "--template="]);
    } catch (error) {
      this.close();
      throw error;
    }
  }

  close(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }

  git(args: string[]): Buffer {
    const result = isolatedGit(this.repo, args);
    if (result.exitCode !== 0) {
      // Name the Git command, not a leading `-c name=value` option.
      const command = args.find((arg, i) => !arg.startsWith("-") && args[i - 1] !== "-c") ?? "git";
      throw new Error(`Release Git operation failed (${command}).`);
    }
    return Buffer.from(result.stdout);
  }

  private gitOr(message: string, args: string[]): Buffer {
    try {
      return this.git(args);
    } catch {
      throw new Error(message);
    }
  }

  fetch(source: string, tag: string, local = false): string {
    if (!RELEASE_TAG.test(tag)) throw new Error("Use an exact vX.Y.Z release tag.");
    if (!upstreamUrl(source) && !(local && isAbsolute(source)))
      throw new Error("Use a credential-free HTTPS upstream or an explicit local release checkout.");
    const ref = `refs/tags/${tag}`;
    // A failed fetch can't tell a missing tag from an unreachable source: name both, claim neither.
    this.gitOr(
      `Couldn't fetch release ${tag} from ${source}. Check that the tag exists and that the release source is reachable.`,
      [
        "-c",
        `protocol.file.allow=${local ? "always" : "never"}`,
        "-c",
        "protocol.ext.allow=never",
        "-c",
        "http.followRedirects=false",
        "fetch",
        "--depth=1",
        "--no-tags",
        "--no-auto-gc",
        "--",
        source,
        `${ref}:${ref}`,
      ],
    );
    return this.git(["rev-parse", "--verify", `${ref}^{commit}`])
      .toString()
      .trim();
  }

  /**
   * Releases are not signed (ADR 0021): trust comes from HTTPS to the upstream host, the named tag and the commit
   * the owner's agent reviewed. The target must be an annotated tag object that names this release and points
   * at a commit, so an alias or a tag of a tree cannot stand in for it. `reviewed`, when given, binds the install
   * to the exact commit that was reviewed: a tag moved after the review is refused.
   */
  checkTag(tag: string, commit: string, reviewed?: string): void {
    const tagged = isolatedGit(this.repo, ["cat-file", "tag", `refs/tags/${tag}`]);
    const object = tagged.exitCode === 0 ? tagged.stdout.toString("utf8") : "";
    const header = object.split("\n\n", 1)[0]?.split("\n") ?? [];
    if (!header.includes(`tag ${tag}`) || !header.includes("type commit") || !header.includes(`object ${commit}`))
      throw new Error("The release must be an annotated tag naming this release and pointing at a commit.");
    if (reviewed !== undefined && reviewed !== commit)
      throw new Error(
        `The tag ${tag} now points at ${commit}, not at the reviewed commit ${reviewed}. Review the release again.`,
      );
  }

  files(commit: string, roots: string[]): Map<string, FileImage> {
    if (!OBJECT_ID.test(commit)) throw new Error("Invalid release commit.");
    const tree = this.git(["ls-tree", "-r", "-z", commit, "--", ...roots]).toString("utf8");
    const entries: { path: string; oid: string; executable: boolean }[] = [];
    const folded = new Set<string>();
    for (const entry of tree.split("\0").filter(Boolean)) {
      const match = /^(100644|100755) blob ([a-f0-9]+)\t(.+)$/u.exec(entry);
      if (!match) throw new Error("Release contains an unsupported file, symlink or submodule.");
      const [, mode, oid = "", path = ""] = match;
      safePath(path);
      if (folded.has(path.toLowerCase())) throw new Error("Release contains case-colliding paths.");
      folded.add(path.toLowerCase());
      entries.push({ path, oid, executable: mode === "100755" });
    }
    const blobs = this.blobs(entries.map((entry) => entry.oid));
    return new Map(
      entries.map((entry, i) => [entry.path, { bytes: blobs[i] as Buffer, executable: entry.executable }]),
    );
  }

  /** Every blob in one Git process: a process per file costs seconds on macOS for a release of a few hundred. */
  private blobs(oids: readonly string[]): Buffer[] {
    if (oids.length === 0) return [];
    // Only validated hexadecimal object IDs reach the input, so no line can name a ref or a path.
    const result = isolatedGit(this.repo, ["cat-file", "--batch"], `${oids.join("\n")}\n`);
    if (result.exitCode !== 0) throw new Error("Release Git operation failed (cat-file).");
    return parseBlobBatch(result.stdout, oids);
  }
}

/**
 * Split `git cat-file --batch` output into blobs, in the order requested. Each record is
 * `<id> <type> <size>\n<size bytes>\n`: the content is cut by its declared size, never by looking at its bytes,
 * so NUL bytes, newlines and text that resembles a header cannot move a boundary. A record must name the
 * requested object, be a blob, and be framed exactly; anything else, or output left over, is refused.
 */
export function parseBlobBatch(output: Uint8Array, oids: readonly string[]): Buffer[] {
  const buffer = Buffer.from(output.buffer, output.byteOffset, output.byteLength);
  const refuse = (reason: string): never => {
    throw new Error(`Release object read failed (${reason}).`);
  };
  const blobs: Buffer[] = [];
  let offset = 0;
  for (const oid of oids) {
    const eol = buffer.indexOf(0x0a, offset);
    if (eol < 0) return refuse("truncated output");
    const header = /^([a-f0-9]+) ([a-z]+)(?: (0|[1-9][0-9]{0,15}))?$/.exec(buffer.toString("latin1", offset, eol));
    if (!header) return refuse("unexpected header");
    const [, id, type, declared] = header;
    if (id !== oid) return refuse("object ID mismatch");
    if (declared === undefined) return refuse("missing object"); // `<id> missing`
    if (type !== "blob") return refuse("object is not a blob");
    const start = eol + 1;
    const end = start + Number(declared);
    if (!Number.isSafeInteger(end) || end >= buffer.length) return refuse("truncated content");
    if (buffer[end] !== 0x0a) return refuse("content size mismatch");
    blobs.push(buffer.subarray(start, end));
    offset = end + 1;
  }
  if (offset !== buffer.length) return refuse("unexpected trailing output");
  return blobs;
}

export function releaseFramework(tree: ReadonlyMap<string, FileImage>, modules: readonly string[]) {
  const files = new Map<string, FileImage>();
  for (const [path, file] of tree) {
    if (!path.startsWith("template/.lares/")) continue;
    const dest = path.slice("template/".length);
    if (isLockable(dest)) files.set(dest, file);
  }
  const add = (path: string, file: FileImage) => {
    safePath(path);
    if (files.has(path)) throw new Error(`Release has multiple providers for ${path}.`);
    files.set(path, file);
  };
  const schema = files.get(".lares/schemas/framework/module.schema.json");
  const entries = modules.map((name) => {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) throw new Error("Invalid module name.");
    const prefix = `modules/${name}/`;
    const pkg = new Map(
      [...tree]
        .filter(([p]) => p.startsWith(prefix))
        .map(([p, f]) => [p.slice(prefix.length), f.bytes.toString("utf8")]),
    );
    const result = planModuleInstall(pkg, JSON.parse(schema?.bytes.toString("utf8") ?? "null") as unknown, new Set());
    if (!result.ok) throw new Error(`Module ${name}: ${result.problems.join(", ")}`);
    if (result.plan.module.name !== name) throw new Error(`Module name does not match its directory: ${name}.`);
    for (const f of result.plan.files) if (f.kind === "framework") add(f.path, textImage(f.text));
    return result.plan.manifestEntry;
  });
  return { files, entries };
}
