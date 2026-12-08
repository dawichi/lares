/**
 * The Changes view's Git reads for web mode (`lares serve`, LARES-043): a port of `desktop/vault-access/src/git.rs`,
 * with the same rules, arguments, error kinds and messages. The shared conformance suite
 * (fixtures/conformance/vault-git.json) runs against both. Read that module's docs for the rules.
 */
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { AccessError, compareUtf8, type Vault } from "./vault-access.ts";

export const LOG_MAX = 200;
export const FILES_MAX = 1000;
export const DIFF_MAX_BYTES = 1024 * 1024;
const OUTPUT_MAX = 16 * 1024 * 1024;
const STDERR_MAX = 64 * 1024;
const TIMEOUT_MS = 20_000;
const NULL_DEVICE = process.platform === "win32" ? "NUL" : "/dev/null";

const TRAILER = "%(trailers:key=Lares-Agent,valueonly,unfold,separator=%x2C)";
const LOG_FORMAT = `--format=%H%x00%P%x00%an%x00%aI%x00${TRAILER}%x00%s`;
const DETAIL_FORMAT = `--format=%H%x00%P%x00%an%x00%aI%x00${TRAILER}%x00%s%x00%B`;
const LOG_FLAGS = ["--no-show-signature", "--no-notes", "--no-decorate", "--no-color", "-z"];
const TREE_FLAGS = ["-r", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-commit-id"];

export interface Commit {
  readonly oid: string;
  readonly parents: readonly string[];
  readonly author: string;
  readonly date: string;
  readonly agent: string | null;
  readonly subject: string;
}

export interface Log {
  readonly repository: boolean;
  readonly commits: readonly Commit[];
  readonly more: boolean;
}

export type FileStatus = "added" | "modified" | "deleted" | "type-changed";

export interface ChangedFile {
  readonly path: string;
  readonly status: FileStatus;
  readonly added: number | null;
  readonly deleted: number | null;
}

export interface CommitDetail {
  readonly commit: Commit;
  readonly message: string;
  readonly files: readonly ChangedFile[];
  readonly hidden: number;
  readonly omitted: number;
}

export interface Diff {
  readonly path: string;
  readonly patch: string;
  readonly truncated: boolean;
}

interface Run {
  readonly stdout: Buffer;
  readonly truncated: boolean;
  readonly code: number | null;
  readonly stderr: string;
}

const gitError = (message: string) => new AccessError("git", message);
const notARepository = () => new AccessError("not-a-repository", "the vault is not a Git repository (no .git folder)");
const unexpected = (sub: string) => gitError(`git ${sub}: unexpected output`);
const lossy = new TextDecoder("utf-8", { ignoreBOM: true });
const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function failed(sub: string, run: Run): AccessError {
  const line = (run.stderr.split("\n")[0] ?? "").trim();
  return gitError(`git ${sub} failed: ${line}`);
}

function split(bytes: Buffer): Buffer[] {
  const parts: Buffer[] = [];
  let start = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0) {
      parts.push(bytes.subarray(start, i));
      start = i + 1;
    }
  }
  parts.push(bytes.subarray(start));
  return parts;
}

/** Splits `-z` output into NUL-separated fields, `fields` per record. */
export function records(bytes: Buffer, fields: number, sub: string): string[][] {
  const body = bytes.length > 0 && bytes[bytes.length - 1] === 0 ? bytes.subarray(0, -1) : bytes;
  if (body.length === 0) return [];
  const parts = split(body);
  if (parts.length % fields !== 0) throw unexpected(sub);
  const out: string[][] = [];
  for (let i = 0; i < parts.length; i += fields) out.push(parts.slice(i, i + fields).map((p) => lossy.decode(p)));
  return out;
}

export function commitFrom(f: readonly string[]): Commit {
  return {
    oid: f[0] ?? "",
    parents: (f[1] ?? "").split(" ").filter((p) => p !== ""),
    author: f[2] ?? "",
    // Newer Git prints a zero offset as `Z`; one form everywhere, whatever the Git version.
    date: (f[3] ?? "").replace(/Z$/, "+00:00"),
    agent: f[4] === "" || f[4] === undefined ? null : f[4],
    subject: f[5] ?? "",
  };
}

export function isCommitId(oid: string): boolean {
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(oid);
}

/** The longest prefix that does not end inside a UTF-8 sequence (Rust: `Utf8Error::error_len() == None`). */
export function withoutPartialChar(bytes: Buffer): Buffer {
  let lead = bytes.length - 1;
  while (lead >= 0 && lead > bytes.length - 4 && ((bytes[lead] ?? 0) & 0xc0) === 0x80) lead--;
  if (lead < 0) return bytes;
  const tail = bytes.subarray(lead);
  const complete = (() => {
    try {
      strict.decode(tail);
      return true;
    } catch {
      return false;
    }
  })();
  if (complete) return bytes;
  try {
    // Valid so far but unfinished: a cut character. Anything else stays, so the strict decode reports it.
    new TextDecoder("utf-8", { fatal: true }).decode(tail, { stream: true });
    return bytes.subarray(0, lead);
  } catch {
    return bytes;
  }
}

