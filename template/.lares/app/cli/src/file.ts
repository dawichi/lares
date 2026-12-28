/**
 * `lares file <sources/_drop/…> <sources/<area>/…>`: files ONE new raw document. It moves the file out of the drop
 * folder into its place under `sources/`, the one step agents could not take themselves (sources are immutable, and
 * the shell and file-tool guards refuse every write there outside `sources/_drop/`).
 *
 * What it guarantees:
 * - only an addition: the destination must be new on disk, in the index and anywhere in the history of `sources/`
 *   (a deleted original counts, and so does a path only a merge commit added or deleted; a shallow clone, whose history
 *   is cut off, is refused until it is fetched in full), compared without case, Unicode form or trailing dots and spaces, and no existing
 *   name may differ from it only in those. Nothing is ever replaced;
 * - only a regular file, read without following symlinks, inside real folders (no symlink anywhere on either path),
 *   outside any nested repository, with no hidden names, `..` or odd characters;
 * - the secret scan the Git floor runs on `sources/` (credentials), on the file's text;
 * - only the bytes that were read and scanned are filed, as a new file: written to a private temporary file and
 *   published with a no-replace hard link from it (where hard links are unsupported, an exclusive create). The new
 *   name is never linked to the drop file. The drop entry is then renamed aside, checked again and removed; anything
 *   else found at the drop path is put back untouched with a no-replace hard link, or, when that is not safe (a
 *   symlink, a folder, something new at the drop path, no hard links), kept untouched under its private name with the
 *   command to move it back. On a failure only what this command created is removed;
 * - the drop file must not carry staged or unstaged changes of its own (they would be the owner's), and the
 *   destination must not be ignored by Git;
 * - the whole check-and-move runs under a per-vault lock. With an agent session (`--session`, `LARES_SESSION`, or
 *   the vault's only active session) the new file, and the drop file's removal when Git tracked it, are recorded for
 *   that session's turn-end commit; a named session must be active. With no session nothing is recorded and nothing
 *   is committed: the owner commits.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { MANIFEST_PATH, SECRET_RULES, scanText } from "@lares/core";
import type { CommandResult } from "./doctor.ts";
import { insideNestedRepo } from "./hook.ts";
import { uncommitted } from "./pending.ts";
import { type Runner, type RunResult, runProcess } from "./process.ts";
import { printable, unsafeName } from "./scan.ts";
import {
  isActive,
  listSessions,
  markBefore,
  readTurnState,
  recordWrites,
  resolveSession,
  samePath,
} from "./turn-state.ts";
import { type Clock, updateTurnState } from "./turn-update.ts";
import { VaultLockBusy, withVaultLock } from "./vault-lock.ts";

export const FILE_USAGE = `Usage: lares file <sources/_drop/…> <sources/<area>/…> [--session <id>] [--json] [--vault <path>]
Files one new raw document: moves it from sources/_drop/ to a new path under sources/ (vault-relative paths).
Nothing is ever replaced: the destination must not exist on disk, in Git or in the history of sources/, even
under another case. Missing folders below sources/ are created. With an agent session, the turn-end commit adds
the new file (and removes the drop copy if Git tracked it); with several active sessions, --session <id> says
which. With no session nothing is committed: commit the change yourself.`;

/** The largest document filed: its bytes are read whole to hash and scan them. */
export const MAX_FILE_BYTES = 256 * 1024 * 1024;
/** The longest name, in UTF-8 bytes, that every supported file system stores. */
const MAX_NAME_BYTES = 255;
const DROP = "sources/_drop";

export interface FileArgs {
  readonly vault: string;
  readonly from: string;
  readonly to: string;
  readonly json: boolean;
  /** The agent session whose turn-end commit includes the move (default: `LARES_SESSION`, then the only active one). */
  readonly session?: string;
  /** Where `LARES_SESSION` is read from (default: the process environment). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly now?: Clock;
  /** Runs Git (default: the real process runner); injectable for tests. */
  readonly run?: Runner;
}

/** The file operations of the move; injectable so a test can interrupt or race it. */
export interface FileOps {
  readonly link: (from: string, to: string) => void;
  readonly unlink: (path: string) => void;
  readonly rename: (from: string, to: string) => void;
  readonly mkdir: (path: string) => void;
  readonly rmdir: (path: string) => void;
  /** Creates `path` exclusively (never following or replacing anything) with `bytes`; returns its inode. */
  readonly createExclusive: (path: string, bytes: Uint8Array, mode: number) => number;
}

function createExclusive(path: string, bytes: Uint8Array, mode: number): number {
  const fd = openSync(
    path,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0),
    mode,
  );
  let ino = 0;
  try {
    ino = fstatSync(fd).ino;
    let offset = 0;
    while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset);
    fsyncSync(fd);
  } catch (error) {
    closeSync(fd);
    // Ours, half written: remove it only while it is still the file this call created.
    if (inode(path) === ino) unlinkSync(path);
    throw error;
  }
  closeSync(fd);
  return ino;
}

