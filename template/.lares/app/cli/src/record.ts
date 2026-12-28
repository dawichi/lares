/**
 * `lares record [--session <id>] [--json] [--] <path>...`: tells the end-of-turn commit about files an agent changed
 * through the shell (`mv`, `rm`, `sed -i`, a script), deletions included. File tools are recorded by the
 * `post-write` hook; the shell has no such hook, so the agent names what it changed.
 *
 * Recording is not committing: the paths go into the session's turn state and the turn-end commit still checks each
 * one (staged by the user, edited since, ignored, pending in another session). Each path passes the same write
 * rules as a file tool (`writeProblems`), and a directory stands for the files under it that Git reports as changed,
 * so recording a folder never picks up files that did not change.
 */
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { relativeToVault } from "@lares/core";
import type { CommandResult } from "./doctor.ts";
import { hostPathStyle } from "./fs-reader.ts";
import { contractErrors, insideNestedRepo, writeProblems } from "./hook.ts";
import { type Runner, runProcess } from "./process.ts";
import { fingerprint, recordWrites, resolveSession } from "./turn-state.ts";
import { type Clock, updateTurnState } from "./turn-update.ts";

export const RECORD_USAGE = `Usage: lares record [--session <id>] [--json] [--] <path>...
Records files you changed through the shell (mv, rm, sed -i, scripts), deletions included, so the commit at the
end of the turn includes them. File edits made with the agent's file tools are recorded automatically.
A folder stands for the files under it that Git reports as changed. Paths are checked like any agent write, and
nothing is recorded if one is refused. --session names your agent session (the session start message gives it);
without it, the only active session of the vault is used, and several active sessions are an error.`;

/** The most paths one call records: a folder with more changes is a sign of a wrong argument. */
export const MAX_RECORDED_PATHS = 500;
/** Files larger than this are not scanned for secrets by `record` (the scan reads text). */
const MAX_SCAN_BYTES = 2 * 1024 * 1024;

export interface RecordArgs {
  readonly paths: readonly string[];
  readonly session?: string;
  readonly json: boolean;
}

export interface RecordOptions {
  readonly run?: Runner;
  /** Relative paths are taken from here (default: the process's working directory). */
  readonly cwd?: string;
  /** Where `LARES_SESSION` is read from (default: the process environment). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly now?: Clock;
}

export function parseRecordArgs(argv: readonly string[]): RecordArgs | { readonly error: string } {
  const paths: string[] = [];
  let session: string | undefined;
  let json = false;
  let literal = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (literal || !arg.startsWith("--")) paths.push(arg);
    else if (arg === "--") literal = true;
    else if (arg === "--json") json = true;
    else if (arg === "--session") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--") || v.trim() === "") return { error: "--session needs an id" };
      session = v;
    } else if (arg.startsWith("--session=") && arg.length > "--session=".length)
      session = arg.slice("--session=".length);
    else return { error: `Unknown option: ${arg}` };
  }
  if (paths.length === 0) return { error: "record needs at least one path" };
  if (paths.some((p) => p === "")) return { error: "an empty path" };
  return { paths, json, ...(session !== undefined ? { session } : {}) };
}

/** `path` made absolute, with symlinks resolved in its folder but not in its last name (a link is recorded as a link). */
function canonical(path: string): string {
  const abs = resolve(path);
  let dir = dirname(abs);
  const rest: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(dir), ...rest.reverse(), basename(abs));
    } catch {
      const parent = dirname(dir);
      if (parent === dir) return abs;
      rest.push(basename(dir));
      dir = parent;
    }
  }
}

/** The paths Git reports as changed under `rel` (modified, deleted, untracked; ignored files are not), or null. */
async function changedUnder(vault: string, rel: string, run: Runner): Promise<string[] | null> {
  const result = await run(
    ["git", "-c", "core.quotePath=false", "status", "--porcelain=v1", "-z", "--no-renames", "-uall", "--", rel],
    { cwd: vault, env: { GIT_LITERAL_PATHSPECS: "1" } },
  );
  if (result === null || result.code !== 0) return null;
  return result.stdout
    .split("\0")
    .filter((entry) => entry.length > 3)
    .map((entry) => entry.slice(3));
}

const exists = (path: string): boolean => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};

function textOf(path: string): string {
  try {
    const stat = lstatSync(path);
    return stat.isFile() && stat.size <= MAX_SCAN_BYTES ? readFileSync(path, "utf8") : "";
  } catch {
    return "";
  }
}