function gitDir(vault: Vault): string {
  const dir = join(vault.root, ".git");
  try {
    if (lstatSync(dir).isDirectory()) return dir;
  } catch {
    // missing
  }
  throw notARepository();
}

async function readCapped(stream: ReadableStream<Uint8Array>, cap: number): Promise<{ bytes: Buffer; over: boolean }> {
  const reader = stream.getReader();
  const chunks: Buffer[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
    length += value.length;
    if (length > cap) {
      await reader.cancel();
      return { bytes: Buffer.concat(chunks, length).subarray(0, cap), over: true };
    }
  }
  return { bytes: Buffer.concat(chunks, length), over: false };
}

/** Runs `git <args>` in the vault with the fixed hardening; stdout is read up to `cap` bytes. */
async function runGit(vault: Vault, args: readonly string[], cap: number): Promise<Run> {
  const dir = gitDir(vault);
  const sub = args[0] ?? "";
  const env: Record<string, string> = {
    GIT_DIR: dir,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: NULL_DEVICE,
    GIT_TERMINAL_PROMPT: "0",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_LITERAL_PATHSPECS: "1",
    GIT_NO_REPLACE_OBJECTS: "1",
    LC_ALL: "C",
  };
  for (const key of ["PATH", "SystemRoot", "SYSTEMROOT"]) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  let proc: Bun.Subprocess<"ignore", "pipe", "pipe">;
  try {
    proc = Bun.spawn(
      [
        "git",
        "--no-pager",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.quotePath=false",
        "-c",
        "i18n.logOutputEncoding=UTF-8",
        ...args,
      ],
      { cwd: vault.root, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" },
    );
  } catch (e) {
    throw gitError(`git could not be run: ${e instanceof Error ? e.message : String(e)}`);
  }
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill();
  }, TIMEOUT_MS);
  try {
    const [out, err] = await Promise.all([
      readCapped(proc.stdout, cap).then((r) => {
        // Like closing the pipe in Rust: Git stops once the cap is reached.
        if (r.over) proc.kill();
        return r;
      }),
      readCapped(proc.stderr, STDERR_MAX),
    ]);
    const code = await proc.exited;
    if (timedOut) throw gitError(`git ${sub}: timed out after ${TIMEOUT_MS / 1000} s`);
    return {
      stdout: out.bytes,
      truncated: out.over,
      code: proc.signalCode === null ? code : null,
      stderr: lossy.decode(err.bytes),
    };
  } finally {
    clearTimeout(timer);
  }
}

/** A call that must succeed and fit in the output cap. */
async function gitOk(vault: Vault, args: readonly string[]): Promise<Buffer> {
  const sub = args[0] ?? "";
  const run = await runGit(vault, args, OUTPUT_MAX);
  if (run.truncated) throw gitError(`git ${sub}: output over the limit`);
  if (run.code !== 0) throw failed(sub, run);
  return run.stdout;
}

/** A full commit id of a commit in `HEAD`'s history. */
async function verifyCommit(vault: Vault, oid: string): Promise<void> {
  if (!isCommitId(oid)) throw new AccessError("invalid-commit", `${oid}: not a full commit id`);
  const notFound = () => new AccessError("not-found", `commit ${oid}: not found`);
  const kind = await runGit(vault, ["cat-file", "-t", oid], 64);
  if (kind.code !== 0 || kind.stdout.toString("latin1") !== "commit\n") throw notFound();
  const ancestor = await runGit(vault, ["merge-base", "--is-ancestor", oid, "HEAD"], 0);
  if (ancestor.code === 0) return;
  if (ancestor.code === 1) throw notFound();
  throw failed("merge-base", ancestor);
}

function range(commit: Commit): string[] {
  const parent = commit.parents[0];
  return parent === undefined ? ["--root", commit.oid] : [parent, commit.oid];
}

async function commitRecord(vault: Vault, oid: string): Promise<{ commit: Commit; message: string }> {
  const found = records(await gitOk(vault, ["log", ...LOG_FLAGS, DETAIL_FORMAT, "--max-count=1", oid, "--"]), 7, "log");
  const fields = found[0];
  if (found.length !== 1 || fields === undefined) throw unexpected("log");
  return { commit: commitFrom(fields), message: (fields[6] ?? "").replace(/\n+$/, "") };
}

