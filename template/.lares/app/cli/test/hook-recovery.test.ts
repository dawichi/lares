/**
 * Turn-end commit limits and recovery (v0.5.4): a commit that is cut short is told apart from one that is rejected,
 * a commit Git recorded is finished (index, pending paths) in the same turn or the next, and the user's own staged
 * work is never overwritten. Fictional data only; each test builds its own throwaway vault.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { COMMIT_LOCK_WAIT_MS, type HookDecision, type HookOptions, hook } from "../src/hook.ts";
import {
  type CommitIntent,
  type GitFn,
  INTENT_PATH,
  newIntent,
  parseIntent,
  readIntent,
  recoverIntent,
  removeQuietly,
  SETTLE_RESERVE_MS,
  settleOwner,
  syncIndex,
  TURN_COMMIT_TIMEOUT_MS,
  TURN_END_BUDGET_MS,
  writeIntent,
} from "../src/hook-recovery.ts";
import { PROBE_TIMEOUT_MS, type Runner, runProcess } from "../src/process.ts";
import { readTurnState, writeTurnState } from "../src/turn-state.ts";
import { updateTurnState } from "../src/turn-update.ts";
import { git, LARES_DIR, tempVault, write } from "./git-vault.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function vault(): string {
  const v = tempVault();
  cleanups.push(v.cleanup);
  write(v.dir, "notes/existing.md", "# Existing\n");
  git(v.dir, "add", "-A");
  git(v.dir, "commit", "-q", "-m", "init");
  return v.dir;
}

function hookScript(dir: string, name: string, body: string): void {
  write(dir, `.lares/hooks/${name}`, `#!/bin/sh\n${body}\n`);
  chmodSync(join(dir, `.lares/hooks/${name}`), 0o755);
}

async function call(
  dir: string,
  event: string,
  input: object,
  options: Partial<HookOptions> = {},
): Promise<HookDecision> {
  const result = await hook(event, JSON.stringify(input), { vault: dir, ...options });
  expect(result.code).toBe(0);
  return JSON.parse(result.out) as HookDecision;
}

/** What an agent does: writes a file, and the post-write hook records it for its session. */
async function agentWrites(dir: string, path: string, text: string, session = "s1"): Promise<void> {
  write(dir, path, text);
  await call(dir, "post-write", { session, paths: [path] });
}

const reasonOf = (d: HookDecision) => ("reason" in d && d.reason !== undefined ? d.reason : "");
const contextOf = (d: HookDecision) => ("context" in d && d.context !== undefined ? d.context : "");
const subcommand = (cmd: readonly string[]) => cmd[3];
const log = (dir: string) => git(dir, "log", "--format=%s").trim().split("\n");
const stateFiles = (dir: string) => readdirSync(join(dir, ".git")).filter((f) => /^lares-(turn|sync)-index/.test(f));
const intentFile = (dir: string) => join(dir, INTENT_PATH);

/** A runner that lets `act` run before or after the real command of one Git subcommand. */
function intercept(
  hooks: Readonly<
    Record<string, { before?: () => void; after?: (r: Awaited<ReturnType<Runner>>) => ReturnType<Runner> }>
  >,
): Runner {
  return async (cmd, options) => {
    const entry = hooks[subcommand(cmd) ?? ""];
    entry?.before?.();
    const result = await runProcess(cmd, options);
    return entry?.after !== undefined ? entry.after(result) : result;
  };
}

/** Git recorded the commit, but its caller got no answer (a timeout, or a kill): what a null result is. */
const cutAfterCommit: Runner = intercept({ commit: { after: async () => null } });

const gitFn =
  (dir: string): GitFn =>
  (args, o = {}) =>
    runProcess(["git", "-c", "core.quotePath=false", ...args], {
      cwd: dir,
      env: { GIT_LITERAL_PATHSPECS: "1", ...(o.env ?? {}) },
      ...(o.stdin !== undefined ? { stdin: o.stdin } : {}),
      timeoutMs: o.timeoutMs ?? 5_000,
    });

describe("the process runner", () => {
  test.skipIf(process.platform === "win32")(
    "returns when the timeout stops the program, even though its child still holds the pipes",
    async () => {
      const started = Date.now();
      const result = await runProcess(["sh", "-c", "sleep 3; echo late"], { timeoutMs: 200 });
      expect(result).toBeNull();
      expect(Date.now() - started).toBeLessThan(2_000);
    },
  );
});

