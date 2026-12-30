/**
 * The dashboard read API for web mode (`lares serve`, LARES-045): a port of the Rust crate
 * `desktop/vault-access`, with the same rules, error kinds and messages. The shared conformance suite
 * (fixtures/conformance/vault-access.json) runs against both, so they can't drift. Read that crate's docs
 * for the rules; this file follows it function by function.
 */
import { closeSync, lstatSync, openSync, readdirSync, readSync, realpathSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const DEFAULT_MAX_BYTES = 20 * 1024 * 1024;
const FORBIDDEN = new Set([".git", "node_modules"]);
const SOURCES = "sources";

export type AccessErrorKind =
  | "invalid-path"
  | "outside-vault"
  | "forbidden"
  | "not-allowed"
  | "not-found"
  | "not-a-file"
  | "not-a-directory"
  | "too-large"
  | "not-text"
  | "config"
  | "io"
  | "invalid-argument"
  | "invalid-commit"
  | "not-a-repository"
  | "git";

export class AccessError extends Error {
  constructor(
    readonly kind: AccessErrorKind,
    message: string,
  ) {
    super(message);
  }
}

const err = {
  invalidPath: (p: string) => new AccessError("invalid-path", `${p}: not a vault-relative path`),
  outsideVault: (p: string) => new AccessError("outside-vault", `${p}: resolves outside the vault`),
  forbidden: (p: string) => new AccessError("forbidden", `${p}: .git and node_modules are never read`),
  notAllowed: (p: string) => new AccessError("not-allowed", `${p}: not in the dashboard allow-list`),
  notFound: (p: string) => new AccessError("not-found", `${p}: not found`),
  notAFile: (p: string) => new AccessError("not-a-file", `${p}: not a file`),
  notADirectory: (p: string) => new AccessError("not-a-directory", `${p}: not a folder`),
  tooLarge: (p: string, size: number, limit: number) =>
    new AccessError("too-large", `${p}: ${size} bytes, over the ${limit}-byte limit`),
  notText: (p: string) => new AccessError("not-text", `${p}: not UTF-8 text`),
  config: (m: string) => new AccessError("config", m),
  io: (m: string) => new AccessError("io", m),
};

export interface Entry {
  readonly path: string;
  readonly kind: "file" | "directory";
  readonly size: number;
}

/** A folder's entries, and whether any that the rules allow was left out because it may not be opened. */
export interface Listing {
  readonly entries: Entry[];
  readonly incomplete: boolean;
}

/** An `io` error from a permission refusal, told apart without reading its message. */
class PermissionDenied extends AccessError {
  constructor(request: string) {
    super("io", `${request || "vault"}: permission denied`);
  }
}

function denied(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "EACCES" || code === "EPERM";
}

/** A file system failure on `request`. A permission failure never quotes Node's message: it has the absolute path. */
function ioFailure(request: string, error: unknown): AccessError {
  if (denied(error)) return new PermissionDenied(request);
  return err.io(`${request}: ${error instanceof Error ? error.message : String(error)}`);
}

/** Splits a request into clean segments, or refuses it. `""` and `"."` are the vault root. */
function segments(request: string): string[] {
  if (request === "" || request === ".") return [];
  if (request.includes("\0") || request.includes("\\") || request.startsWith("/") || request.includes(":")) {
    throw err.invalidPath(request);
  }
  const parts = (request.endsWith("/") ? request.slice(0, -1) : request).split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) throw err.invalidPath(request);
  return parts;
}

/** Rust's `{:?}` for a string, as used in the allow-list messages. */
function debugString(value: string): string {
  return JSON.stringify(value);
}

class Prefix {
  constructor(readonly parts: readonly string[]) {}
  covers(path: readonly string[]): boolean {
    if (this.parts.length === 0) return path[0] !== SOURCES;
    return path.length >= this.parts.length && this.parts.every((p, i) => path[i] === p);
  }
  below(path: readonly string[]): boolean {
    return path.length < this.parts.length && path.every((p, i) => this.parts[i] === p);
  }
}