export const NODE_FILE_OPS: FileOps = {
  link: linkSync,
  unlink: unlinkSync,
  rename: renameSync,
  mkdir: (path) => mkdirSync(path),
  rmdir: rmdirSync,
  createExclusive,
};

/** The inode at `path` without following a symlink, or null when nothing is there. */
function inode(path: string): number | null {
  try {
    return lstatSync(path).ino;
  } catch {
    return null;
  }
}

/** A refusal: nothing was changed. `code` 2 for usage and environment, 1 for the vault's state. */
class Refused extends Error {
  constructor(
    readonly code: 1 | 2,
    message: string,
  ) {
    super(message);
  }
}

/**
 * How names are compared for collisions: the forms one file system may give the same file (case, Unicode
 * normalization, the trailing dots and spaces Windows drops). Stricter than any one file system: it only refuses more.
 */
export function foldName(name: string): string {
  return name
    .normalize("NFC")
    .toLowerCase()
    .replace(/[. ]+$/, "");
}
const foldPath = (rel: string) => rel.split("/").map(foldName).join("/");

/** The names of a vault-relative path, checked one by one; throws a usage refusal naming the problem. */
function names(label: string, rel: string): string[] {
  if (rel === "" || rel.startsWith("/") || rel.includes("\\")) {
    throw new Refused(2, `${label}: give a vault-relative path with forward slashes, such as ${DROP}/receipt.pdf.`);
  }
  const parts = rel.split("/");
  for (const name of parts) {
    if (unsafeName(name)) throw new Refused(2, `${label}: empty, ".", ".." or unsafe characters in the path.`);
    if (name.startsWith(".")) throw new Refused(2, `${label}: hidden names (starting with ".") can't be filed.`);
    if (/[. ]$/.test(name)) throw new Refused(2, `${label}: a name can't end with a dot or a space.`);
    if (new TextEncoder().encode(name).length > MAX_NAME_BYTES) throw new Refused(2, `${label}: a name is too long.`);
  }
  return parts;
}

/** The source and destination, checked as written (no file system access). */
export function checkPaths(from: string, to: string): { from: string[]; to: string[] } {
  const src = names("source", from);
  if (src.length < 3 || src[0] !== "sources" || src[1] !== "_drop") {
    throw new Refused(2, `source: ${from} is not a file in ${DROP}/ (written exactly so).`);
  }
  const dst = names("destination", to);
  if (dst.length < 3 || dst[0] !== "sources") {
    throw new Refused(
      2,
      `destination: ${to} must be a file in a folder under sources/, such as sources/<area>/<name>.`,
    );
  }
  if (foldName(dst[1] as string) === "_drop") throw new Refused(2, `destination: ${to} is inside ${DROP}/.`);
  if (to !== to.normalize("NFC")) {
    throw new Refused(2, `destination: ${to} is not in composed Unicode form (NFC). Type the name again.`);
  }
  return { from: src, to: dst };
}

/**
 * The entry of `dir` that is the name `name`: the same bytes, or the other Unicode form of the same name (macOS can
 * store either) when `otherForm` allows it. Any other entry that folds to the same name (case, Unicode form, trailing
 * dots and spaces) is an alias: refused, never used. Returns null when there is no such entry. The destination never
 * allows the other form: on Linux it is another folder, and the path recorded for Git must be the one on disk.
 */
function entryOf(dir: string, name: string, label: string, otherForm: boolean): string | null {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    throw new Refused(1, `${label}: a folder on the path can't be read.`);
  }
  const exact =
    entries.find((e) => e === name) ??
    (otherForm ? entries.find((e) => e.normalize("NFC") === name.normalize("NFC")) : undefined);
  if (exact !== undefined) return exact;
  const alias = entries.find((e) => foldName(e) === foldName(name));
  if (alias !== undefined) {
    throw new Refused(
      1,
      `${label}: "${alias}" is there, which the file system may treat as the same name as "${name}" (case, Unicode form or trailing dots). Use the exact name, or another one.`,
    );
  }
  return null;
}

/**
 * Walks the folders of `parts` (all but the last name): each must be a real folder, never a symlink, under exactly
 * that name. A missing folder is created (`create` collects it) or, without `create`, ends the walk (`missing`) or is
 * an error (`required`). Returns the on-disk names of the folders found, and the on-disk name of the last entry when
 * it exists.
 */