describe("the commit's time limit", () => {
  test("a commit runs with its own limit, longer than the probe limit, and lock wait plus commit fit every adapter", async () => {
    const dir = vault();
    await agentWrites(dir, "notes/a.md", "# A\n");
    const timeouts: Record<string, number | undefined> = {};
    const run: Runner = async (cmd, options) => {
      timeouts[subcommand(cmd) ?? ""] = options?.timeoutMs;
      return runProcess(cmd, options);
    };
    const decision = await call(dir, "turn-end", { session: "s1" }, { run });
    expect(contextOf(decision)).toBe("Committed: lares: update notes/a.md");
    const commit = timeouts["commit"];
    expect(commit).toBe(TURN_COMMIT_TIMEOUT_MS);
    expect(Number.isFinite(commit)).toBe(true);
    // The other Git calls of the turn-end do not share the 5 s probe limit either, and none is unbounded.
    for (const [sub, ms] of Object.entries(timeouts)) {
      expect(ms, sub).toBeDefined();
      expect(ms as number, sub).toBeGreaterThan(PROBE_TIMEOUT_MS);
    }
    const stop = (path: string) =>
      (
        JSON.parse(readFileSync(join(LARES_DIR, path), "utf8")) as {
          hooks: { Stop: { hooks: { timeout: number }[] }[] };
        }
      ).hooks.Stop.flatMap((s) => s.hooks.map((h) => h.timeout * 1000));
    const budgets = [...stop("adapters/claude-code/settings.json"), ...stop("adapters/codex/hooks.json")];
    expect(budgets.length).toBe(2);
    for (const budget of budgets) {
      expect(COMMIT_LOCK_WAIT_MS + (commit as number) + SETTLE_RESERVE_MS).toBeLessThanOrEqual(budget);
      expect(TURN_END_BUDGET_MS).toBeLessThan(budget);
    }
  });

  test("the commit never gets more time than the turn-end has left, and no commit starts without enough", async () => {
    const dir = vault();
    await agentWrites(dir, "notes/a.md", "# A\n");
    const seen: number[] = [];
    const run: Runner = async (cmd, options) => {
      if (subcommand(cmd) === "commit") seen.push(options?.timeoutMs ?? 0);
      return runProcess(cmd, options);
    };
    await call(dir, "turn-end", { session: "s1" }, { run, limits: { budgetMs: 40_000 } });
    expect(seen.length).toBe(1);
    expect(seen[0]).toBeLessThanOrEqual(40_000 - SETTLE_RESERVE_MS);
    expect(seen[0]).toBeGreaterThan(15_000);
  });

  test("a turn-end that runs out of time while checking paths stops, says so, and starts no commit", async () => {
    const dir = vault();
    await agentWrites(dir, "notes/a.md", "# A\n");
    const none = await call(dir, "turn-end", { session: "s1" }, { limits: { budgetMs: 5_000 } });
    expect(none.decision).toBe("done");
    expect(reasonOf(none)).toContain("ran out of time before it could check notes/a.md");
    expect(log(dir)).toEqual(["init"]);
    expect(existsSync(intentFile(dir))).toBe(false);
    expect(readTurnState(dir, "s1").paths).toEqual(["notes/a.md"]);
  });

  test("time spent before the commit can leave too little for it: no commit starts", async () => {
    const dir = vault();
    await agentWrites(dir, "notes/a.md", "# A\n");
    let clock = 0;
    const run = intercept({
      add: {
        after: async (r) => {
          clock += 100_000;
          return r;
        },
      },
    });
    const none = await call(dir, "turn-end", { session: "s1" }, { run, now: () => clock });
    expect(reasonOf(none)).toContain("too little time was left");
    expect(log(dir)).toEqual(["init"]);
    expect(existsSync(intentFile(dir))).toBe(false);
    expect(stateFiles(dir)).toEqual([]);
    expect(readTurnState(dir, "s1").paths).toEqual(["notes/a.md"]);
  });

  test("with many pending paths on a slow machine the checks stop before the budget, whatever the number of paths", async () => {
    const dir = vault();
    const paths = Array.from({ length: 120 }, (_, i) => `notes/p${i}.md`);
    for (const p of paths) write(dir, p, `# ${p}\n`);
    await call(dir, "post-write", { session: "s1", paths });
    let clock = 0;
    let calls = 0;
    // Every Git call "takes" two seconds of the injected clock.
    const run: Runner = async (cmd, options) => {
      calls++;
      const result = await runProcess(cmd, options);
      clock += 2_000;
      return result;
    };
    const decision = await call(dir, "turn-end", { session: "s1" }, { run, now: () => clock });
    expect(decision.decision).toBe("done");
    expect(reasonOf(decision)).toContain("ran out of time before it could check");
    expect(calls).toBeLessThan(60);
    expect(clock).toBeLessThanOrEqual(110_000);
    expect(log(dir)).toEqual(["init"]);
    expect(readTurnState(dir, "s1").paths.length).toBe(120);
  });

  test("once the budget is spent after the commit, no Git call starts; the record stays and the next turn-end settles it", async () => {
    const dir = vault();
    await agentWrites(dir, "notes/a.md", "# A\n");
    let clock = 0;
    let after = 0;
    let spent = false;
    const run: Runner = async (cmd, options) => {
      if (spent) after++;
      const result = await runProcess(cmd, options);
      if (subcommand(cmd) === "commit") {
        clock += 200_000;
        spent = true;
      }
      return result;
    };
    const first = await call(dir, "turn-end", { session: "s1" }, { run, now: () => clock });
    expect(first.decision).toBe("done");
    expect(reasonOf(first)).toContain("can't say whether anything was committed");
    expect(reasonOf(first)).not.toContain("Nothing was committed");
    expect(after).toBe(0);
    expect(log(dir)).toEqual(["lares: update notes/a.md", "init"]);
    expect(git(dir, "status", "--porcelain")).toContain("D  notes/a.md");
    expect(existsSync(intentFile(dir))).toBe(true);
    // A fresh turn-end (new clock) verifies, finishes, and settles.
    const next = await call(dir, "turn-end", { session: "s1" }, { now: () => 0 });
    expect(reasonOf(next)).toContain("Lares finished it");
    expect(git(dir, "status", "--porcelain")).toBe("");
    expect(existsSync(intentFile(dir))).toBe(false);
    expect(readTurnState(dir, "s1").paths).toEqual([]);
  });
});

