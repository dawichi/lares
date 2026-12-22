/**
 * Black-box tests for the turn-end commit under slow, cut and racing conditions (a slow Git floor, a commit that
 * lands but is reported as null, a process killed mid-commit, the user staging or committing at the same time).
 *
 * Nothing here reads the implementation. Each test sets up a real Git vault, drives `hook("post-write")` and
 * `hook("turn-end")` the way an agent adapter does, and then checks what Git holds: HEAD, the real index (the staged
 * blobs), the working files and the next turn's behavior. Two seams make the failures deterministic without long
 * sleeps:
 *
 * - an injected `Runner` that stands in for the clock: a commit that "takes N ms" finishes only if the timeout
 *   passed to it is at least N ms, and otherwise is cut before or after Git moved HEAD, as `runProcess` would;
 * - small hook scripts in the vault's `.lares/hooks` that act while the commit runs (the user stages, another commit
 *   lands) or that hold a commit open until the test kills the process.
 *
 * The environment (HOME, TMPDIR) is isolated for the whole file and every file is invented data.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { COMMIT_LOCK_WAIT_MS, type HookDecision, hook } from "../src/hook.ts";
import { PROBE_TIMEOUT_MS, type Runner, runProcess } from "../src/process.ts";
import { fullVault, git, LARES_DIR, tempVault, write } from "./git-vault.ts";

// ---------------------------------------------------------------------------------------------------------------
// Isolation: a private HOME and TMPDIR for the whole file, restored afterwards.

const ENV_KEYS = ["HOME", "USERPROFILE", "TMPDIR", "TEMP", "TMP", "XDG_CONFIG_HOME", "XDG_CACHE_HOME"] as const;
const savedEnv = new Map<string, string | undefined>();
let sandbox = "";

beforeAll(() => {
  for (const key of ENV_KEYS) savedEnv.set(key, process.env[key]);
  sandbox = realpathSync(mkdtempSync(join(tmpdir(), "lares-turn-end-")));
  const home = join(sandbox, "home");
  const temp = join(sandbox, "tmp");
  mkdirSync(home);
  mkdirSync(temp);
  for (const key of ["HOME", "USERPROFILE", "XDG_CONFIG_HOME", "XDG_CACHE_HOME"]) process.env[key] = home;
  for (const key of ["TMPDIR", "TEMP", "TMP"]) process.env[key] = temp;
});

afterAll(() => {
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(sandbox, { recursive: true, force: true });
});

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

// ---------------------------------------------------------------------------------------------------------------
// A vault whose Git hooks can be scripted from outside the repository.

interface Rig {
  readonly dir: string;
  /** A folder outside the vault holding the scripts the vault's hooks run (and the test's marker files). */
  readonly ctl: string;
}

const shPath = (path: string) => path.replaceAll("\\", "/");
const HOOK_NAMES = ["pre-commit", "post-commit"] as const;

/** A hook that does nothing until the test writes `<ctl>/<name>.sh`, then runs that script in the hook's shell. */
function dispatcher(ctl: string, name: string): string {
  return `#!/bin/sh\nCTL='${shPath(ctl)}'\n[ -s "$CTL/${name}.sh" ] && . "$CTL/${name}.sh"\nexit 0\n`;
}

/** A tracked, clean vault with one note, hooks installed, and no scripts armed. */
function rig(): Rig {
  const v = tempVault();
  cleanups.push(v.cleanup);
  const ctl = mkdtempSync(join(tmpdir(), "ctl-"));
  for (const name of HOOK_NAMES) {
    write(v.dir, `.lares/hooks/${name}`, dispatcher(ctl, name));
    chmodSync(join(v.dir, `.lares/hooks/${name}`), 0o755);
  }
  write(v.dir, "notes/existing.md", "# Existing\n");
  write(v.dir, "notes/old.md", "# Old\n");
  git(v.dir, "add", "-A");
  git(v.dir, "commit", "-q", "-m", "init");
  return { dir: v.dir, ctl };
}

function arm(r: Rig, name: (typeof HOOK_NAMES)[number], body: string): void {
  writeFileSync(join(r.ctl, `${name}.sh`), `${body}\n`);
}

/** Runs the commands with the hook's index variables removed, so they act on the real index like the user does. */
const AS_USER = "env -u GIT_INDEX_FILE -u GIT_DIR -u GIT_WORK_TREE -u GIT_PREFIX";

// ---------------------------------------------------------------------------------------------------------------
// Driving the hooks

const SESSION = "s1";

async function agentWrites(dir: string, path: string, content: string, session = SESSION): Promise<void> {
  write(dir, path, content);
  await agentTouched(dir, path, session);
}

async function agentTouched(dir: string, path: string, session = SESSION): Promise<void> {
  const result = await hook("post-write", JSON.stringify({ session, paths: [path] }), { vault: dir });
  expect(result.code).toBe(0);
}

async function agentDeletes(dir: string, path: string, session = SESSION): Promise<void> {
  rmSync(join(dir, path));
  await agentTouched(dir, path, session);
}

function said(decision: HookDecision): string {
  if (decision.decision === "deny" || decision.decision === "continue") return decision.reason;
  if (decision.decision === "done") return [decision.reason ?? "", decision.context ?? ""].join("\n");
  return [decision.context ?? "", decision.feedback ?? ""].join("\n");
}

async function turnEnd(
  dir: string,
  run?: Runner,
  input: { session?: string; continued?: boolean } = {},
): Promise<{ decision: HookDecision; text: string }> {
  const result = await hook("turn-end", JSON.stringify({ session: SESSION, ...input }), {
    vault: dir,
    ...(run === undefined ? {} : { run }),
  });
  expect(result.code).toBe(0);
  const decision = JSON.parse(result.out) as HookDecision;
  return { decision, text: said(decision) };
}