function walk(
  vault: string,
  parts: readonly string[],
  label: string,
  how: { readonly otherForm: boolean; readonly create?: { readonly ops: FileOps; readonly made: string[] } },
): { folders: string[]; leaf: string | null; complete: boolean } {
  const folders: string[] = [];
  let dir = vault;
  for (const name of parts.slice(0, -1)) {
    let found = entryOf(dir, name, label, how.otherForm);
    if (found === null) {
      if (how.create === undefined) return { folders, leaf: null, complete: false };
      const path = join(dir, name);
      try {
        how.create.ops.mkdir(path);
        how.create.made.push(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
          throw new Refused(1, `${label}: the folder ${[...folders, name].join("/")} could not be created.`);
        }
      }
      found = entryOf(dir, name, label, how.otherForm) ?? name;
    }
    const stat = lstatSync(join(dir, found), { throwIfNoEntry: false });
    if (stat === undefined || stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Refused(1, `${label}: ${[...folders, found].join("/")} is not a folder (symlinks are refused).`);
    }
    folders.push(found);
    dir = join(dir, found);
  }
  return { folders, leaf: entryOf(dir, parts.at(-1) as string, label, how.otherForm), complete: true };
}

interface SourceFile {
  readonly bytes: Buffer;
  readonly sha256: string;
  readonly ino: number;
  readonly mode: number;
}

/** Opens `path` without following a symlink and reads it whole; null when it can't be opened. */
function readNoFollow(path: string, check: (stat: ReturnType<typeof fstatSync>) => void): SourceFile | null {
  let fd: number;
  try {
    // O_NONBLOCK: a FIFO swapped in after the lstat check must not hang the command.
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch {
    return null;
  }
  try {
    const stat = fstatSync(fd);
    check(stat);
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const read = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (read === 0) break;
      offset += read;
    }
    if (offset !== stat.size || fstatSync(fd).size !== stat.size)
      throw new Refused(1, "changed while it was read. Run again.");
    return { bytes, sha256: createHash("sha256").update(bytes).digest("hex"), ino: stat.ino, mode: stat.mode & 0o777 };
  } finally {
    closeSync(fd);
  }
}

/** Reads the drop file: a regular file, never through a symlink; the checks run on the open descriptor. */
function readSource(path: string, label: string): SourceFile {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat === undefined) throw new Refused(1, `${label}: not found.`);
  if (stat.isSymbolicLink() || !stat.isFile())
    throw new Refused(1, `${label}: not a regular file (symlinks are refused).`);
  let file: SourceFile | null;
  try {
    file = readNoFollow(path, (s) => {
      if (!s.isFile()) throw new Refused(1, `${label}: not a regular file.`);
      if (s.size > MAX_FILE_BYTES) throw new Refused(1, `${label}: larger than ${MAX_FILE_BYTES / 1024 / 1024} MiB.`);
    });
  } catch (error) {
    if (error instanceof Refused && error.message.startsWith(label)) throw error;
    throw new Refused(1, `${label}: ${error instanceof Refused ? error.message : "can't be read."}`);
  }
  if (file === null) throw new Refused(1, `${label}: can't be read safely (a symlink, or not readable).`);
  return file;
}

/** What is at `path` now, read through a descriptor that does not follow a symlink (any link count), or null. */
function readBack(path: string): SourceFile | null {
  try {
    return readNoFollow(path, (s) => {
      if (!s.isFile() || s.size > MAX_FILE_BYTES) throw new Error("not a file");
    });
  } catch {
    return null;
  }
}

/** The text the secret scan reads: UTF-8 when the file is UTF-8, else each byte as one character (binary files). */
function scannable(bytes: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return bytes.toString("latin1");
  }
}

export type MoveOutcome =
  /** Filed: the new name holds the checked bytes and the drop entry is gone. */
  | { readonly kind: "moved"; readonly leftovers: readonly string[] }
  /** Something appeared at the destination: nothing was replaced. */
  | { readonly kind: "exists"; readonly leftovers: readonly string[] }
  /** The drop file was no longer the file that was checked: nothing was filed. */
  | { readonly kind: "changed"; readonly leftovers: readonly string[] }
  /** The move could not be made (the reason); the drop file is where it was. */
  | { readonly kind: "failed"; readonly reason: string; readonly leftovers: readonly string[] }
  /**
   * The new name holds the checked bytes, but the drop entry could not be settled (the reason). `held`: the private
   * name in the drop folder where the entry found at the drop path was kept, because it could not be put back safely.
   */
  | {
      readonly kind: "partial";
      readonly reason: string;
      readonly leftovers: readonly string[];
      readonly held?: string;
    };

/** Error codes of file systems without hard links (some network and removable ones). */
const LINKLESS = ["EPERM", "ENOTSUP", "EOPNOTSUPP", "EXDEV", "EMLINK", "ENOSYS"];

/** Whether `path` is, right now, a regular file (not a symlink) with this inode and these bytes. */
function isExactly(path: string, ino: number, sha256: string): boolean {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat === undefined || stat.isSymbolicLink() || !stat.isFile()) return false;
  const now = readBack(path);
  return now !== null && now.ino === ino && now.sha256 === sha256;
}