describe("a commit that did not finish and was not recorded", () => {
  test.skipIf(process.platform === "win32")(
    "a slow pre-commit hook that outlasts the commit limit is reported as a timeout, not as a rejection",
    async () => {
      const dir = vault();
      hookScript(dir, "pre-commit", "sleep 5\nexit 0");
      write(dir, "notes/user.md", "# User\n");
      git(dir, "add", "notes/user.md");
      const stagedBefore = git(dir, "ls-files", "-s");
      await agentWrites(dir, "notes/a.md", "# A\n");

      const started = Date.now();
      const first = await call(dir, "turn-end", { session: "s1" }, { limits: { commitTimeoutMs: 300 } });
      expect(Date.now() - started).toBeLessThan(4_000);
      expect(first.decision).toBe("done");
      const reason = reasonOf(first);
      expect(reason).toContain("did not finish");
      expect(reason).toContain("timed out or was stopped");
      expect(reason).toContain("nothing to fix");
      expect(reason).not.toContain("blocked");
      expect(reason).not.toContain("Fix these issues");
      expect(reason).not.toContain("could not be run");
      // Nothing recorded, the user's index exactly as it was, no leftovers, the work still pending with fresh retries.
      expect(log(dir)).toEqual(["init"]);
      expect(git(dir, "ls-files", "-s")).toBe(stagedBefore);
      expect(stateFiles(dir)).toEqual([]);
      expect(existsSync(intentFile(dir))).toBe(false);
      expect(readTurnState(dir, "s1")).toMatchObject({ paths: ["notes/a.md"], retries: 0 });
      // It never asks the agent to continue, however many turns end this way.
      for (let i = 0; i < 3; i++) {
        const again = await call(
          dir,
          "turn-end",
          { session: "s1", continued: true },
          { limits: { commitTimeoutMs: 300 } },
        );
        expect(again.decision).toBe("done");
      }
      // A later turn with a fast floor commits it.
      hookScript(dir, "pre-commit", "exit 0");
      expect(contextOf(await call(dir, "turn-end", { session: "s1" }))).toBe("Committed: lares: update notes/a.md");
      expect(git(dir, "ls-files", "-s")).toContain("notes/user.md");
    },
  );

  test("a commit that never ran (no answer, HEAD unchanged) is a stop, not a rejection", async () => {
    const dir = vault();
    await agentWrites(dir, "notes/a.md", "# A\n");
    const run: Runner = async (cmd, options) => (subcommand(cmd) === "commit" ? null : runProcess(cmd, options));
    const decision = await call(dir, "turn-end", { session: "s1" }, { run });
    expect(decision.decision).toBe("done");
    expect(reasonOf(decision)).toContain("Git shows nothing was committed");
    expect(reasonOf(decision)).not.toContain("Fix these issues");
    expect(log(dir)).toEqual(["init"]);
    expect(existsSync(intentFile(dir))).toBe(false);
    expect(readTurnState(dir, "s1").paths).toEqual(["notes/a.md"]);
  });

  test("a real rejection still continues the turn and says what to fix", async () => {
    const dir = vault();
    hookScript(dir, "pre-commit", "echo 'rejected: fictional rule' >&2\nexit 1");
    await agentWrites(dir, "notes/a.md", "# A\n");
    const decision = await call(dir, "turn-end", { session: "s1" });
    expect(decision.decision).toBe("continue");
    expect(reasonOf(decision)).toContain("rejected: fictional rule");
    expect(existsSync(intentFile(dir))).toBe(false);
  });

  test("a Git step before the commit that gives no answer is a stop, not a rejection, and stages nothing", async () => {
    const dir = vault();
    await agentWrites(dir, "notes/a.md", "# A\n");
    const run: Runner = async (cmd, options) => (subcommand(cmd) === "add" ? null : runProcess(cmd, options));
    const decision = await call(dir, "turn-end", { session: "s1" }, { run });
    expect(decision.decision).toBe("done");
    expect(reasonOf(decision)).toContain("Nothing was committed: a Git step before the commit");
    expect(reasonOf(decision)).not.toContain("Fix these issues");
    expect(git(dir, "diff", "--cached", "--name-only")).toBe("");
    expect(readTurnState(dir, "s1")).toMatchObject({ paths: ["notes/a.md"], retries: 0 });
  });

  test("when the commit's own record cannot be written, nothing is committed", async () => {
    const dir = vault();
    await agentWrites(dir, "notes/a.md", "# A\n");
    // Once the tree is built, something occupies the record's name: the record cannot be written, so no commit starts.
    const run = intercept({ "write-tree": { before: () => mkdirSync(join(dir, INTENT_PATH)) } });
    const decision = await call(dir, "turn-end", { session: "s1" }, { run });
    expect(decision.decision).toBe("done");
    expect(reasonOf(decision)).toContain("could not be written");
    expect(reasonOf(decision)).toStartWith("Nothing was committed");
    expect(log(dir)).toEqual(["init"]);
    expect(readTurnState(dir, "s1").paths).toEqual(["notes/a.md"]);
    expect(stateFiles(dir)).toEqual([]);
  });
});

