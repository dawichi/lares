/**
 * Turn-end commit recovery (v0.5.4): what `lares hook turn-end` needs when the automatic commit is cut short.
 *
 * The commit is built in a temporary index and then recorded by `git commit`, which runs the pre-commit floor, so it
 * can be stopped at any point: by its own timeout, or by the agent when the whole hook runs out of time. Git may
 * already have moved HEAD by then, and the user's real index would still hold the old content for the committed
 * paths (`git status` would list them as staged changes, and a plain `git commit` would undo the automatic one).
 *
 * Three pieces, all local to the vault and none of them trusting a recorded path:
 *
 * - **Intent**: before `git commit` runs, one small file in `.lares/state/` records what is about to be committed
 *   (the HEAD it builds on, the exact tree, the subject, who owns the pending paths). It is the only way a later
 *   turn-end, in any session, can tell a commit that was cut after landing from one that never did.
 * - **Landing**: a commit counts as ours only when its single parent is the recorded HEAD, its tree is the recorded
 *   tree and its subject is the recorded one. A moved HEAD alone proves nothing.
 * - **Index sync**: the paths come from Git's own diff of the verified commit, never from the intent. Each path is
 *   moved from its old entry to its new one only while the real index still holds exactly the old entry, and the
 *   whole change is swapped in under Git's own `index.lock`, so a concurrent `git add` is never overwritten.
 *
 * Anything unclear is refused and reported, never guessed, and a lock Git did not release is never removed.
 */
import { randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { RunResult } from "./process.ts";
import { type RecordedImport, STATE_DIR, sessionKey } from "./turn-state.ts";
import { type Clock, updateTurnState } from "./turn-update.ts";

/** One `git commit` attempt: the pre-commit floor runs inside it. Shorter than the agents' 120 s hook timeout. */
export const TURN_COMMIT_TIMEOUT_MS = 60_000;
/** The whole turn-end, lock wait included, stays under the adapters' 120 s `Stop` timeout with some margin. */
export const TURN_END_BUDGET_MS = 110_000;
/** Every other Git call of a turn-end (they do not run the floor, but a slow disk or a virus scanner can delay them). */
export const STEP_TIMEOUT_MS = 15_000;
/** Time kept after the commit for checking that it landed, updating the index and the state. */
export const SETTLE_RESERVE_MS = 12_000;
/** Below this much time left, no commit is started: it could not finish before the agent stops the hook. */
export const MIN_COMMIT_MS = 15_000;

/** The recovery record of the commit in flight (never committed: `.lares/state/` ignores itself). */
export const INTENT_PATH = `${STATE_DIR}/turn-commit.json`;

export type GitFn = (
  args: readonly string[],
  options?: {
    readonly stdin?: string;
    readonly env?: Readonly<Record<string, string>>;
    readonly timeoutMs?: number;
  },
) => Promise<RunResult | null>;

const OID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const shortOid = (oid: string) => oid.slice(0, 7);

/** What an automatic commit is about to do, written before `git commit` runs. */
export interface CommitIntent {
  readonly version: 1;
  /** The owner of the pending paths: a session key, or null for the shared sessionless bucket. */
  readonly session: string | null;
  /** The HEAD the commit builds on. */
  readonly before: string;
  /** The tree the commit must have (`git write-tree` of the temporary index). */
  readonly tree: string;
  /** The first line of the commit message. */
  readonly subject: string;
  /**
   * The pending path strings this commit covers, with what the agent left at each (`written`). They are only matched
   * against the owner's own pending list; they never reach Git or the file system.
   */
  readonly paths: readonly string[];
  readonly written: Readonly<Record<string, string>>;
  /**
   * The recorded `lares import` runs that went into the commit's trailers. Settling removes exactly these from the
   * head of the owner's list, so it can run twice (a kill between settling and marking the record) and still use
   * each import up once.
   */
  readonly imports: readonly RecordedImport[];
  /** True once the owner's pending state has been settled for this commit. */
  readonly settled: boolean;
  readonly pid: number;
  readonly host: string;
  readonly at: number;
}

const isString = (v: unknown): v is string => typeof v === "string";

/** The intent in `text`, or null when it is not a well-formed record (a hand-edited or damaged file is never used). */
export function parseIntent(text: string): CommitIntent | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const session = v["session"];
  const paths = v["paths"];
  const written = v["written"];
  if (v["version"] !== 1) return null;
  if (!(session === null || (isString(session) && sessionKey(session) === session))) return null;
  if (!isString(v["before"]) || !OID.test(v["before"])) return null;
  if (!isString(v["tree"]) || !OID.test(v["tree"])) return null;
  if (!isString(v["subject"]) || v["subject"].length > 4096) return null;
  if (!Array.isArray(paths) || paths.length > 100_000 || !paths.every(isString)) return null;
  if (typeof written !== "object" || written === null || Array.isArray(written)) return null;
  const writtenMap = Object.entries(written);
  if (!writtenMap.every((e): e is [string, string] => isString(e[1]))) return null;
  const imports = v["imports"];
  if (!Array.isArray(imports) || imports.length > 10_000) return null;
  const importList: RecordedImport[] = [];
  for (const item of imports as unknown[]) {
    const entry = item as Record<string, unknown> | null;
    if (typeof entry !== "object" || entry === null) return null;
    const { mapping, sha256 } = entry;
    if (!isString(mapping) || mapping.length > 1024 || !isString(sha256) || !/^[0-9a-f]{64}$/.test(sha256)) return null;
    importList.push({ mapping, sha256 });
  }
  if (typeof v["settled"] !== "boolean") return null;
  const pid = v["pid"];
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return null;
  if (!isString(v["host"]) || typeof v["at"] !== "number") return null;
  return {
    version: 1,
    session,
    before: v["before"],
    tree: v["tree"],
    subject: v["subject"],
    paths: paths as string[],
    written: Object.fromEntries(writtenMap),
    imports: importList,
    settled: v["settled"],
    pid,
    host: v["host"],
    at: v["at"],
  };
}