/** How an entry moved aside to `hold` went back to the drop path, or why it was kept at `hold`. */
type PutBack =
  /** Back at the drop path; `extra`: the private name, when it could not be dropped (a second name of that file). */
  | { readonly kind: "restored"; readonly extra: readonly string[] }
  /** Still at `hold`, untouched: the reason, with the way to move it back. */
  | { readonly kind: "kept"; readonly reason: string }
  /** Not settled: something is at the drop path that is not the held entry (the reason says where things are). */
  | { readonly kind: "unclear"; readonly reason: string };

/**
 * Puts the entry at `hold` back at `src` without ever replacing anything there: a rename would replace whatever
 * appeared at `src` since it was moved aside (a sync client, an editor), so it is a hard link, which fails when
 * anything is there, then the removal of the private name. Only a regular file goes back this way: `link` follows a
 * symlink on some systems (macOS), and folders can't be linked. Anything else, a file at `src` by then, or a file
 * system without hard links, keeps the entry at `hold`, untouched, with the command to move it back.
 */
function putBack(hold: string, src: string, ops: FileOps): PutBack {
  // Instructions, never a shell command: names may hold quotes, `$` or backticks, and so may the vault's own path.
  const keep = (why: string): PutBack => ({
    kind: "kept",
    reason: `It was moved aside to ${printable(hold)} and kept there untouched, since ${why}. To restore it, move it back to ${printable(src)} only while nothing is there; if something is, keep both and compare them first. Never replace either one`,
  });
  const held = lstatSync(hold, { throwIfNoEntry: false });
  if (held === undefined) {
    return {
      kind: "unclear",
      reason: `It was moved aside to ${printable(hold)}, but was no longer there to be put back`,
    };
  }
  if (held.isSymbolicLink()) return keep("it is a symlink, which is never followed");
  if (!held.isFile()) return keep("it is not a regular file");
  try {
    ops.link(hold, src);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "unknown error";
    if (code === "EEXIST") return keep("something else is at the drop path now");
    if (LINKLESS.includes(code))
      return keep(`this file system can't put it back without a risk of replacing (${code})`);
    return keep(`it could not be put back (${code})`);
  }
  const back = lstatSync(src, { throwIfNoEntry: false });
  if (back === undefined || back.isSymbolicLink() || back.ino !== held.ino) {
    return {
      kind: "unclear",
      reason: `It was moved aside to ${printable(hold)}, and what is at ${printable(src)} after putting it back is not that file. Nothing was removed: keep both and compare them; never replace either one`,
    };
  }
  try {
    ops.unlink(hold);
    return { kind: "restored", extra: [] };
  } catch {
    return { kind: "restored", extra: [hold] };
  }
}

/**
 * Files the checked bytes at `dst` and removes the drop entry `src`, never replacing anything and never linking the new
 * name to the drop file (whatever the drop path holds later can't reach the filed copy):
 * 1. the drop entry must still be the checked file (inode and bytes), else nothing happens;
 * 2. the checked bytes, as read and scanned, are written to a private temporary file beside `dst` and published with
 *    a hard link, which fails if anything is at `dst` (no hard links: an exclusive create of `dst` instead);
 * 3. `dst` must then hold exactly those bytes in the file created here;
 * 4. the drop entry is renamed aside, checked again, and only then removed. Anything else found there is put back
 *    without replacing anything (see `putBack`), or kept under its private name with the command to move it back.
 * On a failure only what this call created is removed, and only while it is still the file it created.
 */