describe("a commit that Git recorded but whose caller got no answer", () => {
  test.skipIf(process.platform === "win32")(
    "a slow post-commit hook that outlasts the commit limit still ends with the commit, a synced index and no pending path",
    async () => {
      // The report's third scenario: the process is cut after HEAD moves.
      const dir = vault();
      hookScript(dir, "post-commit", "sleep 5\nexit 0");
      await agentWrites(dir, "notes/a.md", "# A\n");
      const decision = await call(dir, "turn-end", { session: "s1" }, { limits: { commitTimeoutMs: 400 } });
      expect(decision.decision).toBe("done");
      expect(contextOf(decision)).toBe("Committed: lares: update notes/a.md");
      expect(reasonOf(decision)).toContain("Lares finished it");
      expect(log(dir)).toEqual(["lares: update notes/a.md", "init"]);
      expect(git(dir, "status", "--porcelain", "--", "notes")).toBe("");
      expect(readTurnState(dir, "s1").paths).toEqual([]);
      expect(existsSync(intentFile(dir))).toBe(false);
      expect(stateFiles(dir)).toEqual([]);
      // Nothing is left to recover, and the next turn-end has nothing to do.
      expect(await call(dir, "turn-end", { session: "s1" })).toEqual({ decision: "done" });
    },
  );

  test("the index follows for new, edited and deleted files, and for names with spaces, glob characters and Unicode", async () => {
    const dir = vault();
    const odd = ["notes/with space.md", "notes/[x] (y).md", "notes/-dash.md", "notes/ünï ċode.md", "notes/#hash.md"];
    if (process.platform !== "win32") odd.push("notes/star*.md", 'notes/quote".md');
    for (const p of [...odd.slice(0, 2), "notes/edited.md", "notes/removed.md"]) write(dir, p, "# seed\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "seed");
    for (const p of odd) await agentWrites(dir, p, `# ${p}\n`);
    await agentWrites(dir, "notes/edited.md", "# edited\n");
    rmSync(join(dir, "notes/removed.md"));
    await call(dir, "post-write", { session: "s1", paths: ["notes/removed.md"] });
    const decision = await call(dir, "turn-end", { session: "s1" }, { run: cutAfterCommit });
    expect(decision.decision).toBe("done");
    expect(contextOf(decision)).toStartWith("Committed: lares: update ");
    expect(git(dir, "status", "--porcelain")).toBe("");
    expect(git(dir, "ls-files", "-z").split("\0")).not.toContain("notes/removed.md");
    expect(git(dir, "ls-files", "-z").split("\0")).toContain(odd[0] as string);
    expect(readTurnState(dir, "s1").paths).toEqual([]);
  });

  test("the user's staged work survives: other files, and the same path staged while the commit ran", async () => {
    const dir = vault();
    write(dir, "notes/user-before.md", "# Staged before\n");
    git(dir, "add", "notes/user-before.md");
    await agentWrites(dir, "notes/a.md", "# A\n");
    await agentWrites(dir, "notes/existing.md", "# Existing\nagent line\n");
    const run = intercept({
      commit: {
        before: () => {
          // While the commit runs, the user stages another file, and their own version of two agent paths.
          write(dir, "notes/user-during.md", "# Staged during\n");
          write(dir, "notes/a.md", "# A, the user's version\n");
          write(dir, "notes/existing.md", "# Existing\nuser line\n");
          git(dir, "add", "notes/user-during.md", "notes/a.md", "notes/existing.md");
        },
        after: async () => null,
      },
    });
    // The user staged before the turn ended: those two agent paths were already free, the first file is not agent's.
    const decision = await call(dir, "turn-end", { session: "s1" }, { run });
    expect(contextOf(decision)).toStartWith("Committed: lares: update 2 files");
    const reason = reasonOf(decision);
    expect(reason).toContain("Left as they are in the index: ");
    expect(reason).toContain("notes/a.md");
    expect(reason).toContain("notes/existing.md");
    // The agent's content is in Git; the user's staged content is still in the index, byte for byte.
    expect(git(dir, "show", "HEAD:notes/a.md")).toBe("# A\n");
    expect(git(dir, "show", ":notes/a.md")).toBe("# A, the user's version\n");
    expect(git(dir, "show", ":notes/existing.md")).toBe("# Existing\nuser line\n");
    expect(git(dir, "show", ":notes/user-during.md")).toBe("# Staged during\n");
    expect(git(dir, "show", ":notes/user-before.md")).toBe("# Staged before\n");
    expect(existsSync(intentFile(dir))).toBe(false);
  });

  test("an unrelated file staged while the commit ran stays staged, and the agent's path is brought up to date", async () => {
    const dir = vault();
    await agentWrites(dir, "notes/a.md", "# A\n");
    const run = intercept({
      commit: {
        before: () => {
          write(dir, "notes/user-during.md", "# Staged during\n");
          git(dir, "add", "notes/user-during.md");
        },
        after: async () => null,
      },
    });
    const decision = await call(dir, "turn-end", { session: "s1" }, { run });
    expect(reasonOf(decision)).not.toContain("Left as they are");
    expect(git(dir, "status", "--porcelain")).toBe("A  notes/user-during.md\n");
  });

  test("another Git command writing the index while it is updated is never overwritten (the swap is guarded and retried)", async () => {
    const dir = vault();
    await agentWrites(dir, "notes/a.md", "# A\n");
    let writes = 0;
    const run = intercept({
      commit: { after: async () => null },
      "update-index": {
        before: () => {
          // After the snapshot was taken and before the new index is swapped in, a concurrent `git add` lands.
          if (writes++ > 0) return;
          write(dir, "notes/concurrent.md", "# Concurrent\n");
          git(dir, "add", "notes/concurrent.md");
        },
      },
    });
    const decision = await call(dir, "turn-end", { session: "s1" }, { run });
    expect(contextOf(decision)).toBe("Committed: lares: update notes/a.md");
    expect(writes).toBe(2);
    expect(git(dir, "status", "--porcelain")).toBe("A  notes/concurrent.md\n");
    expect(existsSync(intentFile(dir))).toBe(false);
    expect(stateFiles(dir)).toEqual([]);
  });

  test("an index lock held by someone else is never removed: the recovery is kept, and finishes once the lock is gone", async () => {
    const dir = vault();
    const lock = join(dir, ".git/index.lock");
    writeFileSync(lock, "foreign\n");
    await agentWrites(dir, "notes/a.md", "# A\n");
    const first = await call(dir, "turn-end", { session: "s1" });
    expect(contextOf(first)).toBe("Committed: lares: update notes/a.md");
    expect(reasonOf(first)).toContain("The index was not updated");
    expect(reasonOf(first)).toContain("Lares never removes it");
    expect(readFileSync(lock, "utf8")).toBe("foreign\n");
    expect(log(dir)).toEqual(["lares: update notes/a.md", "init"]);
    expect(readTurnState(dir, "s1").paths).toEqual([]);
    const kept = readIntent(dir);
    expect(kept !== null && "intent" in kept && kept.intent.settled).toBe(true);

    // Still locked: nothing new is committed on top of an unsettled index, and the lock still is not touched.
    await agentWrites(dir, "notes/b.md", "# B\n");
    const second = await call(dir, "turn-end", { session: "s1" });
    expect(reasonOf(second)).toContain("No new commit was made this turn");
    expect(log(dir)).toEqual(["lares: update notes/a.md", "init"]);
    expect(readFileSync(lock, "utf8")).toBe("foreign\n");

    // The person who owns that lock removes it; the next turn-end finishes the first commit and commits the second.
    rmSync(lock);
    const third = await call(dir, "turn-end", { session: "s1" });
    expect(contextOf(third)).toBe("Committed: lares: update notes/b.md");
    expect(reasonOf(third)).toContain("Lares finished it");
    expect(git(dir, "status", "--porcelain")).toBe("");
    expect(existsSync(intentFile(dir))).toBe(false);
  });

  test("the recorded imports of a settled commit are used up once, however often the recovery is retried", async () => {
    const dir = vault();
    const lock = join(dir, ".git/index.lock");
    writeFileSync(lock, "foreign\n");
    const sha = "a".repeat(64);
    await updateTurnState(dir, "s1", (s) => ({ ...s, imports: [{ mapping: "demo-bank", sha256: sha }] }));
    await agentWrites(dir, "notes/a.md", "# A\n");
    await call(dir, "turn-end", { session: "s1" });
    expect(git(dir, "log", "-1", "--format=%B")).toContain(`Lares-Import: demo-bank ${sha}`);
    expect(readTurnState(dir, "s1").imports).toEqual([]);
    // An import recorded after that commit belongs to the next one.
    const later = "b".repeat(64);
    await updateTurnState(dir, "s1", (s) => ({ ...s, imports: [{ mapping: "demo-bank", sha256: later }] }));
    await call(dir, "turn-end", { session: "s1" });
    rmSync(lock);
    await call(dir, "turn-end", { session: "s1" });
    expect(readTurnState(dir, "s1").imports).toEqual([{ mapping: "demo-bank", sha256: later }]);
  });
});

describe("a turn-end killed from outside", () => {
  test.skipIf(process.platform === "win32")(
    "leaves a stale commit lock that is never taken over; after the person clears it, the next turn-end in any session recovers",
    async () => {
      const dir = vault();
      await agentWrites(dir, "notes/a.md", "# A\n");
      write(dir, "notes/user.md", "# User\n");
      git(dir, "add", "notes/user.md");
      const s1Seen = readTurnState(dir, "s1").seen;

      const child = Bun.spawn([process.execPath, join(import.meta.dir, "turn-end-kill.ts"), dir, "s1"], {
        cwd: import.meta.dir,
        env: { ...process.env }, // the test Git identity (git-vault.ts) is set on process.env, which Bun does not pass on by itself
        stdout: "pipe",
        stderr: "pipe",
      });
      await child.exited;
      if (child.signalCode !== "SIGKILL") {
        const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
        throw new Error(
          `the helper was not killed: signal ${child.signalCode}, exit ${child.exitCode}\n${out}\n${err}`,
        );
      }

      // What the kill left: the commit is in Git, the index is behind, the lock and the record are still there.
      expect(log(dir)).toEqual(["lares: update notes/a.md", "init"]);
      expect(git(dir, "status", "--porcelain")).toContain("D  notes/a.md");
      const lock = join(dir, ".lares/state/commit.lock");
      const lockText = readFileSync(lock, "utf8");
      expect(existsSync(intentFile(dir))).toBe(true);

      // Another session ends its turn. The lock is not taken over, and the message does not say nothing was committed.
      await agentWrites(dir, "notes/b.md", "# B\n", "s2");
      const blocked = await call(dir, "turn-end", { session: "s2" });
      expect(blocked.decision).toBe("done");
      const reason = reasonOf(blocked);
      expect(reason).toContain(".lares/state/commit.lock");
      expect(reason).toContain(`process ${child.pid}`);
      expect(reason).toContain("in the middle of an automatic commit");
      expect(reason).toContain('A record of an automatic commit ("lares: update notes/a.md") is waiting');
      expect(reason).toContain("can't say whether Git recorded it");
      expect(reason).toContain("stray `git commit` or pre-commit process");
      expect(reason).toContain("Lares never removes this lock itself");
      expect(reason).toContain("delete .lares/state/commit.lock");
      expect(reason).not.toContain("Nothing was committed");
      expect(readFileSync(lock, "utf8")).toBe(lockText);
      expect(log(dir)).toEqual(["lares: update notes/a.md", "init"]);
      expect(git(dir, "status", "--porcelain")).toContain("D  notes/a.md");

      // The person checks and clears the lock. The next turn-end (s2, not the killed session) verifies and finishes.
      rmSync(lock);
      const recovered = await call(dir, "turn-end", { session: "s2" }, { now: () => (s1Seen ?? 0) + 60_000 });
      expect(contextOf(recovered)).toBe("Committed: lares: update notes/b.md");
      expect(reasonOf(recovered)).toContain('An earlier automatic commit, "lares: update notes/a.md"');
      expect(reasonOf(recovered)).toContain("Lares finished it");
      expect(log(dir)).toEqual(["lares: update notes/b.md", "lares: update notes/a.md", "init"]);
      expect(git(dir, "status", "--porcelain")).toBe("A  notes/user.md\n");
      expect(existsSync(intentFile(dir))).toBe(false);
      expect(existsSync(lock)).toBe(false);
      // The killed session's pending path is settled, and settling it did not mark that session active again.
      expect(readTurnState(dir, "s1").paths).toEqual([]);
      expect(readTurnState(dir, "s1").seen).toBe(s1Seen);
      expect(readTurnState(dir, "s2").paths).toEqual([]);
    },
  );

  test("a stale lock without a recovery record is explained without claiming anything about a commit", async () => {
    const dir = vault();
    await agentWrites(dir, "notes/a.md", "# A\n");
    const dead = Bun.spawnSync(["true"]).pid;
    writeFileSync(join(dir, ".lares/state/commit.lock"), `${dead}\n${hostname()}\n2026-12-01T09:00:00.000Z\n`);
    const decision = await call(dir, "turn-end", { session: "s1" });
    const reason = reasonOf(decision);
    expect(reason).toContain("Lares can't say what that command was doing");
    expect(reason).toContain("Lares never removes this lock itself");
    expect(reason).not.toContain("Nothing was committed");
    expect(existsSync(join(dir, ".lares/state/commit.lock"))).toBe(true);
    expect(readTurnState(dir, "s1").paths).toEqual(["notes/a.md"]);
  });

  test.skipIf(process.platform === "win32")(
    "a live holder that does not finish in time is waited for, then reported as a turn that did not run",
    async () => {
      const dir = vault();
      await agentWrites(dir, "notes/a.md", "# A\n");
      const holder = Bun.spawn(["sleep", "5"]);
      writeFileSync(join(dir, ".lares/state/commit.lock"), `${holder.pid}\n${hostname()}\n2026-12-01T09:00:00.000Z\n`);
      const decision = await call(dir, "turn-end", { session: "s1" }, { limits: { lockWaitMs: 150 } });
      holder.kill();
      await holder.exited;
      expect(reasonOf(decision)).toContain("The automatic commit did not run this turn");
      expect(reasonOf(decision)).toContain("still writing to this vault");
      expect(reasonOf(decision)).not.toContain("Nothing was committed");
      expect(readTurnState(dir, "s1").paths).toEqual(["notes/a.md"]);
    },
  );
});

describe("recovering a cut commit from its record", () => {
  /** A commit that Git recorded, cut before its index sync, with the record kept (the index lock blocks the sync). */
  async function cutAndKept(): Promise<{ dir: string; intent: CommitIntent; lock: string }> {
    const dir = vault();
    const lock = join(dir, ".git/index.lock");
    writeFileSync(lock, "foreign\n");
    await agentWrites(dir, "notes/a.md", "# A\n");
    await call(dir, "turn-end", { session: "s1" }, { run: cutAfterCommit });
    const stored = readIntent(dir);
    if (stored === null || !("intent" in stored)) throw new Error("the record should be kept");
    rmSync(lock);
    return { dir, intent: stored.intent, lock };
  }

  test("a record is trusted only when Git has the commit: parent, exact tree and subject", async () => {
    const { dir, intent } = await cutAndKept();
    const head = git(dir, "rev-parse", "HEAD").trim();
    const stale = git(dir, "status", "--porcelain");
    expect(stale).toContain("D  notes/a.md");

    // Wrong tree, wrong subject, wrong parent: each one is refused, and the index is not touched.
    const forged: CommitIntent[] = [
      { ...intent, tree: "0".repeat(40) },
      { ...intent, subject: "lares: update something else" },
      { ...intent, before: head },
    ];
    for (const fake of forged) {
      writeIntent(dir, fake);
      const result = await recoverIntent({ vault: dir, git: gitFn(dir), now: Date.now });
      expect(result.blocked).toBe(false);
      expect(git(dir, "status", "--porcelain")).toBe(stale);
      expect(existsSync(intentFile(dir))).toBe(false);
    }
    // The genuine record still works.
    writeIntent(dir, intent);
    const result = await recoverIntent({ vault: dir, git: gitFn(dir), now: Date.now });
    expect(result.notes.join("\n")).toContain("Lares finished it");
    expect(git(dir, "status", "--porcelain")).toBe("");
  });

  test("a user's own commit with the recorded parent is not taken for the automatic one", async () => {
    const dir = vault();
    const before = git(dir, "rev-parse", "HEAD").trim();
    write(dir, "notes/u.md", "# U\n");
    git(dir, "add", "notes/u.md");
    git(dir, "commit", "-q", "-m", "a commit by hand");
    const tree = git(dir, "rev-parse", "HEAD^{tree}").trim();
    // A record that matches the parent and tree exactly but not the subject.
    writeIntent(
      dir,
      newIntent(
        { session: "s1", before, tree, subject: "lares: update notes/u.md", paths: [], written: {}, imports: [] },
        1,
      ),
    );
    const result = await recoverIntent({ vault: dir, git: gitFn(dir), now: Date.now });
    expect(result.notes.join("\n")).toContain("can't tell whether it was recorded");
    expect(existsSync(intentFile(dir))).toBe(false);
    expect(git(dir, "status", "--porcelain")).toBe("");
  });

  test("when the user committed on top before anyone looked, the commit is still recognised and the index is left alone", async () => {
    const { dir } = await cutAndKept();
    write(dir, "notes/after.md", "# After\n");
    git(dir, "add", "notes/after.md");
    git(dir, "commit", "-q", "-m", "by hand, on top");
    const staged = git(dir, "ls-files", "-s");
    const result = await recoverIntent({ vault: dir, git: gitFn(dir), now: Date.now });
    expect(result.blocked).toBe(false);
    expect(result.notes.join("\n")).toContain("The branch has moved on since");
    expect(git(dir, "ls-files", "-s")).toBe(staged);
    expect(existsSync(intentFile(dir))).toBe(false);
    expect(readTurnState(dir, "s1").paths).toEqual([]);
  });

  test("paths named in a record never reach Git or the file system: the index sync comes from Git's own diff", async () => {
    const { dir, intent } = await cutAndKept();
    write(dir, "notes/existing.md", "# Existing\nstaged by the user\n");
    git(dir, "add", "notes/existing.md");
    const config = readFileSync(join(dir, ".git/config"), "utf8");
    writeIntent(dir, {
      ...intent,
      settled: false,
      paths: ["notes/existing.md", ".git/config", "../../outside.md", "/etc/hosts", "notes/a.md"],
      written: { "notes/existing.md": "x", ".git/config": "x", "../../outside.md": "x" },
    });
    await recoverIntent({ vault: dir, git: gitFn(dir), now: Date.now });
    expect(readFileSync(join(dir, ".git/config"), "utf8")).toBe(config);
    expect(git(dir, "show", ":notes/existing.md")).toBe("# Existing\nstaged by the user\n");
    expect(git(dir, "status", "--porcelain")).toBe("M  notes/existing.md\n");
  });

  test("a damaged record is set aside, not trusted and not left in the way", async () => {
    const dir = vault();
    await agentWrites(dir, "notes/a.md", "# A\n");
    write(dir, INTENT_PATH, '{"version":1,"before":"not a commit"}');
    const decision = await call(dir, "turn-end", { session: "s1" });
    expect(contextOf(decision)).toBe("Committed: lares: update notes/a.md");
    expect(reasonOf(decision)).toContain("Set aside an unreadable record");
    expect(existsSync(intentFile(dir))).toBe(false);
    expect(readdirSync(join(dir, ".lares/state")).some((f) => f.startsWith("turn-commit.damaged-"))).toBe(true);
  });

  test("when Git cannot be read, the record stays and nothing new is committed until it can", async () => {
    const { dir } = await cutAndKept();
    await agentWrites(dir, "notes/b.md", "# B\n");
    const unreadable: Runner = async (cmd, options) =>
      subcommand(cmd) === "rev-parse" ? null : runProcess(cmd, options);
    const first = await call(dir, "turn-end", { session: "s1" }, { run: unreadable });
    expect(reasonOf(first)).toContain("could not be read just now");
    expect(reasonOf(first)).toContain("No new commit was made this turn");
    expect(existsSync(intentFile(dir))).toBe(true);
    const second = await call(dir, "turn-end", { session: "s1" });
    expect(contextOf(second)).toBe("Committed: lares: update notes/b.md");
    expect(git(dir, "status", "--porcelain")).toBe("");
  });

  test("a record whose owner has newer writes keeps them pending", async () => {
    const { dir, intent } = await cutAndKept();
    // The pending list was already settled for this record; the owner then wrote the file again.
    writeIntent(dir, { ...intent, settled: false });
    writeTurnState(dir, { paths: ["notes/a.md"], retries: 0, written: { "notes/a.md": "newer-fingerprint" } }, "s1");
    await recoverIntent({ vault: dir, git: gitFn(dir), now: Date.now });
    expect(readTurnState(dir, "s1").paths).toEqual(["notes/a.md"]);
    expect(git(dir, "status", "--porcelain")).toBe("");
  });
});

describe("a stale per-session state lock", () => {
  const deadLock = (dir: string, name: string) => {
    const dead = Bun.spawnSync(["true"]).pid;
    const file = join(dir, `.lares/state/${name}.lock`);
    writeFileSync(file, `${dead}\n${hostname()}\n2026-12-01T09:00:00.000Z\n`);
    return file;
  };

  test.skipIf(process.platform === "win32")(
    "hit after the commit landed: the index is repaired first, the commit is reported, the imports stay unconsumed until the lock is cleared",
    async () => {
      const dir = vault();
      const sha = "a".repeat(64);
      await updateTurnState(dir, "s1", (s) => ({ ...s, imports: [{ mapping: "demo-bank", sha256: sha }] }));
      await agentWrites(dir, "notes/a.md", "# A\n");
      const lock = deadLock(dir, "turn-s1");
      const lockText = readFileSync(lock, "utf8");

      const first = await call(dir, "turn-end", { session: "s1" });
      expect(contextOf(first)).toBe("Committed: lares: update notes/a.md");
      expect(reasonOf(first)).toContain("The commit is recorded, but this session's pending list could not be updated");
      expect(reasonOf(first)).toContain(".lares/state/turn-s1.lock");
      expect(reasonOf(first)).not.toContain("did not run");
      expect(reasonOf(first)).not.toContain("Nothing was committed");
      // The index is not left behind (a plain `git commit` by the user would not undo the commit).
      expect(git(dir, "status", "--porcelain", "--", "notes")).toBe("");
      expect(git(dir, "log", "-1", "--format=%B")).toContain(`Lares-Import: demo-bank ${sha}`);
      // Nothing was settled, nothing lost: the import is still there, the record waits, the lock is untouched.
      expect(readTurnState(dir, "s1").imports).toEqual([{ mapping: "demo-bank", sha256: sha }]);
      const kept = readIntent(dir);
      expect(kept !== null && "intent" in kept && kept.intent.settled).toBe(false);
      expect(readFileSync(lock, "utf8")).toBe(lockText);

      // The next turn-end cannot settle either: it says so, commits nothing new, and removes nothing.
      const second = await call(dir, "turn-end", { session: "s1" });
      expect(reasonOf(second)).toContain("could not be updated");
      expect(reasonOf(second)).toContain("No new commit was made this turn");
      expect(existsSync(lock)).toBe(true);
      expect(readTurnState(dir, "s1").imports).toEqual([{ mapping: "demo-bank", sha256: sha }]);

      // The person clears it: the import is used up once, the paths settle, the record goes.
      rmSync(lock);
      await call(dir, "turn-end", { session: "s1" });
      expect(readTurnState(dir, "s1")).toMatchObject({ paths: [], imports: [] });
      expect(existsSync(intentFile(dir))).toBe(false);
    },
  );

  test.skipIf(process.platform === "win32")(
    "hit when no commit was recorded: said as a lock problem, never as 'nothing was committed' or 'did not run'",
    async () => {
      const dir = vault();
      hookScript(dir, "pre-commit", "echo rejected >&2\nexit 1");
      await agentWrites(dir, "notes/a.md", "# A\n");
      deadLock(dir, "turn-s1");
      const decision = await call(dir, "turn-end", { session: "s1" });
      expect(decision.decision).toBe("done");
      const reason = reasonOf(decision);
      expect(reason).toContain("The automatic commit could not finish");
      expect(reason).toContain(".lares/state/turn-s1.lock");
      expect(reason).toContain("Lares never removes a lock itself");
      expect(reason).not.toContain("did not run this turn");
      expect(reason).not.toContain("Nothing was committed");
    },
  );

  test.skipIf(process.platform === "win32")(
    "settling is exactly-once whatever fails or repeats, and a failed settle changes nothing",
    async () => {
      const dir = vault();
      const spent = { mapping: "demo-bank", sha256: "a".repeat(64) };
      const later = { mapping: "demo-bank", sha256: "b".repeat(64) };
      const intent = newIntent(
        {
          session: "s1",
          before: "a".repeat(40),
          tree: "b".repeat(40),
          subject: "lares: update notes/a.md",
          paths: ["notes/a.md"],
          written: { "notes/a.md": "f1" },
          imports: [spent],
        },
        1,
      );
      writeTurnState(
        dir,
        { paths: ["notes/a.md"], retries: 1, written: { "notes/a.md": "f1" }, imports: [spent] },
        "s1",
      );
      // A failing settle (stale lock) leaves paths and imports exactly as they were.
      const lock = deadLock(dir, "turn-s1");
      await expect(settleOwner(dir, intent, Date.now)).rejects.toThrow();
      expect(readTurnState(dir, "s1")).toMatchObject({ paths: ["notes/a.md"], imports: [spent], retries: 1 });
      rmSync(lock);
      // Settling uses the import up; a second settle (a kill between settling and marking the record) does not
      // touch an import recorded since.
      await settleOwner(dir, intent, Date.now);
      expect(readTurnState(dir, "s1")).toMatchObject({ paths: [], imports: [], retries: 0 });
      await updateTurnState(dir, "s1", (st) => ({ ...st, imports: [later] }));
      await settleOwner(dir, intent, Date.now);
      expect(readTurnState(dir, "s1").imports).toEqual([later]);
      // A path the agent wrote again since stays pending.
      writeTurnState(
        dir,
        { paths: ["notes/a.md"], retries: 0, written: { "notes/a.md": "f2" }, imports: [later] },
        "s1",
      );
      await settleOwner(dir, intent, Date.now);
      expect(readTurnState(dir, "s1")).toMatchObject({ paths: ["notes/a.md"], imports: [later] });
    },
  );
});

describe("a busy commit lock with a record waiting", () => {
  const record = (dir: string, pid: number, host: string) =>
    writeIntent(dir, {
      ...newIntent(
        {
          session: "s1",
          before: "a".repeat(40),
          tree: "b".repeat(40),
          subject: "lares: update notes/a.md",
          paths: [],
          written: {},
          imports: [],
        },
        1,
      ),
      pid,
      host,
    });

  test.skipIf(process.platform === "win32")(
    "the warning does not depend on the lock naming the same process or host as the record",
    async () => {
      const dir = vault();
      await agentWrites(dir, "notes/a.md", "# A\n");
      const dead = Bun.spawnSync(["true"]).pid;
      writeFileSync(join(dir, ".lares/state/commit.lock"), `${dead}\n${hostname()}\n2026-12-01T09:00:00.000Z\n`);
      // The record was written by another process and another host name (names change with the network).
      record(dir, dead + 1, "an-earlier-host-name");
      const stale = reasonOf(await call(dir, "turn-end", { session: "s1" }));
      expect(stale).toContain('A record of an automatic commit ("lares: update notes/a.md") is waiting');
      expect(stale).toContain("stray `git commit` or pre-commit process");
      expect(stale).not.toContain("That command was in the middle");
      expect(stale).not.toContain("Nothing was committed");

      // A lock whose holder looks alive (another host name, or a reused process id) is waited for, then reported
      // with the same warning.
      writeFileSync(join(dir, ".lares/state/commit.lock"), `${process.pid}\nanother-host\n2026-12-01T09:00:00.000Z\n`);
      const live = reasonOf(await call(dir, "turn-end", { session: "s1" }, { limits: { lockWaitMs: 100 } }));
      expect(live).toContain("The automatic commit did not run this turn");
      expect(live).toContain('A record of an automatic commit ("lares: update notes/a.md") is waiting');
      expect(live).not.toContain("Nothing was committed");
    },
  );
});

describe("Windows-style file trouble degrades instead of throwing", () => {
  async function stale() {
    const dir = vault();
    const lock = join(dir, ".git/index.lock");
    writeFileSync(lock, "foreign\n");
    await agentWrites(dir, "notes/a.md", "# A\n");
    await call(dir, "turn-end", { session: "s1" }, { run: cutAfterCommit });
    rmSync(lock);
    const stored = readIntent(dir);
    if (stored === null || !("intent" in stored)) throw new Error("the record should be kept");
    return { dir, before: stored.intent.before, head: git(dir, "rev-parse", "HEAD").trim() };
  }
  const busy = (code: string) => Object.assign(new Error(code), { code });

  test("a rename onto an index another program has open is retried briefly, then reported without leaving the lock", async () => {
    const { dir, before, head } = await stale();
    let calls = 0;
    const flaky = (from: string, to: string) => {
      if (calls++ < 2) throw busy("EBUSY");
      renameSync(from, to);
    };
    const ok = await syncIndex(dir, gitFn(dir), before, head, { renameFile: flaky });
    expect(ok.blocked).toBeNull();
    expect(calls).toBe(3);
    expect(git(dir, "status", "--porcelain", "--", "notes")).toBe("");

    const again = await stale();
    const indexBefore = readFileSync(join(again.dir, ".git/index"));
    const never = await syncIndex(again.dir, gitFn(again.dir), again.before, again.head, {
      renameFile: () => {
        throw busy("EPERM");
      },
    });
    expect(never.blocked).toContain("could not be replaced");
    expect(existsSync(join(again.dir, ".git/index.lock"))).toBe(false);
    expect(readFileSync(join(again.dir, ".git/index"))).toEqual(indexBefore);
    expect(stateFiles(again.dir)).toEqual([]);
  });

  test("removing a file that cannot be removed does not throw", () => {
    const dir = vault();
    expect(removeQuietly(join(dir, "does-not-exist"))).toBe(true);
    write(dir, "scratch.tmp", "x");
    expect(removeQuietly(join(dir, "scratch.tmp"))).toBe(true);
    // A folder is refused by `rmSync` without `recursive`, as a file another program holds is on Windows.
    expect(removeQuietly(join(dir, "notes"))).toBe(false);
    expect(existsSync(join(dir, "notes"))).toBe(true);
  });
});

describe("the recovery record is Lares's own", () => {
  test("an agent cannot write it, or the lock, through the pre-write hook; other state files stay writable", async () => {
    const dir = vault();
    for (const path of [".lares/state/turn-commit.json", ".lares/state/turn-commit.damaged-ab12cd.json"]) {
      const denied = await call(dir, "pre-write", { writes: [{ path, content: "{}" }] });
      expect(denied.decision, path).toBe("deny");
    }
    expect(
      (await call(dir, "pre-write", { writes: [{ path: ".lares/state/notes.json", content: "{}" }] })).decision,
    ).toBe("allow");
  });

  test("the session start says when an earlier automatic commit is waiting to be settled", async () => {
    const dir = vault();
    const first = await call(dir, "session-start", { session: "s1" });
    expect(first.decision === "allow" && first.context).not.toContain("was cut before it finished");
    writeFileSync(join(dir, ".git/index.lock"), "foreign\n");
    await agentWrites(dir, "notes/a.md", "# A\n");
    await call(dir, "turn-end", { session: "s1" });
    const second = await call(dir, "session-start", { session: "s1" });
    expect(second.decision === "allow" && second.context).toContain("was cut before it finished");
    rmSync(join(dir, ".git/index.lock"));
    await call(dir, "turn-end", { session: "s1" });
    const third = await call(dir, "session-start", { session: "s1" });
    expect(third.decision === "allow" && third.context).not.toContain("was cut before it finished");
  });
});

describe("the recovery record", () => {
  const good = {
    version: 1,
    session: "s1",
    before: "a".repeat(40),
    tree: "b".repeat(40),
    subject: "lares: update notes/a.md",
    paths: ["notes/a.md"],
    written: { "notes/a.md": "file:abc" },
    imports: [{ mapping: "demo-bank", sha256: "c".repeat(64) }],
    settled: false,
    pid: 1234,
    host: "demo-host",
    at: 1,
  };
  test("parses a well-formed record and refuses anything else", () => {
    expect(parseIntent(JSON.stringify(good))).toEqual(good as CommitIntent);
    expect(parseIntent(JSON.stringify({ ...good, session: null }))?.session).toBeNull();
    const bad: object[] = [
      { ...good, version: 2 },
      { ...good, before: "HEAD" },
      { ...good, before: "../../etc" },
      { ...good, tree: "z".repeat(40) },
      { ...good, session: "../escape" },
      { ...good, session: "" },
      { ...good, paths: "notes/a.md" },
      { ...good, paths: [1] },
      { ...good, written: [] },
      { ...good, written: { a: 1 } },
      { ...good, imports: 1 },
      { ...good, imports: [{ mapping: "demo-bank", sha256: "xyz" }] },
      { ...good, imports: [{ mapping: 3, sha256: "c".repeat(64) }] },
      { ...good, imports: [null] },
      { ...good, settled: "yes" },
      { ...good, pid: 0 },
      { ...good, host: 3 },
      { ...good, subject: "x".repeat(5000) },
    ];
    for (const record of bad)
      expect(parseIntent(JSON.stringify(record)), JSON.stringify(record).slice(0, 80)).toBeNull();
    for (const text of ["", "null", "[]", "not json", "123"]) expect(parseIntent(text)).toBeNull();
  });
});