// ---------------------------------------------------------------------------------------------------------------
// The Runner seam. A fault decides what a `git commit` does given the timeout it was given.

type Fault = (ctx: { readonly requestedMs: number; readonly real: () => ReturnType<Runner> }) => ReturnType<Runner>;

/** Generous: the real commit in these tests finishes in well under a second; the clock is virtual. */
const REAL_COMMIT_MS = 60_000;

/** The commit never gets to move HEAD: the process is stopped while the pre-commit floor runs. */
const cutBeforeLanding: Fault = async () => null;
/** Git moves HEAD, then the process is stopped (a slow post-commit hook, or the agent's hook timeout). */
const cutAfterLanding: Fault = async ({ real }) => {
  await real();
  return null;
};
/** A floor that takes `takesMs`: finishes if the timeout allows it, otherwise is cut at the timeout. */
const slowFloor =
  (takesMs: number, cut: Fault = cutBeforeLanding): Fault =>
  (ctx) =>
    takesMs <= ctx.requestedMs ? ctx.real() : cut(ctx);

interface Seen {
  readonly sub: string;
  readonly timeoutMs: number | undefined;
  readonly temporaryIndex: boolean;
}

function subcommand(cmd: readonly string[]): string {
  let i = 1;
  while (i < cmd.length) {
    const arg = cmd[i] ?? "";
    if (arg === "-c" || arg === "-C") i += 2;
    else if (arg.startsWith("-")) i += 1;
    else return arg;
  }
  return "";
}