/** One page of `HEAD`'s history, newest first. A vault with no `.git` folder has no history. */
export async function gitLog(vault: Vault, skip: number, limit: number): Promise<Log> {
  if (!Number.isInteger(limit) || limit < 1 || limit > LOG_MAX) {
    throw new AccessError("invalid-argument", `limit must be from 1 to ${LOG_MAX}`);
  }
  if (!Number.isSafeInteger(skip) || skip < 0) throw new AccessError("invalid-argument", "skip must be a whole number");
  try {
    gitDir(vault);
  } catch {
    return { repository: false, commits: [], more: false };
  }
  const head = await runGit(vault, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], 1024);
  if (head.code === 1) return { repository: true, commits: [], more: false };
  if (head.code !== 0) throw failed("rev-parse", head);
  const out = await gitOk(vault, [
    "log",
    ...LOG_FLAGS,
    LOG_FORMAT,
    `--skip=${skip}`,
    `--max-count=${limit + 1}`,
    "HEAD",
    "--",
  ]);
  const commits = records(out, 6, "log").map(commitFrom);
  return { repository: true, commits: commits.slice(0, limit), more: commits.length > limit };
}

/** One commit: its message and the changed files the allow-list shows. */
export async function gitCommit(vault: Vault, oid: string): Promise<CommitDetail> {
  await verifyCommit(vault, oid);
  const { commit, message } = await commitRecord(vault, oid);
  const out = await gitOk(vault, ["diff-tree", ...TREE_FLAGS, "--raw", "--numstat", ...range(commit), "--"]);
  const body = out.length > 0 && out[out.length - 1] === 0 ? out.subarray(0, -1) : out;
  const tokens = split(body).filter((t) => t.length > 0);
  const raw: { path: Buffer; status: FileStatus }[] = [];
  const counts: { path: Buffer; added: number | null; deleted: number | null }[] = [];
  const number = (b: Buffer) => (/^\d+$/.test(b.toString("latin1")) ? Number(b.toString("latin1")) : null);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] as Buffer;
    if (token[0] === 0x3a) {
      const last = String.fromCharCode(token[token.length - 1] ?? 0);
      const status: FileStatus =
        last === "A" ? "added" : last === "D" ? "deleted" : last === "T" ? "type-changed" : "modified";
      const path = tokens[++i];
      if (path === undefined) throw unexpected("diff-tree");
      raw.push({ path, status });
    } else {
      const first = token.indexOf(0x09);
      const second = first < 0 ? -1 : token.indexOf(0x09, first + 1);
      if (second < 0) throw unexpected("diff-tree");
      counts.push({
        path: token.subarray(second + 1),
        added: number(token.subarray(0, first)),
        deleted: number(token.subarray(first + 1, second)),
      });
    }
  }
  const files: ChangedFile[] = [];
  let hidden = 0;
  for (const { path, status } of raw) {
    let shown: string | null = null;
    try {
      shown = strict.decode(path);
    } catch {
      shown = null;
    }
    if (shown === null || !vault.historyAllowed(shown)) {
      hidden++;
      continue;
    }
    const count = counts.find((c) => c.path.equals(path));
    files.push({ path: shown, status, added: count?.added ?? null, deleted: count?.deleted ?? null });
  }
  files.sort((a, b) => compareUtf8(a.path, b.path));
  return {
    commit,
    message,
    files: files.slice(0, FILES_MAX),
    hidden,
    omitted: Math.max(0, files.length - FILES_MAX),
  };
}

/** The patch of one allowed file changed by a commit, cut at DIFF_MAX_BYTES. */
export async function gitDiff(vault: Vault, oid: string, path: string): Promise<Diff> {
  if (!isCommitId(oid)) throw new AccessError("invalid-commit", `${oid}: not a full commit id`);
  vault.checkHistoryPath(path);
  await verifyCommit(vault, oid);
  const { commit } = await commitRecord(vault, oid);
  const names = split(await gitOk(vault, ["diff-tree", ...TREE_FLAGS, "--name-only", ...range(commit), "--", path]));
  const listed = names.filter((n) => n.length > 0);
  if (listed.length !== 1 || !(listed[0] as Buffer).equals(Buffer.from(path, "utf8"))) {
    throw new AccessError("not-found", `${path} in commit ${oid}: not found`);
  }
  const run = await runGit(
    vault,
    [
      "diff-tree",
      ...TREE_FLAGS.filter((f) => f !== "-z"),
      "-p",
      "-U3",
      "--full-index",
      "--no-color",
      "--src-prefix=a/",
      "--dst-prefix=b/",
      ...range(commit),
      "--",
      path,
    ],
    DIFF_MAX_BYTES,
  );
  if (!run.truncated && run.code !== 0) throw failed("diff-tree", run);
  const bytes = run.truncated ? withoutPartialChar(run.stdout) : run.stdout;
  let patch: string;
  try {
    patch = strict.decode(bytes);
  } catch {
    throw new AccessError("not-text", `${path}: not UTF-8 text`);
  }
  return { path, patch, truncated: run.truncated };
}