export type StoredIntent = { readonly intent: CommitIntent } | { readonly damaged: true } | null;

/** The recorded intent: none, a valid one, or a file that is not a valid record. */
export function readIntent(vault: string): StoredIntent {
  const file = join(vault, INTENT_PATH);
  if (!existsSync(file)) return null;
  try {
    const intent = parseIntent(readFileSync(file, "utf8"));
    return intent === null ? { damaged: true } : { intent };
  } catch {
    return { damaged: true };
  }
}

/** Writes the intent atomically (a reader sees the old record or the new one, never half of one). */
export function writeIntent(vault: string, intent: CommitIntent): void {
  const dir = join(vault, STATE_DIR);
  mkdirSync(dir, { recursive: true });
  const ignore = join(dir, ".gitignore");
  if (!existsSync(ignore)) writeFileSync(ignore, "# Hook state: never committed.\n*\n");
  const file = join(vault, INTENT_PATH);
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(intent)}\n`);
    renameSync(tmp, file);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

/** Removes the recovery record. Only the holder of the commit lock calls it. */
export function clearIntent(vault: string): void {
  rmSync(join(vault, INTENT_PATH), { force: true });
}

/** Removes a file this process created, never throwing: a file another program still holds open (Windows) stays. */
export function removeQuietly(path: string): boolean {
  try {
    rmSync(path, { force: true });
    return true;
  } catch {
    return false;
  }
}

/** Moves an unreadable record aside (kept for the owner to look at) so it stops blocking recovery. */
function setAside(vault: string): string {
  const from = join(vault, INTENT_PATH);
  const name = `turn-commit.damaged-${randomBytes(3).toString("hex")}.json`;
  try {
    renameSync(from, join(vault, STATE_DIR, name));
    return `${STATE_DIR}/${name}`;
  } catch {
    return INTENT_PATH;
  }
}

export function newIntent(
  fields: Omit<CommitIntent, "version" | "settled" | "pid" | "host" | "at">,
  at: number,
): CommitIntent {
  return { version: 1, settled: false, pid: process.pid, host: hostname(), ...fields, at };
}

/** Why a Git command gave no result: the program is missing, or it timed out or was stopped. */
export function stopCause(timeoutMs: number, which: (bin: string) => string | null = Bun.which): string {
  if (which("git") === null) return "git was not found on PATH";
  const seconds = Math.round(timeoutMs / 1000);
  return `it did not finish within ${seconds} s (it timed out or was stopped)`;
}

// ---------------------------------------------------------------------------------------------------------------
// Landing: did Git record the commit that was cut?
// ---------------------------------------------------------------------------------------------------------------

export type Landing =
  /** Git recorded our commit. `atHead` is false when the branch has moved on since (the user committed after it). */
  | { readonly kind: "landed"; readonly commit: string; readonly atHead: boolean }
  /** HEAD is where it was: nothing was recorded. */
  | { readonly kind: "unchanged" }
  /** HEAD moved and none of the commits after the recorded one is ours: the outcome can't be told. */
  | { readonly kind: "moved" }
  /** Git could not be read (timed out, stopped): ask again later. */
  | { readonly kind: "unknown" };

interface CommitFacts {
  readonly tree: string;
  readonly parents: readonly string[];
  readonly subject: string;
}

async function commitFacts(git: GitFn, commit: string): Promise<CommitFacts | "gone" | null> {
  const result = await git(["cat-file", "commit", commit], { timeoutMs: STEP_TIMEOUT_MS });
  if (result === null) return null;
  if (result.code !== 0) return "gone";
  const [header = "", ...rest] = result.stdout.split("\n\n");
  const lines = header.split("\n");
  const tree = lines.find((l) => l.startsWith("tree "))?.slice(5) ?? "";
  const parents = lines.filter((l) => l.startsWith("parent ")).map((l) => l.slice(7));
  const message = rest.join("\n\n").replace(/^\n+/, "");
  return { tree, parents, subject: (message.split("\n")[0] ?? "").trimEnd() };
}

/**
 * Whether Git recorded the commit described by `intent`. With `certain` (Git itself returned success) the commit's
 * tree and subject are not compared: a hook may have amended it, and only its parent matters. Without it, parent,
 * tree and subject must all be the recorded ones.
 */
export async function classifyLanding(git: GitFn, intent: CommitIntent, certain = false): Promise<Landing> {
  const headResult = await git(["rev-parse", "--verify", "-q", "HEAD"], { timeoutMs: STEP_TIMEOUT_MS });
  if (headResult === null) return { kind: "unknown" };
  const head = headResult.code === 0 ? headResult.stdout.trim() : "";
  if (!OID.test(head)) return { kind: "moved" };
  if (head === intent.before) return { kind: "unchanged" };
  const ours = (facts: CommitFacts) =>
    facts.parents.length === 1 &&
    facts.parents[0] === intent.before &&
    (certain || (facts.tree === intent.tree && facts.subject === intent.subject.trimEnd()));
  const atHead = await commitFacts(git, head);
  if (atHead === null) return { kind: "unknown" };
  if (atHead !== "gone" && ours(atHead)) return { kind: "landed", commit: head, atHead: true };
  // The user may have committed on top of ours before anyone looked: the child of the recorded HEAD on the way to HEAD.
  const chain = await git(
    ["rev-list", "--parents", "--ancestry-path", "--max-count=1000", `${intent.before}..${head}`],
    {
      timeoutMs: STEP_TIMEOUT_MS,
    },
  );
  if (chain === null) return { kind: "unknown" };
  if (chain.code !== 0) return { kind: "moved" };
  for (const line of chain.stdout.split("\n")) {
    const [commit = "", ...parents] = line.trim().split(" ");
    if (parents.length !== 1 || parents[0] !== intent.before || !OID.test(commit)) continue;
    const facts = await commitFacts(git, commit);
    if (facts === null) return { kind: "unknown" };
    if (facts !== "gone" && ours(facts)) return { kind: "landed", commit, atHead: false };
  }
  return { kind: "moved" };
}

// ---------------------------------------------------------------------------------------------------------------
// Index sync
// ---------------------------------------------------------------------------------------------------------------

interface Entry {
  readonly mode: string;
  readonly oid: string;
}

interface Change {
  readonly path: string;
  /** The entry before the commit (null: the path did not exist) and after it (null: the commit deleted it). */
  readonly old: Entry | null;
  readonly next: Entry | null;
}

const ZERO_MODE = "000000";
const sameEntry = (a: Entry | null, b: Entry | null) =>
  a === null || b === null ? a === b : a.mode === b.mode && a.oid === b.oid;

/** The paths `commit` changed relative to `before`, from Git's own diff (no renames, so every path is its own). */
async function changesOf(git: GitFn, before: string, commit: string): Promise<Change[] | null> {
  const result = await git(["diff-tree", "-r", "-z", "--no-renames", "--no-abbrev", "--raw", before, commit], {
    timeoutMs: STEP_TIMEOUT_MS,
  });
  if (result === null || result.code !== 0) return null;
  const parts = result.stdout.split("\0");
  if (parts.at(-1) === "") parts.pop();
  if (parts.length % 2 !== 0) return null;
  const changes: Change[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const header = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) [A-Z]\d*$/.exec(parts[i] ?? "");
    const path = parts[i + 1] ?? "";
    if (header === null || path === "") return null;
    const [, oldMode = "", newMode = "", oldOid = "", newOid = ""] = header;
    changes.push({
      path,
      old: oldMode === ZERO_MODE ? null : { mode: oldMode, oid: oldOid },
      next: newMode === ZERO_MODE ? null : { mode: newMode, oid: newOid },
    });
  }
  return changes;
}

interface IndexView {
  /** The stage-0 entry of each path. */
  readonly entries: ReadonlyMap<string, Entry>;
  /** Paths with a merge conflict (any stage above 0). */
  readonly conflicted: ReadonlySet<string>;
}

function parseIndex(text: string): IndexView | null {
  const entries = new Map<string, Entry>();
  const conflicted = new Set<string>();
  for (const record of text.split("\0")) {
    if (record === "") continue;
    const tab = record.indexOf("\t");
    const meta = /^(\d{6}) ([0-9a-f]+) (\d)$/.exec(tab < 0 ? "" : record.slice(0, tab));
    if (meta === null) return null;
    const path = record.slice(tab + 1);
    if (meta[3] === "0") entries.set(path, { mode: meta[1] ?? "", oid: meta[2] ?? "" });
    else conflicted.add(path);
  }
  return { entries, conflicted };
}

/** True when adding `path` would replace an index entry that is a file where `path` needs a folder, or the reverse. */
function clashesWithIndex(path: string, view: IndexView): boolean {
  const parts = path.split("/");
  for (let i = 1; i < parts.length; i++) if (view.entries.has(parts.slice(0, i).join("/"))) return true;
  const prefix = `${path}/`;
  for (const other of [...view.entries.keys(), ...view.conflicted]) if (other.startsWith(prefix)) return true;
  return false;
}

export interface IndexSync {
  /** Paths moved to the commit's entry. */
  readonly synced: readonly string[];
  /** Paths whose index entry already was the commit's. */
  readonly inSync: readonly string[];
  /** Paths someone else changed in the index meanwhile: left exactly as they are. */
  readonly kept: readonly string[];
  /** Set when the sync could not finish and should be tried again; nothing was changed for the paths it names. */
  readonly blocked: string | null;
}

const NO_CHANGE: IndexSync = { synced: [], inSync: [], kept: [], blocked: null };
const SYNC_ATTEMPTS = 4;
const LOCK_TRIES = 20;
const LOCK_POLL_MS = 50;

type Swap = "swapped" | "changed" | "locked";

/** A rename onto a file another program has open (an editor's `git status`, a scanner) fails briefly on Windows. */
const BUSY_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
const RENAME_TRIES = 10;

export interface SyncOptions {
  /** Replaces `renameSync` (tests). */
  readonly renameFile?: (from: string, to: string) => void;
}

async function renameWithRetry(from: string, to: string, rename: (a: string, b: string) => void): Promise<void> {
  for (let tries = 1; ; tries++) {
    try {
      rename(from, to);
      return;
    } catch (error) {
      if (!BUSY_CODES.has((error as NodeJS.ErrnoException).code ?? "") || tries >= RENAME_TRIES) throw error;
      await Bun.sleep(LOCK_POLL_MS);
    }
  }
}

/**
 * Replaces the index with `next` if it still is `expected`, holding Git's own `index.lock` (created exclusively, as
 * Git does) from the check to the rename, so no other Git process can write the index in between. A lock someone else
 * holds is waited for a moment and then reported, never removed.
 */
async function swapIndex(
  indexPath: string,
  expected: Buffer,
  next: Buffer,
  rename: (from: string, to: string) => void,
): Promise<Swap> {
  const lock = `${indexPath}.lock`;
  for (let tries = 0; tries < LOCK_TRIES; tries++) {
    let fd: number;
    try {
      fd = openSync(lock, "wx");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      await Bun.sleep(LOCK_POLL_MS);
      continue;
    }
    let renamed = false;
    try {
      let current: Buffer | null = null;
      try {
        current = readFileSync(indexPath);
      } catch {
        current = null;
      }
      if (current === null || !current.equals(expected)) return "changed";
      writeSync(fd, next);
      closeSync(fd);
      fd = -1;
      await renameWithRetry(lock, indexPath, rename);
      renamed = true;
      return "swapped";
    } finally {
      if (fd >= 0) closeSync(fd);
      // Only the lock this call created is ever removed.
      if (!renamed) removeQuietly(lock);
    }
  }
  return "locked";
}

/**
 * Brings the real index to the verified commit for the paths it changed, and only for paths whose index entry still
 * is the old one. Safe against the user staging while the commit ran (that entry is kept), against another Git
 * process writing the index meanwhile (the swap is guarded and retried) and against a lock it does not own.
 */
export async function syncIndex(
  vault: string,
  git: GitFn,
  before: string,
  commit: string,
  options: SyncOptions = {},
): Promise<IndexSync> {
  const changes = await changesOf(git, before, commit);
  if (changes === null) return { ...NO_CHANGE, blocked: "Git could not list what the commit changed" };
  if (changes.length === 0) return NO_CHANGE;
  const where = await git(["rev-parse", "--git-path", "index"], { timeoutMs: STEP_TIMEOUT_MS });
  if (where === null || where.code !== 0 || where.stdout.trim() === "") {
    return { ...NO_CHANGE, blocked: "Git could not say where its index is" };
  }
  const indexPath = resolve(vault, where.stdout.trim());
  for (let attempt = 0; attempt < SYNC_ATTEMPTS; attempt++) {
    let snapshot: Buffer;
    try {
      snapshot = readFileSync(indexPath);
    } catch {
      return { ...NO_CHANGE, blocked: "the index file could not be read" };
    }
    const copy = join(dirname(indexPath), `lares-sync-index-${process.pid}-${randomBytes(4).toString("hex")}`);
    try {
      writeFileSync(copy, snapshot);
      const listed = await git(["ls-files", "-s", "-z"], { env: { GIT_INDEX_FILE: copy }, timeoutMs: STEP_TIMEOUT_MS });
      const view = listed !== null && listed.code === 0 ? parseIndex(listed.stdout) : null;
      if (view === null) return { ...NO_CHANGE, blocked: "Git could not read the index" };
      const synced: string[] = [];
      const inSync: string[] = [];
      const kept: string[] = [];
      const lines: string[] = [];
      for (const change of changes) {
        const current = view.entries.get(change.path) ?? null;
        if (view.conflicted.has(change.path) || change.path.includes("�")) kept.push(change.path);
        else if (sameEntry(current, change.next)) inSync.push(change.path);
        else if (!sameEntry(current, change.old)) kept.push(change.path);
        else if (change.next !== null && clashesWithIndex(change.path, view)) kept.push(change.path);
        else {
          synced.push(change.path);
          lines.push(
            change.next === null
              ? `0 ${"0".repeat(change.old?.oid.length ?? 40)}\t${change.path}\0`
              : `${change.next.mode} ${change.next.oid}\t${change.path}\0`,
          );
        }
      }
      if (synced.length === 0) return { synced, inSync, kept, blocked: null };
      const applied = await git(["update-index", "-z", "--index-info"], {
        env: { GIT_INDEX_FILE: copy },
        stdin: lines.join(""),
        timeoutMs: STEP_TIMEOUT_MS,
      });
      if (applied === null || applied.code !== 0) {
        return { ...NO_CHANGE, kept, blocked: "Git could not prepare the new index" };
      }
      let swap: Swap;
      try {
        swap = await swapIndex(indexPath, snapshot, readFileSync(copy), options.renameFile ?? renameSync);
      } catch {
        return { ...NO_CHANGE, kept, blocked: "the index file could not be replaced" };
      }
      if (swap === "swapped") return { synced, inSync, kept, blocked: null };
      if (swap === "locked") {
        return {
          ...NO_CHANGE,
          kept,
          blocked: `${indexPath}.lock is held (another Git command is running, or one stopped and left it; Lares never removes it)`,
        };
      }
      // "changed": another Git command wrote the index after the snapshot; decide again from what it wrote.
    } finally {
      removeQuietly(copy);
      removeQuietly(`${copy}.lock`);
    }
  }
  return { ...NO_CHANGE, blocked: "the index kept changing while it was updated" };
}

/** A sentence naming what an index sync left undone or untouched (empty when there is nothing to say). */
export function syncNotes(sync: IndexSync): string[] {
  const notes: string[] = [];
  if (sync.kept.length > 0) {
    notes.push(
      `Left as they are in the index: ${sync.kept.join(", ")}. Staged changes made while the commit ran (or a merge in progress) are the user's, so \`git status\` may show them as staged against the new commit.`,
    );
  }
  if (sync.blocked !== null) {
    notes.push(
      `The index was not updated (${sync.blocked}). Lares tries again at the end of the next turn; \`git status\` may meanwhile list the committed paths as staged changes nobody made. Do not commit by hand before then.`,
    );
  }
  return notes;
}