function faultRunner(fault: Fault | null) {
  const seen: Seen[] = [];
  const run: Runner = async (cmd, options = {}) => {
    const isGit = /^git(\.exe)?$/i.test(cmd[0] ?? "");
    const sub = isGit ? subcommand(cmd) : "";
    seen.push({
      sub,
      timeoutMs: options.timeoutMs,
      temporaryIndex: options.env?.["GIT_INDEX_FILE"] !== undefined,
    });
    if (sub !== "commit" || fault === null) return runProcess(cmd, options);
    const requestedMs = options.timeoutMs ?? PROBE_TIMEOUT_MS;
    return fault({ requestedMs, real: () => runProcess(cmd, { ...options, timeoutMs: REAL_COMMIT_MS }) });
  };
  return {
    run,
    commits: () => seen.filter((s) => s.sub === "commit"),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// What Git holds

interface Snap {
  readonly head: string;
  readonly count: number;
  /** Every staged entry: mode, blob and path (the real index). */
  readonly index: string;
  readonly status: string;
}

const text = (out: string) => out.trim();

function snap(dir: string): Snap {
  return {
    head: text(git(dir, "rev-parse", "HEAD")),
    count: Number(text(git(dir, "rev-list", "--count", "HEAD"))),
    index: git(dir, "-c", "core.quotePath=false", "ls-files", "-s"),
    status: git(dir, "-c", "core.quotePath=false", "status", "--porcelain", "--untracked-files=all"),
  };
}

const status = (dir: string) =>
  git(dir, "-c", "core.quotePath=false", "status", "--porcelain", "--untracked-files=all");

/** The blob the real index holds for a path (null when the path is not staged as present). */
function stagedBlob(dir: string, path: string): string | null {
  const out = git(dir, "-c", "core.quotePath=false", "ls-files", "-s", "--", path);
  return out.trim() === "" ? null : (out.split(/\s+/)[1] ?? null);
}

function headBlob(dir: string, path: string): string | null {
  const out = Bun.spawnSync(["git", "rev-parse", "--verify", "-q", `HEAD:${path}`], { cwd: dir, env: process.env });
  return out.exitCode === 0 ? text(out.stdout.toString()) : null;
}

/** The blob Git would store for the file as it is on disk now. */
const diskBlob = (dir: string, path: string) => text(git(dir, "hash-object", "--", path));

const commitsTouching = (dir: string, path: string) =>
  text(git(dir, "log", "--format=%H", "--", path))
    .split("\n")
    .filter((l) => l !== "").length;

const committedPaths = (dir: string, rev = "HEAD") =>
  git(dir, "-c", "core.quotePath=false", "show", "--name-status", "--format=", rev)
    .split("\n")
    .filter((l) => l !== "")
    .sort();

/** After a landed commit nothing is left staged: a plain `git commit` could not undo it. */
function expectIndexMatchesHead(dir: string, except: readonly string[] = []): void {
  const cached = git(dir, "-c", "core.quotePath=false", "diff", "--cached", "--name-status")
    .split("\n")
    .filter((l) => l !== "" && !except.some((p) => l.endsWith(`\t${p}`)));
  expect(cached).toEqual([]);
}

const MISLEADING = /blocked|fix these issues|could not be run|staged themselves/i;
const SAYS_TIMEOUT = /timed out|time out|timeout|did not finish|too long|taking longer/i;

// ---------------------------------------------------------------------------------------------------------------
// The agent adapters' budget for the whole turn-end hook

function stopBudgetsMs(): number[] {
  const budgets: number[] = [];
  for (const file of ["claude-code/settings.json", "codex/hooks.json"]) {
    const config = JSON.parse(readFileSync(join(LARES_DIR, "adapters", file), "utf8")) as {
      hooks: { Stop: { hooks: { timeout: number }[] }[] };
    };
    for (const group of config.hooks.Stop) for (const h of group.hooks) budgets.push(h.timeout * 1000);
  }
  return budgets;
}

// ===============================================================================================================

describe("the commit gets more than the probe timeout", () => {
  test("the adapters give the turn-end hook a known budget", () => {
    const budgets = stopBudgetsMs();
    expect(budgets.length).toBe(2);
    for (const b of budgets) expect(b).toBeGreaterThan(PROBE_TIMEOUT_MS);
  });

  test("the commit is not run with the 5 s probe default", async () => {
    const r = rig();
    await agentWrites(r.dir, "notes/a.md", "# A\n");
    const f = faultRunner(null);
    await turnEnd(r.dir, f.run);
    const commits = f.commits();
    expect(commits.length).toBe(1);
    expect(commits[0]?.timeoutMs).toBeDefined();
    expect(commits[0]?.timeoutMs).toBeGreaterThan(PROBE_TIMEOUT_MS);
    expect(Number.isFinite(commits[0]?.timeoutMs)).toBe(true);
  });

  test("the lock wait plus the commit timeout fits inside every adapter's turn-end budget", async () => {
    const r = rig();
    await agentWrites(r.dir, "notes/a.md", "# A\n");
    const f = faultRunner(null);
    await turnEnd(r.dir, f.run);
    const timeout = f.commits()[0]?.timeoutMs;
    expect(timeout).toBeDefined(); // the 5 s default would pass the budget trivially
    expect(timeout).toBeGreaterThan(PROBE_TIMEOUT_MS);
    for (const budget of stopBudgetsMs()) expect(COMMIT_LOCK_WAIT_MS + (timeout ?? 0)).toBeLessThanOrEqual(budget);
  });

  // Windows reported 4 to 5 s for the floor alone; the commit as a whole is longer.
  for (const takesMs of [4_800, 5_500, 6_000, 30_000]) {
    test(`a floor that takes ${takesMs} ms still commits on the first turn, and the repository is clean`, async () => {
      const r = rig();
      await agentWrites(r.dir, "notes/a.md", "# A\n");
      const before = snap(r.dir);
      const f = faultRunner(slowFloor(takesMs));
      const { decision, text: reason } = await turnEnd(r.dir, f.run);
      expect(decision.decision).toBe("done");
      expect(reason).not.toMatch(MISLEADING);
      const after = snap(r.dir);
      expect(after.count).toBe(before.count + 1);
      expect(headBlob(r.dir, "notes/a.md")).toBe(diskBlob(r.dir, "notes/a.md"));
      expect(status(r.dir)).toBe("");
      expectIndexMatchesHead(r.dir);
      expect(f.commits().length).toBe(1);
    });
  }

  test("the same slow floor is also fine when the slowness is after HEAD moved (a slow post-commit)", async () => {
    const r = rig();
    await agentWrites(r.dir, "notes/a.md", "# A\n");
    const before = snap(r.dir);
    const f = faultRunner(slowFloor(6_000, cutAfterLanding));
    const { decision } = await turnEnd(r.dir, f.run);
    expect(decision.decision).toBe("done");
    expect(snap(r.dir).count).toBe(before.count + 1);
    expect(status(r.dir)).toBe("");
  });
});

// ===============================================================================================================

describe("a commit stopped before it landed", () => {
  test("leaves HEAD, the real index and the files exactly as they were", async () => {
    const r = rig();
    // The user has an unrelated staged change and another unstaged one.
    write(r.dir, "notes/user.md", "# User, staged\n");
    git(r.dir, "add", "notes/user.md");
    write(r.dir, "notes/old.md", "# Old, edited by the user\n");
    await agentWrites(r.dir, "notes/a.md", "# A\n");
    const before = snap(r.dir);
    const stagedBefore = git(r.dir, "diff", "--cached", "--raw");

    const f = faultRunner(cutBeforeLanding);
    const { decision } = await turnEnd(r.dir, f.run);
    expect(["continue", "done"]).toContain(decision.decision);

    expect(snap(r.dir)).toEqual(before);
    expect(git(r.dir, "diff", "--cached", "--raw")).toBe(stagedBefore);
    expect(stagedBlob(r.dir, "notes/user.md")).toBe(diskBlob(r.dir, "notes/user.md"));
    expect(readFileSync(join(r.dir, "notes/a.md"), "utf8")).toBe("# A\n");
    expect(readFileSync(join(r.dir, "notes/old.md"), "utf8")).toBe("# Old, edited by the user\n");
    expect(headBlob(r.dir, "notes/a.md")).toBeNull();
    expect(existsSync(join(r.dir, ".git/index.lock"))).toBe(false);
  });

  test("tells the agent it timed out, and does not ask it to fix anything", async () => {
    const r = rig();
    await agentWrites(r.dir, "notes/a.md", "# A\n");
    const f = faultRunner(cutBeforeLanding);
    const { text: reason } = await turnEnd(r.dir, f.run);
    expect(reason).toMatch(SAYS_TIMEOUT);
    expect(reason).not.toMatch(MISLEADING);
  });

  test("does not count the file as the user's own staging on later turns", async () => {
    const r = rig();
    await agentWrites(r.dir, "notes/a.md", "# A\n");
    const f = faultRunner(cutBeforeLanding);
    const first = await turnEnd(r.dir, f.run);
    const second = await turnEnd(r.dir, f.run, { continued: first.decision.decision === "continue" });
    expect(second.text).not.toMatch(/staged themselves/i);
    expect(second.text).not.toMatch(/blocked|fix these issues|could not be run/i);
  });

  test("keeps the paths pending: the next turn commits them once", async () => {
    const r = rig();
    write(r.dir, "notes/user.md", "# User, staged\n");
    git(r.dir, "add", "notes/user.md");
    await agentWrites(r.dir, "notes/a.md", "# A\n");
    const first = await turnEnd(r.dir, faultRunner(cutBeforeLanding).run);
    const before = snap(r.dir);

    const next = await turnEnd(r.dir, faultRunner(null).run, { continued: first.decision.decision === "continue" });
    expect(next.decision.decision).toBe("done");
    const after = snap(r.dir);
    expect(after.count).toBe(before.count + 1);
    expect(committedPaths(r.dir)).toEqual(["A\tnotes/a.md"]);
    expect(headBlob(r.dir, "notes/a.md")).toBe(diskBlob(r.dir, "notes/a.md"));
    // The user's staging is still theirs, still staged, and was not committed.
    expect(headBlob(r.dir, "notes/user.md")).toBeNull();
    expect(stagedBlob(r.dir, "notes/user.md")).toBe(diskBlob(r.dir, "notes/user.md"));
    expect(commitsTouching(r.dir, "notes/a.md")).toBe(1);
  });

  test("an edit and a deletion are kept pending too, and land once", async () => {
    const r = rig();
    await agentWrites(r.dir, "notes/existing.md", "# Existing\n\nMore.\n");
    await agentDeletes(r.dir, "notes/old.md");
    await turnEnd(r.dir, faultRunner(cutBeforeLanding).run);
    expect(headBlob(r.dir, "notes/old.md")).not.toBeNull();
    const before = snap(r.dir);
    await turnEnd(r.dir, faultRunner(null).run);
    expect(snap(r.dir).count).toBe(before.count + 1);
    expect(headBlob(r.dir, "notes/old.md")).toBeNull();
    expect(headBlob(r.dir, "notes/existing.md")).toBe(diskBlob(r.dir, "notes/existing.md"));
    expect(status(r.dir)).toBe("");
  });
});

// ===============================================================================================================

describe("a commit that landed but was reported as stopped", () => {
  async function landedThenCut(r: Rig, session = SESSION) {
    const f = faultRunner(cutAfterLanding);
    return turnEnd(r.dir, f.run, { session });
  }

  test("a new file: committed once, nothing left staged, the status is clean", async () => {
    const r = rig();
    await agentWrites(r.dir, "notes/a.md", "# A\n");
    const before = snap(r.dir);
    const { decision, text: reason } = await landedThenCut(r);
    const after = snap(r.dir);

    expect(after.count).toBe(before.count + 1);
    expect(committedPaths(r.dir)).toEqual(["A\tnotes/a.md"]);
    expect(headBlob(r.dir, "notes/a.md")).toBe(diskBlob(r.dir, "notes/a.md"));
    expect(stagedBlob(r.dir, "notes/a.md")).toBe(headBlob(r.dir, "notes/a.md"));
    expect(status(r.dir)).toBe("");
    expectIndexMatchesHead(r.dir);
    expect(readFileSync(join(r.dir, "notes/a.md"), "utf8")).toBe("# A\n");

    // It is a commit, so the agent is not told that nothing happened.
    expect(decision.decision).toBe("done");
    expect(reason).not.toMatch(MISLEADING);
  });

  test("an edited file: the index holds the new content, not the old one", async () => {
    const r = rig();
    await agentWrites(r.dir, "notes/existing.md", "# Existing\n\nEdited by the agent.\n");
    const before = snap(r.dir);
    await landedThenCut(r);
    expect(snap(r.dir).count).toBe(before.count + 1);
    expect(headBlob(r.dir, "notes/existing.md")).toBe(diskBlob(r.dir, "notes/existing.md"));
    expect(stagedBlob(r.dir, "notes/existing.md")).toBe(headBlob(r.dir, "notes/existing.md"));
    expect(status(r.dir)).toBe("");
  });

  test("a deleted file: the index does not bring it back", async () => {
    const r = rig();
    await agentDeletes(r.dir, "notes/old.md");
    const before = snap(r.dir);
    await landedThenCut(r);
    expect(snap(r.dir).count).toBe(before.count + 1);
    expect(committedPaths(r.dir)).toEqual(["D\tnotes/old.md"]);
    expect(headBlob(r.dir, "notes/old.md")).toBeNull();
    expect(stagedBlob(r.dir, "notes/old.md")).toBeNull();
    expect(existsSync(join(r.dir, "notes/old.md"))).toBe(false);
    expect(status(r.dir)).toBe("");
  });

  test("a mix of paths, including spaces and non-ASCII names in a new folder", async () => {
    const r = rig();
    await agentWrites(r.dir, "notes/existing.md", "# Existing\n\nEdited.\n");
    await agentDeletes(r.dir, "notes/old.md");
    await agentWrites(r.dir, "areas/health/Año nuevo plan.md", "# Plan\n");
    await agentWrites(r.dir, "areas/health/sleep log (draft).md", "# Sleep\n");
    const before = snap(r.dir);
    await landedThenCut(r);
    expect(snap(r.dir).count).toBe(before.count + 1);
    expect(status(r.dir)).toBe("");
    expectIndexMatchesHead(r.dir);
    for (const p of ["notes/existing.md", "areas/health/Año nuevo plan.md", "areas/health/sleep log (draft).md"]) {
      expect(headBlob(r.dir, p)).toBe(diskBlob(r.dir, p));
      expect(stagedBlob(r.dir, p)).toBe(headBlob(r.dir, p));
    }
  });

  test("the next turn finds nothing to do: no second commit, no claim about the user's staging", async () => {
    const r = rig();
    await agentWrites(r.dir, "notes/a.md", "# A\n");
    await landedThenCut(r);
    const settled = snap(r.dir);

    for (const continued of [false, true]) {
      const next = await turnEnd(r.dir, faultRunner(null).run, { continued });
      expect(next.text).not.toMatch(/staged themselves/i);
      expect(next.text).not.toMatch(MISLEADING);
      expect(snap(r.dir)).toEqual(settled);
    }
    expect(commitsTouching(r.dir, "notes/a.md")).toBe(1);
  });

  test("a plain `git commit` by the user afterwards cannot undo the automatic commit", async () => {
    const r = rig();
    await agentWrites(r.dir, "notes/a.md", "# A\n");
    await landedThenCut(r);
    write(r.dir, "notes/user.md", "# User\n");
    git(r.dir, "add", "notes/user.md");
    git(r.dir, "commit", "-q", "-m", "user commit");
    expect(committedPaths(r.dir)).toEqual(["A\tnotes/user.md"]);
    expect(headBlob(r.dir, "notes/a.md")).toBe(diskBlob(r.dir, "notes/a.md"));
    expect(readFileSync(join(r.dir, "notes/a.md"), "utf8")).toBe("# A\n");
    expect(status(r.dir)).toBe("");
  });

  test("a slow post-commit hook that really outlives the timeout leaves the same clean state", async () => {
    const r = rig();
    arm(r, "post-commit", ': > "$CTL/post-commit-ran"');
    await agentWrites(r.dir, "notes/a.md", "# A\n");
    const before = snap(r.dir);
    await turnEnd(r.dir, faultRunner(slowFloor(10 * 60_000, cutAfterLanding)).run);
    expect(existsSync(join(r.ctl, "post-commit-ran"))).toBe(true);
    expect(snap(r.dir).count).toBe(before.count + 1);
    expect(status(r.dir)).toBe("");
  });

  test("the user's own unrelated staging made while the commit ran is kept as it was", async () => {
    const r = rig();
    arm(
      r,
      "pre-commit",
      `[ -e "$CTL/fired" ] && exit 0\n: > "$CTL/fired"\nprintf '# User, staged during the commit\\n' > notes/user.md\n${AS_USER} git add notes/user.md`,
    );
    await agentWrites(r.dir, "notes/a.md", "# A\n");
    const before = snap(r.dir);
    await landedThenCut(r);

    expect(snap(r.dir).count).toBe(before.count + 1);
    expect(committedPaths(r.dir)).toEqual(["A\tnotes/a.md"]);
    expect(stagedBlob(r.dir, "notes/a.md")).toBe(headBlob(r.dir, "notes/a.md"));
    expect(headBlob(r.dir, "notes/user.md")).toBeNull();
    expect(stagedBlob(r.dir, "notes/user.md")).toBe(diskBlob(r.dir, "notes/user.md"));
    expect(status(r.dir)).toBe("A  notes/user.md\n");
  });
});

// ===============================================================================================================

describe("the user acts while the commit runs", () => {
  test("staging an unrelated file: the commit holds only the agent's file and the staging survives", async () => {
    const r = rig();
    arm(
      r,
      "pre-commit",
      `[ -e "$CTL/fired" ] && exit 0\n: > "$CTL/fired"\nprintf '# User\\n' > notes/user.md\n${AS_USER} git add notes/user.md`,
    );
    await agentWrites(r.dir, "notes/a.md", "# A\n");
    const before = snap(r.dir);
    const { decision } = await turnEnd(r.dir, faultRunner(null).run);

    expect(existsSync(join(r.ctl, "fired"))).toBe(true);
    expect(decision.decision).toBe("done");
    expect(snap(r.dir).count).toBe(before.count + 1);
    expect(committedPaths(r.dir)).toEqual(["A\tnotes/a.md"]);
    expect(stagedBlob(r.dir, "notes/user.md")).toBe(diskBlob(r.dir, "notes/user.md"));
    expect(headBlob(r.dir, "notes/user.md")).toBeNull();
    expect(status(r.dir)).toBe("A  notes/user.md\n");

    // The next turn must leave it alone and not commit it.
    const next = await turnEnd(r.dir, faultRunner(null).run);
    expect(next.text).not.toMatch(/staged themselves/i);
    expect(snap(r.dir).count).toBe(before.count + 1);
    expect(stagedBlob(r.dir, "notes/user.md")).toBe(diskBlob(r.dir, "notes/user.md"));
  });

  test("staging a different version of the same path: the commit has the agent's text, the staging is kept", async () => {
    const r = rig();
    arm(
      r,
      "pre-commit",
      `[ -e "$CTL/fired" ] && exit 0\n: > "$CTL/fired"\nprintf '# A, rewritten by the user\\n' > notes/a.md\n${AS_USER} git add notes/a.md`,
    );
    await agentWrites(r.dir, "notes/a.md", "# A\n");
    const agentsBlob = diskBlob(r.dir, "notes/a.md");
    const before = snap(r.dir);
    await turnEnd(r.dir, faultRunner(null).run);

    expect(existsSync(join(r.ctl, "fired"))).toBe(true);
    expect(snap(r.dir).count).toBe(before.count + 1);
    expect(headBlob(r.dir, "notes/a.md")).toBe(agentsBlob);
    // The working file is the user's, and so is what they staged.
    expect(readFileSync(join(r.dir, "notes/a.md"), "utf8")).toBe("# A, rewritten by the user\n");
    expect(stagedBlob(r.dir, "notes/a.md")).toBe(diskBlob(r.dir, "notes/a.md"));
    expect(stagedBlob(r.dir, "notes/a.md")).not.toBe(headBlob(r.dir, "notes/a.md"));
    expect(status(r.dir)).toBe("M  notes/a.md\n");
  });

  test("staging a different version of the same path, then the commit is cut after landing", async () => {
    const r = rig();
    arm(
      r,
      "pre-commit",
      `[ -e "$CTL/fired" ] && exit 0\n: > "$CTL/fired"\nprintf '# A, rewritten by the user\\n' > notes/a.md\n${AS_USER} git add notes/a.md`,
    );
    await agentWrites(r.dir, "notes/a.md", "# A\n");
    const agentsBlob = diskBlob(r.dir, "notes/a.md");
    const before = snap(r.dir);
    await turnEnd(r.dir, faultRunner(cutAfterLanding).run);

    expect(snap(r.dir).count).toBe(before.count + 1);
    expect(headBlob(r.dir, "notes/a.md")).toBe(agentsBlob);
    expect(readFileSync(join(r.dir, "notes/a.md"), "utf8")).toBe("# A, rewritten by the user\n");
    expect(stagedBlob(r.dir, "notes/a.md")).toBe(diskBlob(r.dir, "notes/a.md"));
  });

  test("a commit by someone else moves HEAD meanwhile: nothing is lost, reverted or told to the agent as a failure", async () => {
    const r = rig();
    arm(
      r,
      "pre-commit",
      [
        `[ -e "$CTL/fired" ] && exit 0`,
        `: > "$CTL/fired"`,
        `printf '# Other\\n' > notes/other.md`,
        `${AS_USER} git add notes/other.md`,
        `${AS_USER} git commit -q -m "unrelated commit"`,
      ].join("\n"),
    );
    await agentWrites(r.dir, "notes/a.md", "# A\n");
    const before = snap(r.dir);
    const first = await turnEnd(r.dir, faultRunner(null).run);

    expect(existsSync(join(r.ctl, "fired"))).toBe(true);
    // The other commit is kept, and the agent is not told to fix something that is not wrong.
    expect(text(git(r.dir, "log", "--format=%s"))).toContain("unrelated commit");
    expect(headBlob(r.dir, "notes/other.md")).not.toBeNull();
    expect(first.text).not.toMatch(MISLEADING);

    // Whether the agent's commit was rebuilt in this turn or is left for the next, it ends up committed once.
    if (headBlob(r.dir, "notes/a.md") === null) {
      await turnEnd(r.dir, faultRunner(null).run, { continued: first.decision.decision === "continue" });
    }
    expect(snap(r.dir).count).toBe(before.count + 2);
    expect(headBlob(r.dir, "notes/a.md")).toBe(diskBlob(r.dir, "notes/a.md"));
    expect(headBlob(r.dir, "notes/other.md")).not.toBeNull();
    expect(commitsTouching(r.dir, "notes/a.md")).toBe(1);
    expect(commitsTouching(r.dir, "notes/other.md")).toBe(1);
    expect(status(r.dir)).toBe("");
    expectIndexMatchesHead(r.dir);
  });

  test("an unrelated commit lands while the agent's commit is stopped: the agent's file is still committed later", async () => {
    const r = rig();
    await agentWrites(r.dir, "notes/a.md", "# A\n");
    const f = faultRunner(async () => {
      write(r.dir, "notes/other.md", "# Other\n");
      git(r.dir, "add", "notes/other.md");
      git(r.dir, "commit", "-q", "-m", "unrelated commit");
      return null;
    });
    const first = await turnEnd(r.dir, f.run);
    // HEAD moved, but not to the agent's commit: its file must not be taken for committed.
    expect(headBlob(r.dir, "notes/a.md")).toBeNull();
    expect(status(r.dir)).toBe("?? notes/a.md\n");
    expect(first.text).not.toMatch(/staged themselves/i);

    const before = snap(r.dir);
    await turnEnd(r.dir, faultRunner(null).run, { continued: first.decision.decision === "continue" });
    expect(snap(r.dir).count).toBe(before.count + 1);
    expect(headBlob(r.dir, "notes/a.md")).toBe(diskBlob(r.dir, "notes/a.md"));
    expect(headBlob(r.dir, "notes/other.md")).not.toBeNull();
    expect(commitsTouching(r.dir, "notes/a.md")).toBe(1);
    expect(status(r.dir)).toBe("");
  });
});

// ===============================================================================================================

describe("the process is killed while the commit is in progress", () => {
  const HOOK_SRC = join(import.meta.dir, "../src/hook.ts");

  async function waitFor(what: string, ready: () => boolean, ms = 20_000): Promise<void> {
    const deadline = Date.now() + ms;
    while (!ready()) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
      await Bun.sleep(20);
    }
  }

  /** A real turn-end in its own process, as an agent adapter starts it. */
  function startTurnEnd(dir: string) {
    const code = [
      `import { hook } from ${JSON.stringify(pathToFileURL(HOOK_SRC).href)};`,
      `const result = await hook("turn-end", JSON.stringify({ session: ${JSON.stringify(SESSION)} }), { vault: ${JSON.stringify(dir)} });`,
      "process.stdout.write(result.out);",
    ].join("\n");
    return Bun.spawn([process.execPath, "--eval", code], {
      cwd: import.meta.dir,
      env: { ...process.env },
      stdout: "pipe",
      stderr: "pipe",
    });
  }

  /** Holds a commit open until `<ctl>/release` exists (a bounded wait, so a lost test cannot leave it running). */
  const HOLD = (marker: string) =>
    [
      `: > "$CTL/${marker}"`,
      "n=0",
      'while [ ! -e "$CTL/release" ] && [ "$n" -lt 400 ]; do sleep 0.05; n=$((n+1)); done',
    ].join("\n");

  /**
   * A kill can leave the dead holder's lock file behind. The tests below that are about the Git state clear it the
   * way its message tells a person to, so they do not depend on how the lock policy treats a dead holder; one test
   * further down does not clear it.
   */
  function clearDeadHolderLock(dir: string): void {
    const state = join(dir, ".lares/state");
    for (const name of readdirSync(state).filter((n) => n.endsWith(".lock"))) {
      const pid = Number(readFileSync(join(state, name), "utf8").split("\n")[0]);
      expect(Number.isInteger(pid) && pid > 0).toBe(true);
      expect(() => process.kill(pid, 0)).toThrow(); // the holder is gone
      rmSync(join(state, name));
    }
  }

  async function killAfterLanding(r: Rig): Promise<void> {
    arm(r, "post-commit", `${HOLD("landed")}\n: > "$CTL/post-commit-done"`);
    const child = startTurnEnd(r.dir);
    await waitFor("the commit to land", () => existsSync(join(r.ctl, "landed")));
    child.kill("SIGKILL");
    await child.exited;
    expect(child.signalCode).not.toBeNull();
    writeFileSync(join(r.ctl, "release"), "");
    await waitFor("the held hook to finish", () => existsSync(join(r.ctl, "post-commit-done")));
    await Bun.sleep(150); // the orphaned git process exits right after its last hook
  }

  async function killBeforeLanding(r: Rig): Promise<void> {
    arm(
      r,
      "pre-commit",
      [
        'if [ "$(cat "$CTL/pre-mode" 2>/dev/null)" = hold ]; then',
        HOLD("entered"),
        '  printf pass > "$CTL/pre-mode"',
        '  : > "$CTL/aborted"',
        "  exit 1",
        "fi",
      ].join("\n"),
    );
    writeFileSync(join(r.ctl, "pre-mode"), "hold");
    const child = startTurnEnd(r.dir);
    await waitFor("the floor to start", () => existsSync(join(r.ctl, "entered")));
    child.kill("SIGKILL");
    await child.exited;
    expect(child.signalCode).not.toBeNull();
    writeFileSync(join(r.ctl, "release"), "");
    await waitFor("the held floor to abort", () => existsSync(join(r.ctl, "aborted")));
    await Bun.sleep(150);
  }

  test("killed after HEAD moved: the next turn-end repairs the index without a second commit", async () => {
    const r = rig();
    await agentWrites(r.dir, "notes/a.md", "# A\n");
    write(r.dir, "notes/user.md", "# User, staged\n");
    git(r.dir, "add", "notes/user.md");
    const before = snap(r.dir);

    await killAfterLanding(r);
    // The state the issue describes: committed, with the real index not synced.
    expect(snap(r.dir).count).toBe(before.count + 1);
    expect(headBlob(r.dir, "notes/a.md")).toBe(diskBlob(r.dir, "notes/a.md"));
    clearDeadHolderLock(r.dir);

    // The next invocation, in this process.
    const next = await turnEnd(r.dir);
    expect(next.text).not.toMatch(/staged themselves/i);
    expect(snap(r.dir).count).toBe(before.count + 1);
    expect(commitsTouching(r.dir, "notes/a.md")).toBe(1);
    expect(stagedBlob(r.dir, "notes/a.md")).toBe(headBlob(r.dir, "notes/a.md"));
    expect(status(r.dir)).toBe("A  notes/user.md\n");
    expect(stagedBlob(r.dir, "notes/user.md")).toBe(diskBlob(r.dir, "notes/user.md"));

    // And a turn after that has nothing left to do.
    const settled = snap(r.dir);
    await turnEnd(r.dir);
    expect(snap(r.dir)).toEqual(settled);

    // A plain commit by the user does not undo the automatic one.
    git(r.dir, "commit", "-q", "-m", "user commit");
    expect(committedPaths(r.dir)).toEqual(["A\tnotes/user.md"]);
    expect(headBlob(r.dir, "notes/a.md")).toBe(diskBlob(r.dir, "notes/a.md"));
  }, 60_000);

  test("killed after HEAD moved, an edited file: the staged content is the new one, not the old", async () => {
    const r = rig();
    await agentWrites(r.dir, "notes/existing.md", "# Existing\n\nEdited by the agent.\n");
    const before = snap(r.dir);
    await killAfterLanding(r);
    expect(snap(r.dir).count).toBe(before.count + 1);
    clearDeadHolderLock(r.dir);

    await turnEnd(r.dir);
    expect(snap(r.dir).count).toBe(before.count + 1);
    expect(stagedBlob(r.dir, "notes/existing.md")).toBe(headBlob(r.dir, "notes/existing.md"));
    expect(status(r.dir)).toBe("");
  }, 60_000);

  test("a dead holder's lock requires inspection and never implies Git failed to commit", async () => {
    const r = rig();
    await agentWrites(r.dir, "notes/a.md", "# A\n");
    await killAfterLanding(r);
    const lock = join(r.dir, ".lares/state/commit.lock");
    const holder = readFileSync(lock, "utf8");
    const interrupted = snap(r.dir);
    const next = await turnEnd(r.dir);
    expect(next.text).toContain("commit.lock");
    expect(next.text).toContain("git log -1");
    expect(next.text).toContain("git status");
    expect(next.text).not.toMatch(/nothing was committed|staged themselves/i);
    expect(readFileSync(lock, "utf8")).toBe(holder);
    expect(snap(r.dir)).toEqual(interrupted);
    clearDeadHolderLock(r.dir);
    await turnEnd(r.dir);
    expect(commitsTouching(r.dir, "notes/a.md")).toBe(1);
    expect(status(r.dir)).toBe("");
  }, 60_000);

  test("killed before HEAD moved: the next turn-end commits the file once", async () => {
    const r = rig();
    await agentWrites(r.dir, "notes/a.md", "# A\n");
    const before = snap(r.dir);

    await killBeforeLanding(r);
    expect(snap(r.dir).count).toBe(before.count);
    expect(snap(r.dir).index).toBe(before.index);
    clearDeadHolderLock(r.dir);

    const next = await turnEnd(r.dir);
    expect(next.text).not.toMatch(/staged themselves/i);
    expect(snap(r.dir).count).toBe(before.count + 1);
    expect(committedPaths(r.dir)).toEqual(["A\tnotes/a.md"]);
    expect(commitsTouching(r.dir, "notes/a.md")).toBe(1);
    expect(status(r.dir)).toBe("");
  }, 60_000);
});

// ===============================================================================================================

describe("Windows-shaped repositories", () => {
  /** A checkout with `core.autocrlf=true`: files on disk have CRLF, the repository stores LF. */
  function crlfRig(): Rig {
    const r = rig();
    git(r.dir, "config", "core.autocrlf", "true");
    return r;
  }
  const CRLF = "# A\r\n\r\nLine one\r\nLine two\r\n";

  test("a CRLF file is committed as LF and leaves a clean status", async () => {
    const r = crlfRig();
    await agentWrites(r.dir, "notes/a.md", CRLF);
    const before = snap(r.dir);
    const { decision } = await turnEnd(r.dir, faultRunner(null).run);
    expect(decision.decision).toBe("done");
    expect(snap(r.dir).count).toBe(before.count + 1);
    expect(git(r.dir, "show", "HEAD:notes/a.md")).toBe("# A\n\nLine one\nLine two\n");
    expect(readFileSync(join(r.dir, "notes/a.md"), "utf8")).toBe(CRLF);
    expect(status(r.dir)).toBe("");
  });

  test("a CRLF file whose commit landed but was reported as stopped is synced, and not taken for the user's staging", async () => {
    const r = crlfRig();
    await agentWrites(r.dir, "notes/a.md", CRLF);
    const before = snap(r.dir);
    await turnEnd(r.dir, faultRunner(cutAfterLanding).run);
    expect(snap(r.dir).count).toBe(before.count + 1);
    expect(status(r.dir)).toBe("");
    expectIndexMatchesHead(r.dir);
    expect(readFileSync(join(r.dir, "notes/a.md"), "utf8")).toBe(CRLF);

    const next = await turnEnd(r.dir, faultRunner(null).run);
    expect(next.text).not.toMatch(/staged themselves/i);
    expect(snap(r.dir).count).toBe(before.count + 1);
  });

  test("an edited CRLF file after a stopped commit is not committed twice", async () => {
    const r = crlfRig();
    await agentWrites(r.dir, "notes/existing.md", "# Existing\r\n\r\nWindows editor line.\r\n");
    const before = snap(r.dir);
    await turnEnd(r.dir, faultRunner(cutBeforeLanding).run);
    expect(snap(r.dir).count).toBe(before.count);
    await turnEnd(r.dir, faultRunner(null).run);
    expect(snap(r.dir).count).toBe(before.count + 1);
    expect(commitsTouching(r.dir, "notes/existing.md")).toBe(2);
    expect(status(r.dir)).toBe("");
  });

  test("a floor of about 5 s plus Git's own startup, with spaces and parentheses in the path, commits on the first turn", async () => {
    const r = rig();
    await agentWrites(r.dir, "areas/finance/Cuenta ahorro (2026).md", "# Cuenta\n");
    const before = snap(r.dir);
    const f = faultRunner(slowFloor(5_300));
    const { decision } = await turnEnd(r.dir, f.run);
    expect(decision.decision).toBe("done");
    expect(snap(r.dir).count).toBe(before.count + 1);
    expect(status(r.dir)).toBe("");
  });
});

// ===============================================================================================================

describe("the real pre-commit floor", () => {
  test("a turn-end commit through the installed floor is made on the first turn with the index in sync", async () => {
    const v = fullVault();
    cleanups.push(v.cleanup);
    expect(existsSync(join(v.dir, ".lares/hooks/pre-commit"))).toBe(true);
    expect(text(git(v.dir, "config", "core.hooksPath"))).toBe(".lares/hooks");

    await agentWrites(v.dir, "notes/smoke.md", "# Smoke\n\nInvented text for the floor.\n");
    const before = snap(v.dir);
    const f = faultRunner(null);
    const { decision, text: reason } = await turnEnd(v.dir, f.run);

    expect(reason).not.toMatch(MISLEADING);
    expect(decision.decision).toBe("done");
    expect(snap(v.dir).count).toBe(before.count + 1);
    expect(committedPaths(v.dir)).toEqual(["A\tnotes/smoke.md"]);
    expect(status(v.dir)).toBe("");
    expectIndexMatchesHead(v.dir);
    expect(f.commits()[0]?.timeoutMs).toBeDefined();
    expect(f.commits()[0]?.timeoutMs).toBeGreaterThan(PROBE_TIMEOUT_MS);
  }, 90_000);

  test("a real refusal by the floor is still reported as a block to fix, not as a timeout", async () => {
    const v = fullVault();
    cleanups.push(v.cleanup);
    // Written behind the agent hooks' back (a shell redirect), so only the Git floor can stop it.
    await agentWrites(v.dir, "notes/leak.md", "# Leak\n\nAccount DE44500105175407324931 for the invented bank.\n");
    const before = snap(v.dir);
    const { decision, text: reason } = await turnEnd(v.dir, faultRunner(null).run);
    expect(decision.decision).toBe("continue");
    expect(reason).toMatch(/blocked|secret|iban/i);
    expect(reason).not.toMatch(/timed out|did not finish/i);
    expect(snap(v.dir).head).toBe(before.head);
  }, 90_000);
});