export function moveNoReplace(
  src: string,
  dst: string,
  expected: SourceFile,
  ops: FileOps,
  token: () => string = () => randomBytes(6).toString("hex"),
): MoveOutcome {
  const errno = (error: unknown) => (error as NodeJS.ErrnoException).code ?? "unknown error";
  const privateName = (beside: string, tag: string) =>
    join(dirname(beside), `.lares-file-${process.pid}-${token()}.${tag}`);
  /** Removes `path` while it is still inode `ino`; returns the path when it is still there afterwards. */
  const removeOwn = (path: string, ino: number): string[] => {
    if (inode(path) !== ino) return [];
    try {
      ops.unlink(path);
      return [];
    } catch {
      return [path];
    }
  };
  if (!isExactly(src, expected.ino, expected.sha256)) return { kind: "changed", leftovers: [] };

  const mode = expected.mode & 0o666;
  const tmp = privateName(dst, "tmp");
  let tmpIno: number;
  try {
    tmpIno = ops.createExclusive(tmp, expected.bytes, mode);
  } catch (error) {
    return { kind: "failed", reason: `the new file could not be written (${errno(error)})`, leftovers: [] };
  }
  let dstIno: number;
  let leftovers: string[];
  try {
    ops.link(tmp, dst);
    dstIno = tmpIno;
    leftovers = removeOwn(tmp, tmpIno);
  } catch (error) {
    const code = errno(error);
    leftovers = removeOwn(tmp, tmpIno);
    if (code === "EEXIST") return { kind: "exists", leftovers };
    if (!LINKLESS.includes(code))
      return { kind: "failed", reason: `the new file could not be published (${code})`, leftovers };
    try {
      dstIno = ops.createExclusive(dst, expected.bytes, mode);
    } catch (copyError) {
      const copyCode = errno(copyError);
      if (copyCode === "EEXIST") return { kind: "exists", leftovers };
      return { kind: "failed", reason: `the new file could not be written (${copyCode})`, leftovers };
    }
  }
  if (!isExactly(dst, dstIno, expected.sha256)) {
    const ours = inode(dst) === dstIno;
    leftovers.push(...(ours ? removeOwn(dst, dstIno) : []));
    return {
      kind: "failed",
      reason: ours
        ? "the new file changed right after it was written"
        : `${dst.split("/").at(-1)} was replaced right after it was written, by a file this command did not write (left as it is)`,
      leftovers,
    };
  }

  // The drop entry: moved aside in one step, so whatever is checked is exactly what is removed.
  const hold = privateName(src, "hold");
  try {
    ops.rename(src, hold);
  } catch (error) {
    const code = errno(error);
    if (code === "ENOENT") {
      return { kind: "partial", reason: "the drop file was no longer there when it was to be removed", leftovers };
    }
    if (removeOwn(dst, dstIno).length === 0) {
      return { kind: "failed", reason: `the drop file could not be moved aside to be removed (${code})`, leftovers };
    }
    return {
      kind: "partial",
      reason: `the drop file could not be moved aside to be removed (${code}), and the new file could not be removed again; the drop file is at its drop path`,
      leftovers,
    };
  }
  if (!isExactly(hold, expected.ino, expected.sha256)) {
    const back = putBack(hold, src, ops);
    if (back.kind === "restored") {
      return {
        kind: "partial",
        reason: "the drop path held something other than the checked file by then, which was put back where it was",
        leftovers: [...leftovers, ...back.extra],
      };
    }
    return {
      kind: "partial",
      reason: `the drop path held something other than the checked file by then. ${back.reason}`,
      leftovers,
      ...(inode(hold) !== null ? { held: hold } : {}),
    };
  }
  try {
    ops.unlink(hold);
  } catch (error) {
    const code = errno(error);
    const back = putBack(hold, src, ops);
    if (back.kind === "restored" && removeOwn(dst, dstIno).length === 0) {
      return {
        kind: "failed",
        reason: `the drop file could not be removed (${code})`,
        leftovers: [...leftovers, ...back.extra],
      };
    }
    return {
      kind: "partial",
      reason:
        back.kind === "restored"
          ? `the drop file could not be removed (${code}); it is at its drop path, and the new file could not be removed again`
          : `the drop file could not be removed (${code}). ${back.reason}`,
      leftovers: back.kind === "restored" ? [...leftovers, ...back.extra] : leftovers,
      ...(back.kind !== "restored" && inode(hold) !== null ? { held: hold } : {}),
    };
  }
  return { kind: "moved", leftovers };
}

const fsyncDir = (dir: string) => {
  try {
    const fd = openSync(dir, constants.O_RDONLY);
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    // Best effort: not every platform syncs a folder.
  }
};

interface GitView {
  /** Whether Git tracks the drop file (it is in HEAD and the index, unchanged). */
  readonly tracked: boolean;
}