// ---------------------------------------------------------------------------------------------------------------
// Recovery of a commit cut earlier
// ---------------------------------------------------------------------------------------------------------------

export interface Recovery {
  /** What to tell the user (empty when there was nothing to recover). */
  readonly notes: readonly string[];
  /** True when the earlier commit could not be settled yet: no new commit starts until it is. */
  readonly blocked: boolean;
}

const NOTHING: Recovery = { notes: [], blocked: false };

/**
 * Settles the pending state of the intent's owner: the paths the commit covered are forgotten unless the agent wrote
 * them again since, and the recorded imports it carried are used up. Does not renew the session's activity stamp.
 *
 * Settling twice is harmless, so a kill (or a failure) between settling and marking the record cannot lose anything:
 * paths are matched by fingerprint, and the imports are removed only while they still are, as recorded, the head of
 * the owner's list. Throws when the owner's state cannot be updated (for one, its lock is stale); nothing is changed
 * then, so the imports stay unconsumed.
 */
export async function settleOwner(vault: string, intent: CommitIntent, now: Clock): Promise<void> {
  const covered = new Set(intent.paths);
  const spent = intent.imports;
  await updateTurnState(
    vault,
    intent.session ?? undefined,
    (cur) => {
      const written = cur.written ?? {};
      const paths = cur.paths.filter((p) => !covered.has(p) || written[p] !== intent.written[p]);
      const list = cur.imports ?? [];
      const headIsSpent =
        spent.length > 0 && spent.every((e, i) => list[i]?.mapping === e.mapping && list[i]?.sha256 === e.sha256);
      return {
        ...cur,
        paths,
        retries: 0,
        written: Object.fromEntries(
          paths.flatMap((p) => (written[p] === undefined ? [] : [[p, written[p] as string]])),
        ),
        imports: headIsSpent ? list.slice(spent.length) : list,
      };
    },
    now,
    { touch: false },
  );
}