/** Byte-wise UTF-8 order, like Rust's `String` ordering. */
export function compareUtf8(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

export class Vault {
  private constructor(
    readonly root: string,
    private readonly allow: readonly Prefix[],
    readonly maxBytes: number,
  ) {}

  static open(root: string, allow: readonly string[], maxBytes = DEFAULT_MAX_BYTES): Vault {
    let canonical: string;
    try {
      canonical = realpathSync.native(root);
    } catch (e) {
      throw err.config(`vault root ${root}: ${e instanceof Error ? e.message : String(e)}`);
    }
    let isVault = false;
    try {
      isVault = statSync(join(canonical, ".lares")).isDirectory();
    } catch {
      isVault = false;
    }
    if (!isVault) throw err.config(`${canonical} is not a Lares vault (no .lares/)`);
    const prefixes: Prefix[] = [];
    for (const entry of allow) {
      let parts: string[];
      try {
        parts = segments(entry);
      } catch {
        throw err.config(`allow-list entry ${debugString(entry)} is not a clean vault-relative path`);
      }
      if (parts.some((p) => FORBIDDEN.has(p))) {
        throw err.config(`allow-list entry ${debugString(entry)} names .git or node_modules`);
      }
      if (parts.length === 1 && parts[0] === SOURCES) {
        throw err.config('allow-list entry "sources": opt in to sources/ one subfolder at a time (sources/<name>)');
      }
      prefixes.push(new Prefix(parts));
    }
    return new Vault(canonical, prefixes, maxBytes);
  }

  private allowed(path: readonly string[]): boolean {
    return this.allow.some((p) => p.covers(path));
  }

  private check(path: readonly string[], shown: string, listing: boolean): void {
    if (path.some((p) => FORBIDDEN.has(p))) throw err.forbidden(shown);
    if (["private", "workspaces"].includes(path[0]?.toLowerCase() ?? "")) throw err.notAllowed(shown);
    if (this.allowed(path) || (listing && this.allow.some((p) => p.below(path)))) return;
    throw err.notAllowed(shown);
  }

  private inside(canonical: string, shown: string): string[] {
    const rel = relative(this.root, canonical);
    if (rel === "") return [];
    if (rel.startsWith("..") || rel.split(sep).includes("..") || /^[A-Za-z]:/.test(rel) || rel.startsWith(sep)) {
      throw err.outsideVault(shown);
    }
    return rel.split(sep);
  }

  private resolve(request: string, listing: boolean): { canonical: string; resolved: string[] } {
    const requested = segments(request);
    this.check(requested, request, listing);
    const joined = join(this.root, ...requested);
    let canonical: string;
    try {
      canonical = realpathSync.native(joined);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR") throw err.notFound(request);
      throw ioFailure(request, e);
    }
    const resolved = this.inside(canonical, request);
    this.check(resolved, request, listing);
    return { canonical, resolved };
  }

  /** Git history (./vault-git.ts): a path that may no longer exist passes the rules by name only. */
  historyAllowed(path: string): boolean {
    try {
      this.checkHistoryPath(path);
      return true;
    } catch {
      return false;
    }
  }

  /** Throws as a read of `path` would, judged by name only; the vault root is refused. */
  checkHistoryPath(path: string): void {
    const parts = segments(path);
    if (parts.length === 0) throw err.invalidPath(path);
    this.check(parts, path, false);
  }

  /** The entries of an allowed folder (or a folder on the way to an allowed prefix), sorted by path. */
  list(request: string): Entry[] {
    return this.listing(request).entries;
  }

  /**
   * `list`, saying whether entries are missing for lack of permission (web mode's response header). Only an entry
   * that is not a symlink, or whose resolved target passed the rules, counts: a link that can't be resolved may
   * lead anywhere, so it is left out silently.
   */
  listing(request: string): Listing {
    const { canonical, resolved } = this.resolve(request, true);
    let isDir = false;
    try {
      isDir = statSync(canonical).isDirectory();
    } catch {
      isDir = false;
    }
    if (!isDir) throw err.notADirectory(request);
    let names: string[];
    try {
      names = readdirSync(canonical);
    } catch (e) {
      throw ioFailure(request, e);
    }
    const entries: Entry[] = [];
    let incomplete = false;
    for (const name of names) {
      const shown = [...resolved, name].join("/");
      let target: string;
      try {
        target = this.resolve(shown, true).canonical;
      } catch (error) {
        // A folder that can be read but not entered lists names it can't check: an error, never an empty folder.
        try {
          const link = lstatSync(join(canonical, name)).isSymbolicLink();
          // The name passed the rules before resolving it could be refused.
          if (error instanceof PermissionDenied && !link) incomplete = true;
        } catch (e) {
          if (denied(e)) throw ioFailure(request, e);
        }
        continue;
      }
      let stat: ReturnType<typeof statSync>;
      try {
        stat = statSync(target);
      } catch (e) {
        // The target passed the rules.
        if (denied(e)) incomplete = true;
        continue;
      }
      const dir = stat.isDirectory();
      entries.push({ path: shown, kind: dir ? "directory" : "file", size: dir ? 0 : stat.size });
    }
    return { entries: entries.sort((a, b) => compareUtf8(a.path, b.path)), incomplete };
  }

  /** The UTF-8 text of an allowed file, up to the size limit. */
  readText(request: string): string {
    const { canonical } = this.resolve(request, false);
    let stat: ReturnType<typeof statSync>;
    try {
      stat = statSync(canonical);
    } catch (e) {
      throw ioFailure(request, e);
    }
    if (!stat.isFile()) throw err.notAFile(request);
    if (stat.size > this.maxBytes) throw err.tooLarge(request, stat.size, this.maxBytes);
    // Read at most limit + 1 bytes (like Rust's take): the file may grow between the size check and the read.
    const chunks: Buffer[] = [];
    let length = 0;
    let fd: number | undefined;
    try {
      fd = openSync(canonical, "r");
      while (length <= this.maxBytes) {
        const chunk = Buffer.alloc(Math.min(65_536, this.maxBytes + 1 - length));
        const n = readSync(fd, chunk, 0, chunk.length, null);
        if (n === 0) break;
        chunks.push(chunk.subarray(0, n));
        length += n;
      }
    } catch (e) {
      throw ioFailure(request, e);
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
    if (length > this.maxBytes) throw err.tooLarge(request, length, this.maxBytes);
    try {
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks, length));
    } catch {
      throw err.notText(request);
    }
  }
}