/** Git's view of the move, or a refusal: collisions with known paths, the drop file's state, ignore rules. */
async function checkGit(vault: string, from: string, to: string, run: Runner): Promise<GitView> {
  const git = (args: readonly string[], literal = true) =>
    run(["git", "-c", "core.quotePath=false", ...args], {
      cwd: vault,
      ...(literal ? { env: { GIT_LITERAL_PATHSPECS: "1" } } : {}),
    });
  const unreadable = (what: string, result: RunResult | null) =>
    new Refused(
      2,
      `Git could not be read (\`git ${what}\`${result === null ? " did not run" : `: ${`${result.stderr}${result.stdout}`.trim()}`}).`,
    );
  const top = await git(["rev-parse", "--show-toplevel"]);
  if (top === null) throw unreadable("rev-parse --show-toplevel", top);
  if (top.code !== 0) throw new Refused(2, "The vault is not a Git repository. Run `lares doctor`.");
  let root: string;
  try {
    root = realpathSync(top.stdout.trim());
  } catch {
    throw unreadable("rev-parse --show-toplevel", top);
  }
  if (root !== vault) throw new Refused(2, "The vault is not the root of its Git repository. Run `lares doctor`.");
  // A shallow clone has cut its history off: a path added and deleted before the cut would look new. Fail closed.
  const shallow = await git(["rev-parse", "--is-shallow-repository"]);
  if (shallow === null || shallow.code !== 0 || !["true", "false"].includes(shallow.stdout.trim()))
    throw unreadable("rev-parse --is-shallow-repository", shallow);
  if (shallow.stdout.trim() === "true") {
    throw new Refused(
      1,
      "This vault is a shallow Git clone: its history is cut off, so it can't show whether a name under sources/ was used before. Fetch the full history first (`git fetch --unshallow`), then file again.",
    );
  }
  const headCheck = await git(["rev-parse", "--verify", "-q", "HEAD"]);
  if (headCheck === null || (headCheck.code !== 0 && headCheck.code !== 1))
    throw unreadable("rev-parse HEAD", headCheck);
  const hasHead = headCheck.code === 0;

  // Every path Git knows under sources/: the index, and every path in the history of HEAD (deleted originals too,
  // merge commits included).
  const known = new Set<string>();
  const index = await git(["ls-files", "-z", "--cached", "--", "sources"]);
  if (index === null || index.code !== 0) throw unreadable("ls-files", index);
  for (const p of index.stdout.split("\0")) if (p !== "") known.add(p);
  if (hasHead) {
    const history = await git([
      "log",
      "--full-history",
      // Merge commits show their diff against each parent: a path added or deleted only by a merge is still seen.
      "-m",
      "--format=",
      "--name-only",
      "--no-renames",
      "-z",
      "HEAD",
      "--",
      "sources",
    ]);
    if (history === null || history.code !== 0) throw unreadable("log", history);
    for (const p of history.stdout.split(/[\0\n]/)) if (p !== "") known.add(p);
  }
  const target = foldPath(to);
  for (const p of known) {
    const k = foldPath(p);
    if (k === target || k.startsWith(`${target}/`)) {
      throw new Refused(
        1,
        `destination: Git already knows ${p}${p === to ? "" : ` (the same name to the file system as ${to})`}, now or in its history. Sources are never replaced: choose another name.`,
      );
    }
    if (target.startsWith(`${k}/`)) {
      throw new Refused(1, `destination: ${p} is a file Git knows, so it can't be a folder. Choose another path.`);
    }
  }

  // The drop file: untracked, or tracked and unchanged. Staged or unstaged changes of its own are the owner's.
  const inIndex = await git(["ls-files", "-z", "--cached", "--", from]);
  if (inIndex === null || inIndex.code !== 0) throw unreadable("ls-files", inIndex);
  let inHead = false;
  if (hasHead) {
    const tree = await git(["ls-tree", "-z", "--name-only", "HEAD", "--", from]);
    if (tree === null || tree.code !== 0) throw unreadable("ls-tree", tree);
    inHead = tree.stdout !== "";
  }
  const staged = hasHead ? await git(["diff", "--cached", "--quiet", "HEAD", "--", from]) : null;
  if (hasHead && (staged === null || (staged.code !== 0 && staged.code !== 1)))
    throw unreadable("diff --cached", staged);
  if ((hasHead && staged?.code === 1) || (!inHead && inIndex.stdout !== "")) {
    throw new Refused(
      1,
      `source: ${from} has changes staged in Git. Commit or unstage them first (\`git restore --staged -- "${from}"\` keeps the file).`,
    );
  }
  if (inHead) {
    const unstaged = await git(["diff", "--quiet", "--", from]);
    if (unstaged === null || (unstaged.code !== 0 && unstaged.code !== 1)) throw unreadable("diff", unstaged);
    if (unstaged.code === 1) {
      throw new Refused(1, `source: ${from} has uncommitted changes to the version Git tracks. Commit them first.`);
    }
  }

  // An ignored destination would never be committed (check-ignore takes paths, not pathspecs).
  const ignored = await git(["check-ignore", "-q", "--no-index", "--", to], false);
  if (ignored === null || (ignored.code !== 0 && ignored.code !== 1)) throw unreadable("check-ignore", ignored);
  if (ignored.code === 0) throw new Refused(1, `destination: Git ignores ${to}, so it would never be committed.`);
  return { tracked: inHead };
}

function describeFindings(path: string, text: string): string | null {
  const findings = scanText(path, text);
  if (findings.length === 0) return null;
  return [
    `Not filed: possible secrets in ${path.split("/").at(-1)}:`,
    ...findings.map((f) => `- line ${f.line}:${f.column} ${f.rule} (${SECRET_RULES[f.rule]}): ${f.hint}`),
    "Remove the credential from the document (or keep it out of the vault), then file it again.",
  ].join("\n");
}

export async function fileCommand(args: FileArgs, ops: FileOps = NODE_FILE_OPS): Promise<CommandResult> {
  let vault: string;
  try {
    vault = realpathSync(args.vault);
  } catch {
    return { code: 2, out: `${args.vault}: not found` };
  }
  if (lstatSync(join(vault, MANIFEST_PATH), { throwIfNoEntry: false }) === undefined) {
    return { code: 2, out: `lares file: not a Lares vault: ${vault}` };
  }
  try {
    checkPaths(args.from, args.to);
    return await withVaultLock(vault, "file", () => runFile(vault, args, ops));
  } catch (error) {
    if (error instanceof Refused) return answer(args, error.code, "not-filed", `${error.message}\nNothing was moved.`);
    if (error instanceof VaultLockBusy) return answer(args, 1, "not-filed", `${error.message}\nNothing was moved.`);
    throw error;
  }
}