/** A short reason for a failure, naming the lock when a lock stopped it. */
export function whyFailed(error: unknown): string {
  const detail = (error as { detail?: { lock?: string; stale?: boolean } }).detail;
  if (detail?.lock !== undefined) {
    return `${detail.lock} is ${detail.stale === true ? "left behind by a command that stopped" : "held by another command"}`;
  }
  return error instanceof Error ? error.message : String(error);
}

export interface RecoverOptions {
  readonly vault: string;
  readonly git: GitFn;
  readonly now: Clock;
}

/**
 * Finishes an automatic commit that an earlier turn-end did not: verifies that Git recorded it, settles the owner's
 * pending paths, brings the index up to date and removes the record. The holder of the commit lock calls it first
 * thing, so two recoveries never overlap and no commit is in flight. A record is kept while its index sync is blocked.
 */
export async function recoverIntent(options: RecoverOptions): Promise<Recovery> {
  const { vault, git, now } = options;
  const stored = readIntent(vault);
  if (stored === null) return NOTHING;
  if ("damaged" in stored) {
    const where = setAside(vault);
    return {
      notes: [
        `Set aside an unreadable record of an earlier automatic commit (${where}). Lares could not use it, so check \`git log -3\` and \`git status\` if a commit was cut earlier.`,
      ],
      blocked: false,
    };
  }
  const { intent } = stored;
  const landing = await classifyLanding(git, intent);
  if (landing.kind === "unknown") {
    return {
      notes: [
        `An earlier automatic commit was cut, and Git could not be read just now to see whether it was recorded, so Lares can't say whether it was committed. It checks again at the end of the next turn; do not commit those paths by hand before then.`,
      ],
      blocked: true,
    };
  }
  if (landing.kind === "unchanged") {
    clearIntent(vault);
    return {
      notes: [
        `An earlier automatic commit was cut before Git recorded it, so it was not committed. Its paths stay pending and are committed now if they still can be.`,
      ],
      blocked: false,
    };
  }
  if (landing.kind === "moved") {
    clearIntent(vault);
    return {
      notes: [
        `An earlier automatic commit ("${intent.subject}") was cut, and the branch has moved since, so Lares can't tell whether it was recorded. It left the index and the pending paths as they are. Check \`git log\` and \`git status\`; if they list files as staged that nobody staged, \`git reset -- <path>\` fixes it without touching the working tree.`,
      ],
      blocked: false,
    };
  }
  // Recorded by Git: ours, with the recorded parent and tree. The index comes first: it is the part that misleads the
  // user (a stale index would undo the commit), and it is safe to repeat. The pending list is settled second.
  const subject = `"${intent.subject}" (${shortOid(landing.commit)})`;
  const sync = landing.atHead ? await syncIndex(vault, git, intent.before, landing.commit) : null;
  let settleError: string | null = null;
  if (!intent.settled) {
    try {
      await settleOwner(vault, intent, now);
    } catch (error) {
      settleError = whyFailed(error);
    }
  }
  const keep = (sync?.blocked ?? null) !== null || settleError !== null;
  try {
    if (keep) writeIntent(vault, { ...intent, settled: intent.settled || settleError === null });
    else clearIntent(vault);
  } catch {
    // The record stays as it was; the next turn-end repeats what it can (all of it is harmless to repeat).
  }
  const notes =
    sync === null
      ? [
          `An earlier automatic commit, ${subject}, was cut after Git had recorded it. The branch has moved on since, so Lares left the index as it is: check \`git status\`, because it may list those paths as staged changes you did not make.`,
        ]
      : [
          `An earlier automatic commit, ${subject}, was cut after Git had recorded it. Lares finished it: ${sync.synced.length} path${sync.synced.length === 1 ? "" : "s"} brought up to date in the index.`,
          ...syncNotes(sync),
        ];
  if (settleError !== null) {
    notes.push(
      `The pending list of that session could not be updated (${settleError}), so its recorded paths and imports are untouched; Lares settles them once that is fixed.`,
    );
  }
  return { notes, blocked: keep };
}