export async function recordCommand(
  args: readonly string[],
  vault: string,
  options: RecordOptions = {},
): Promise<CommandResult> {
  const parsed = parseRecordArgs(args);
  if ("error" in parsed) return { code: 2, out: `${parsed.error}\n\n${RECORD_USAGE}` };
  let root: string;
  try {
    root = realpathSync(vault);
  } catch {
    return { code: 2, out: `${vault}: not found` };
  }
  if (!exists(join(root, ".lares"))) return { code: 2, out: `lares record: not a Lares vault: ${root}` };
  const run = options.run ?? runProcess;
  const now = options.now ?? Date.now;
  const cwd = options.cwd ?? process.cwd();

  const chosen = resolveSession(root, parsed.session, options.env ?? process.env, now());
  if ("error" in chosen) return { code: 2, out: chosen.error };

  const recorded = new Set<string>();
  const unchanged: string[] = [];
  const problems: string[] = [];
  for (const arg of parsed.paths) {
    const target = canonical(resolve(cwd, arg));
    if (target === root) {
      problems.push(`${arg}: name the files or folders you changed, not the whole vault.`);
      continue;
    }
    const relative = relativeToVault(target, root, hostPathStyle());
    if (!relative.ok) {
      problems.push(`${arg}: outside the vault. Agents write only inside the vault.`);
      continue;
    }
    const rel = relative.path;
    if (/^workspaces(\/|$)/i.test(rel)) {
      problems.push("Workspace files are outside vault history.");
      continue;
    }
    if (insideNestedRepo(root, rel)) {
      problems.push(
        `${arg}: inside a separate Git repository in the vault, whose files are not in the vault's history. Move it out of the vault, or keep it under workspaces/ as an approved workspace (\`lares workspace add\`).`,
      );
      continue;
    }
    const present = exists(join(root, rel));
    const changed = await changedUnder(root, rel, run);
    if (changed === null) {
      problems.push("Cannot establish which paths changed. Check Git and retry.");
      continue;
    }
    const found = changed;
    if (found.length === 0) {
      if (present) unchanged.push(rel);
      else problems.push(`${arg}: not found, and Git reports no change there.`);
      continue;
    }
    // Git stores a repository inside the vault as a pointer, never its files: recording it would claim a history
    // the vault does not have. Git reports one as `dir/`, even with -uall.
    const nestedRepos = [...new Set(found.filter((path) => insideNestedRepo(root, path)))];
    if (nestedRepos.length > 0) {
      problems.push(
        `${nestedRepos.join(", ")}: a separate Git repository inside the vault. Its files would not be in the vault's history (Git stores only a pointer to it). Move it out of the vault, or keep it under workspaces/ as an approved workspace (\`lares workspace add\`).`,
      );
      continue;
    }
    for (const path of found) recorded.add(path);
  }
  const rels = [...recorded].sort();
  if (rels.length > MAX_RECORDED_PATHS)
    problems.push(
      `${rels.length} changed paths is more than ${MAX_RECORDED_PATHS}: record the files you changed, not a whole folder.`,
    );
  // The same rules as a file tool: where an agent may write, and the secret scan of what is there now.
  if (problems.length === 0)
    problems.push(
      ...writeProblems(root, [
        ...rels.map((path) => ({ path, content: textOf(join(root, path)) })),
        // A path with no change is refused for where it is (`.git`, framework code, sources) too, not scanned.
        ...unchanged.map((path) => ({ path })),
      ]),
    );
  if (problems.length > 0) {
    return { code: 1, out: `Nothing was recorded:\n${problems.map((p) => `- ${p}`).join("\n")}` };
  }
  if (rels.length === 0) {
    const out = `Nothing to record: ${unchanged.join(", ")} ${unchanged.length === 1 ? "has" : "have"} no changes.`;
    return { code: 0, out: parsed.json ? JSON.stringify({ session: chosen.session ?? null, recorded: [] }) : out };
  }

  await updateTurnState(root, chosen.session, (state) => recordWrites(root, state, rels), now);
  const entries = rels.map((path) => ({ path, state: fingerprint(root, path) === "deleted" ? "deleted" : "changed" }));
  const issues = await contractErrors(
    root,
    rels.filter((p) => exists(join(root, p))),
  );
  const listed = issues.map((i) => `- ${i.path}${i.line !== undefined ? `:${i.line}` : ""} ${i.code}: ${i.message}`);
  if (parsed.json) {
    return {
      code: issues.length === 0 ? 0 : 1,
      out: JSON.stringify({ session: chosen.session ?? null, recorded: entries, issues: listed }, null, 2),
    };
  }
  const who =
    chosen.session === undefined
      ? "with no agent session: the user commits them"
      : `for session ${chosen.session}: the commit at the end of its turn includes them`;
  const lines = [`Recorded ${rels.length} ${rels.length === 1 ? "path" : "paths"} ${who}.`];
  for (const e of entries) lines.push(`  ${e.path}${e.state === "deleted" ? " (deleted)" : ""}`);
  if (unchanged.length > 0) lines.push(`No changes to record: ${unchanged.join(", ")}.`);
  if (issues.length > 0)
    lines.push(
      "Contract issues in these files (the commit at the end of the turn is blocked until they are fixed):",
      ...listed,
    );
  return { code: issues.length === 0 ? 0 : 1, out: lines.join("\n") };
}