async function runFile(vault: string, args: FileArgs, ops: FileOps): Promise<CommandResult> {
  const run = args.run ?? runProcess;
  const now = args.now ?? Date.now;
  const parts = checkPaths(args.from, args.to);

  // Settled before anything changes: with several active sessions, the move would be committed by whichever ends first.
  const chosen = resolveSession(vault, args.session, args.env ?? process.env, now());
  if ("error" in chosen) throw new Refused(2, chosen.error);
  // A named session must be one this vault knows as active (its session start registered it): a mistyped id would
  // record the move where no turn-end ever commits it.
  const named = args.session ?? (args.env ?? process.env)["LARES_SESSION"];
  if (named !== undefined && named.trim() !== "" && !isActive(readTurnState(vault, chosen.session), now())) {
    throw new Refused(
      2,
      `No active agent session "${printable(named)}" in this vault${args.session === undefined ? " (from LARES_SESSION)" : ""}. Use the id from your session start message, or run without --session and LARES_SESSION to file without an automatic commit.`,
    );
  }

  // The source, by its name on disk (the other Unicode form of what was typed is the same file).
  const src = walk(vault, parts.from, "source", { otherForm: true });
  if (!src.complete || src.leaf === null) throw new Refused(1, `source: ${args.from} not found.`);
  const srcFolders = src.folders;
  const from = [...srcFolders, src.leaf].join("/");
  const to = args.to;
  if (insideNestedRepo(vault, from) || insideNestedRepo(vault, to)) {
    throw new Refused(
      1,
      "A path is inside a separate Git repository in the vault, whose files are not in its history.",
    );
  }
  const source = readSource(join(vault, from), `source: ${from}`);
  const leak = describeFindings(to, scannable(source.bytes));
  if (leak !== null) throw new Refused(1, leak);

  // The destination's folders that exist must be real folders under exactly these names; nothing may be there yet.
  if (walk(vault, parts.to, "destination", { otherForm: false }).leaf !== null) {
    throw new Refused(1, `destination: ${to} already exists. Sources are never replaced: choose another name.`);
  }
  const view = await checkGit(vault, from, to, run);

  // Another active agent session with either path pending would commit it with its own work.
  const others = listSessions(vault).filter((s) => s.key !== chosen.session && isActive(s.state, now()));
  const claimed = others.filter((o) => o.state.paths.some((p) => samePath(p, from) || samePath(p, to)));
  if (claimed.length > 0) {
    throw new Refused(
      1,
      `Another agent session (${claimed.map((o) => o.key).join(", ")}) has ${from} or ${to} pending. Let it end its turn first.`,
    );
  }
  // Both paths are recorded: the turn-end commits the new file, and the drop path's removal only when Git tracks it
  // (an untracked drop path is then simply forgotten, also when the agent wrote it earlier in the turn). Only the new
  // path can carry the owner's changes: the drop file was checked above to have none of its own.
  const recordedPaths = [to, from];
  const dirty = await uncommitted(vault, run, [to]);
  if (dirty === null) throw new Refused(2, "Git could not be read to check the paths' state.");

  // Folders are created last, and removed again (only if still empty) when the move does not happen.
  const created: string[] = [];
  const cleanup = () => {
    for (const dir of created.reverse()) {
      try {
        ops.rmdir(dir);
      } catch {
        // Not empty any more, or gone: left as it is.
      }
    }
  };
  let dst: ReturnType<typeof walk>;
  try {
    dst = walk(vault, parts.to, "destination", { otherForm: false, create: { ops, made: created } });
  } catch (error) {
    cleanup();
    throw error;
  }
  if (dst.leaf !== null) {
    cleanup();
    throw new Refused(1, `destination: ${to} already exists. Sources are never replaced: choose another name.`);
  }
  const destFolders = dst.folders;
  const srcAbs = join(vault, from);
  const dstAbs = join(vault, ...destFolders, parts.to.at(-1) as string);
  // The folders are the ones checked (no symlink swapped in since): the link lands inside the vault.
  if (realpathSync(join(vault, ...destFolders)) !== join(vault, ...destFolders)) {
    cleanup();
    throw new Refused(1, "destination: a folder on the path changed while it was checked. Run again.");
  }

  // Steps, never a shell command to paste: names may hold quotes, `$` or backticks.
  const commitSteps = `check Git's status, stage only ${printable(to)}${view.tracked ? ` and the removal of ${printable(from)}` : ""}, and commit only that, leaving anything else you have staged out of the commit`;
  let outcome: MoveOutcome | null = null;
  const move = () => {
    outcome = moveNoReplace(srcAbs, dstAbs, source, ops);
    if (outcome.kind === "moved") {
      fsyncDir(join(vault, ...destFolders));
      fsyncDir(join(vault, ...srcFolders));
    }
    return outcome;
  };
  let recorded = false;
  if (chosen.session === undefined) {
    move();
  } else {
    const session = chosen.session;
    try {
      await updateTurnState(
        vault,
        session,
        (state) => {
          const marked = markBefore(markBefore(state, [to], dirty), [from], new Set());
          if (move().kind !== "moved") return state;
          recorded = true;
          return recordWrites(vault, marked, recordedPaths);
        },
        now,
      );
    } catch (error) {
      const result = outcome as MoveOutcome | null;
      if (result === null) {
        cleanup();
        if (error instanceof VaultLockBusy) throw new Refused(1, error.message);
        throw error;
      }
      // Not moved: reported below like any other outcome. Moved but not recorded: say exactly that.
      if (result.kind === "moved") {
        return answer(
          args,
          1,
          "filed-not-recorded",
          `Filed ${from} → ${to} (sha256 ${source.sha256}), but the move could not be recorded for the turn-end commit (${(error as Error).message}). Don't run it again: the file is in place. To commit it yourself, ${commitSteps}.`,
          { from, to, sha256: source.sha256 },
        );
      }
    }
  }
  const result = outcome as MoveOutcome | null;
  const left = (r: MoveOutcome | null) =>
    r === null || r.leftovers.length === 0
      ? ""
      : ` Left behind by this command (a temporary copy, or a second name of a file that is in place; check it, then remove it): ${r.leftovers.join(", ")}.`;
  if (result === null || result.kind !== "moved") {
    if (result === null || result.kind !== "partial") cleanup();
    if (result?.kind === "partial") {
      // The checked bytes are at the destination, but the drop path is not settled: nothing is recorded, and no commit
      // is suggested, since what to keep is the owner's call.
      return answer(
        args,
        1,
        "partial",
        `${to} now holds the checked document (sha256 ${source.sha256}), but ${result.reason}. Nothing was recorded for a commit. Look at both paths before committing anything.${left(result)}`,
        {
          from,
          to,
          sha256: source.sha256,
          leftovers: result.leftovers,
          ...(result.held !== undefined ? { held: result.held } : {}),
        },
      );
    }
    const why =
      result === null
        ? "the move did not run"
        : result.kind === "exists"
          ? `${to} appeared while it was being filed; nothing was replaced`
          : result.kind === "changed"
            ? `${from} is no longer the file that was checked. Check it and run again`
            : result.reason;
    return answer(args, 1, "not-filed", `Not filed: ${why}. ${from} is where it was.${left(result)}`, {
      from,
      to,
      leftovers: result?.leftovers ?? [],
    });
  }
  const tail =
    chosen.session === undefined
      ? `No agent session, so nothing is committed automatically. To commit it yourself, ${commitSteps}.`
      : `The turn-end commit of session ${chosen.session} adds it${view.tracked ? ` and removes ${from} from Git` : ""}.`;
  return answer(args, 0, "filed", `Filed ${from} → ${to} (sha256 ${source.sha256}).\n${tail}${left(result)}`, {
    from,
    to,
    sha256: source.sha256,
    bytes: source.bytes.length,
    session: chosen.session ?? null,
    recorded,
    dropTracked: view.tracked,
    leftovers: result.leftovers,
  });
}

