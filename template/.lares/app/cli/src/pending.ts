/**
 * What Git says about recorded paths outside a commit: which already carry the owner's uncommitted changes before an
 * agent writes them (ADR 0017: never commit the owner's edits as the agent's), and which agent changes were left
 * uncommitted by a session that stopped before its turn ended (ADR 0017: `doctor`, `lares today` and the session start
 * report them).
 */
import type { Runner } from "./process.ts";
import { fingerprint, listSessions, readTurnState, samePath, type TurnState } from "./turn-state.ts";

/** Pending paths of a session idle for this long are reported as left behind (the agent or terminal closed midway). */
export const LEFT_PENDING_MS = 60 * 60 * 1000;

/**
 * The given vault-relative paths that have any uncommitted change (modified, staged, deleted or untracked; ignored
 * files are not), as Git reports them. Null when Git could not be read: callers then treat every path as changed.
 */
export async function uncommitted(vault: string, run: Runner, paths: readonly string[]): Promise<Set<string> | null> {
  if (paths.length === 0) return new Set();
  const result = await run(
    ["git", "-c", "core.quotePath=false", "status", "--porcelain=v1", "-z", "--no-renames", "-uall", "--", ...paths],
    { cwd: vault, env: { GIT_LITERAL_PATHSPECS: "1" } },
  );
  if (result === null || result.code !== 0) return null;
  const reported = result.stdout
    .split("\0")
    .filter((entry) => entry.length > 3)
    .map((entry) => entry.slice(3));
  // Git names a file the way it is stored; the path recorded may be the other Unicode form of the same name, and an
  // untracked folder is reported as `dir/`.
  const nfc = (p: string) => p.normalize("NFC");
  const covers = (r: string, p: string) =>
    samePath(r, p) || (r.endsWith("/") && (samePath(r.slice(0, -1), p) || nfc(p).startsWith(nfc(r))));
  return new Set(paths.filter((p) => reported.some((r) => covers(r, p))));
}

/** Agent changes still uncommitted in a session that has been idle for {@link LEFT_PENDING_MS} or longer. */
export interface LeftChanges {
  /** The session key, or null for changes recorded outside any agent session. */
  readonly session: string | null;
  /** Milliseconds since the epoch of the session's last activity, when known. */
  readonly seen?: number;
  readonly paths: readonly string[];
  /**
   * The paths that may hold someone else's uncommitted edits as well as the agent's: ones that already had changes
   * when the agent was about to write them (`pre-write` noted that), or that no longer are what the agent last left.
   * The end-of-turn commit never takes these, so neither resuming the session nor discarding them is advice Lares can
   * give. All of `paths` when Git could not be read.
   */
  readonly mixed: readonly string[];
  /** True when Git could not be read: the paths are the recorded ones, not checked. */
  readonly unchecked: boolean;
}

/**
 * Whether the path may hold edits that are not the agent's: it was marked by `pre-write` as already changed, or its
 * content is no longer what the agent last wrote. A mark on a path the session never recorded says nothing about
 * agent changes and is not looked at; a mark whose path is clean again never gets this far (it is not uncommitted).
 */
function maybeMixed(vault: string, state: TurnState, path: string): boolean {
  if ((state.before ?? []).some((q) => samePath(q, path))) return true;
  const recorded = Object.entries(state.written ?? {}).find(([q]) => samePath(q, path));
  // No fingerprint to compare with: nothing proves the content is the agent's.
  return recorded === undefined || recorded[1] !== fingerprint(vault, path);
}

/**
 * Sessions (other than `except`) whose recorded paths still have uncommitted changes and that have been idle long
 * enough that their turn probably ended without a commit. Paths the owner committed or reverted since are not listed.
 */
export async function leftChanges(vault: string, run: Runner, now: number, except?: string): Promise<LeftChanges[]> {
  const candidates: { session: string | null; seen?: number; paths: string[]; state: TurnState }[] = [];
  const add = (session: string | null, state: TurnState) => {
    if (session !== null && session === except) return;
    const paths = [...new Set(state.paths)].sort();
    if (paths.length === 0) return;
    if (state.seen !== undefined && now - state.seen < LEFT_PENDING_MS) return;
    candidates.push({ session, paths, state, ...(state.seen !== undefined ? { seen: state.seen } : {}) });
  };
  for (const s of listSessions(vault)) add(s.key, s.state);
  add(null, readTurnState(vault));
  const left: LeftChanges[] = [];
  for (const { state, ...c } of candidates) {
    const changed = await uncommitted(vault, run, c.paths);
    const paths = changed === null ? c.paths : c.paths.filter((p) => changed.has(p));
    if (paths.length === 0) continue;
    // Git that cannot be read says nothing about whose changes these are.
    const mixed = changed === null ? paths : paths.filter((p) => maybeMixed(vault, state, p));
    left.push({ ...c, paths, mixed, unchecked: changed === null });
  }
  return left;
}

/** `a, b, c and 4 more`. */
export function listPaths(paths: readonly string[], shown = 3): string {
  return paths.length > shown
    ? `${paths.slice(0, shown).join(", ")} and ${paths.length - shown} more`
    : paths.join(", ");
}

/**
 * What Lares can say about one session's left changes, for doctor, `lares today` and the session start (no final
 * period: callers add their own punctuation). The advice follows what is known about the paths:
 * - Git unreadable: nothing is known, so only "check `git status` and `git diff`".
 * - Some paths may hold the owner's edits: review them with `git diff`; never "discard", and never "resume to commit",
 *   because the end-of-turn commit leaves such paths alone.
 * - Only the agent's own changes, from a real session: commit them, or resume that session to let its turn end commit
 *   them. Changes recorded outside any session have no session to resume.
 * Discarding is never suggested: nothing here can show that no edit of the owner's is among them.
 */
export function describeLeft(left: LeftChanges): string {
  const who = left.session === null ? "written outside any agent session" : `written by agent session ${left.session}`;
  const when =
    left.seen === undefined
      ? ""
      : `, last active ${new Date(left.seen).toISOString().slice(0, 16).replace("T", " ")} UTC`;
  const n = left.paths.length;
  const head = `${n} ${n === 1 ? "path" : "paths"} ${who}${when} ${n === 1 ? "is" : "are"} not committed: ${listPaths(left.paths)}`;
  if (left.unchecked)
    return `${head}. Git could not be read, so Lares can't tell which still have changes or whether they are all the agent's. Check \`git status\` and \`git diff\`, and commit what you want yourself`;
  if (left.mixed.length > 0) {
    const m = left.mixed.length;
    return `${head}. ${listPaths(left.mixed)} ${m === 1 ? "may" : "may each"} also hold your own uncommitted edits (${m === 1 ? "it" : "they"} had changes before the agent wrote, or changed since), so the automatic commit leaves ${m === 1 ? "it" : "them"} alone. Review with \`git diff\` and commit what you want yourself; don't discard anything unreviewed`;
  }
  return left.session === null
    ? `${head}. Review with \`git diff\` and commit them yourself`
    : `${head}. Review with \`git diff\` and commit them yourself, or resume that session to let its turn end commit them`;
}