/** What `lares file` did, in JSON or as text. */
export type FileState = "filed" | "not-filed" | "filed-not-recorded" | "partial";

function answer(
  args: Pick<FileArgs, "json">,
  code: number,
  state: FileState,
  message: string,
  extra: Record<string, unknown> = {},
): CommandResult {
  return { code, out: args.json ? JSON.stringify({ state, ...extra, message }, null, 2) : message };
}

/** `lares file <from> <to> [--session id] [--json] [--vault v]`. */
export function parseFileArgs(argv: readonly string[], cwd: string): FileArgs | { error: string } {
  let vault = cwd;
  let session: string | undefined;
  let json = false;
  let literal = false;
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (literal || !arg.startsWith("--")) positional.push(arg);
    else if (arg === "--") literal = true;
    else if (arg === "--json") json = true;
    else if (arg === "--vault") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) return { error: "--vault needs a value" };
      vault = resolve(cwd, v);
    } else if (arg === "--session") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--") || v.trim() === "") return { error: "--session needs an id" };
      session = v;
    } else if (arg.startsWith("--session=") && arg.length > "--session=".length) {
      session = arg.slice("--session=".length);
    } else return { error: `Unknown option: ${arg}` };
  }
  const [from, to, ...rest] = positional;
  if (from === undefined || to === undefined)
    return { error: "file needs a source in sources/_drop/ and a destination" };
  if (rest.length > 0) return { error: `Unexpected argument: ${rest[0]}` };
  return { vault, from, to, json, ...(session !== undefined ? { session } : {}) };
}
