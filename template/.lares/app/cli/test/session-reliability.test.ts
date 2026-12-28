/**
 * Git and session reliability (0.6.0): changes a stopped session left uncommitted, the owner's uncommitted edits, a
 * restored source, a lock left behind and a nested repository. Each test reproduces the reported failure on a
 * temporary vault, then checks the user-visible outcome.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { doctor } from "../src/doctor.ts";
import { type HookDecision, hook } from "../src/hook.ts";
import { describeLeft, leftChanges } from "../src/pending.ts";
import { type Runner, runProcess } from "../src/process.ts";
import { recordCommand } from "../src/record.ts";
import { checkSafety, defaultSafetyContext } from "../src/safety.ts";
import { todayCommand } from "../src/today.ts";
import { readTurnState, recordWrites, writeTurnState } from "../src/turn-state.ts";
import { git, tempVault, write } from "./git-vault.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const NOW = Date.UTC(2026, 11, 16, 9, 0, 0);
const HOUR = 3_600_000;

function vault(): string {
  const v = tempVault();
  cleanups.push(v.cleanup);
  write(v.dir, "notes/existing.md", "# Existing\n");
  git(v.dir, "add", "-A");
  git(v.dir, "commit", "-q", "-m", "init");
  return v.dir;
}

async function call(dir: string, event: string, input: object, now = NOW): Promise<HookDecision> {
  const result = await hook(event, JSON.stringify(input), { vault: dir, now: () => now });
  expect(result.code).toBe(0);
  return JSON.parse(result.out) as HookDecision;
}

/** A file tool's write as the hooks see it: pre-write, the write, post-write. */
async function agentWrites(dir: string, session: string, path: string, text: string, now = NOW) {
  const before = await call(dir, "pre-write", { session, writes: [{ path, content: text }] }, now);
  expect(before.decision).toBe("allow");
  write(dir, path, text);
  return call(dir, "post-write", { agent: "claude-code", session, paths: [path] }, now);
}

const text = (d: HookDecision) => ("reason" in d ? (d.reason ?? "") : "") + ("context" in d ? (d.context ?? "") : "");
const head = (dir: string) => git(dir, "rev-parse", "HEAD").trim();
const status = (dir: string) => git(dir, "status", "--porcelain").trim();

/** A lock file whose holder is a process that has already exited on this computer. */
function leftLock(dir: string, name: string): void {
  const pid = Bun.spawnSync(["true"]).pid;
  write(dir, `.lares/state/${name}.lock`, `${pid}\n${hostname()}\n2026-12-16T08:00:00.000Z\n`);
}

describe("#7 changes left by a session that stopped midway are reported", () => {
  async function abandoned(dir: string) {
    await agentWrites(dir, "s-old", "notes/draft.md", "# Draft\n", NOW - 3 * HOUR);
    // The agent or terminal closed: no turn-end ever ran for s-old.
  }

  test("doctor warns, lares today lists them, and another session's start mentions them", async () => {
    const dir = vault();
    await abandoned(dir);
    const findings = await checkSafety({ ...defaultSafetyContext(dir, null, runProcess), now: NOW });
    const left = findings.filter((f) => f.code === "safety.session-pending");
    expect(left).toHaveLength(1);
    expect(left[0]?.severity).toBe("warning");
    expect(left[0]?.message).toContain("agent session s-old");
    expect(left[0]?.message).toContain("notes/draft.md");

    const today = await todayCommand({ vault: dir, json: false, date: "2026-12-16", clock: () => NOW });
    expect(today.out).toContain("Uncommitted agent changes");
    expect(today.out).toContain("notes/draft.md");
    const json = JSON.parse((await todayCommand({ vault: dir, json: true, date: "2026-12-16", clock: () => NOW })).out);
    expect(json.uncommitted[0].session).toBe("s-old");

    const start = await call(dir, "session-start", { session: "s-new" });
    expect(text(start)).toContain("agent session s-old");
    expect(text(start)).toContain("notes/draft.md");
  });

  test("a session still working, or changes the owner committed since, are not reported", async () => {
    const dir = vault();
    await agentWrites(dir, "s-busy", "notes/busy.md", "# Busy\n", NOW - 10 * 60_000);
    await abandoned(dir);
    git(dir, "add", "notes/draft.md");
    git(dir, "commit", "-q", "-m", "owner commits the draft");
    const findings = await checkSafety({ ...defaultSafetyContext(dir, null, runProcess), now: NOW });
    expect(findings.filter((f) => f.code === "safety.session-pending")).toEqual([]);
    const today = await todayCommand({ vault: dir, json: false, date: "2026-12-16", clock: () => NOW });
    expect(today.out).not.toContain("Uncommitted agent changes");
  });

  test("the pre-commit floor (doctor --staged) does not repeat the warning", async () => {
    const dir = vault();
    await abandoned(dir);
    const staged = await doctor({ vault: dir, json: true, staged: true, only: "safety" });
    expect(staged.out).not.toContain("safety.session-pending");
  });
});

describe("#7 what is said about left changes never risks the owner's edits", () => {
  /** Git that cannot be read at all. */
  const unreadable: Runner = async () => null;

  /** The three places that report left changes: doctor, `lares today` and another session's start. */
  async function reports(dir: string): Promise<string[]> {
    const findings = await checkSafety({ ...defaultSafetyContext(dir, null, runProcess), now: NOW });
    const doctorText = findings.filter((f) => f.code === "safety.session-pending").map((f) => f.message);
    const today = await todayCommand({ vault: dir, json: false, date: "2026-12-16", clock: () => NOW });
    const start = await call(dir, "session-start", { session: "s-new" });
    expect(doctorText).toHaveLength(1);
    return [...doctorText, today.out, text(start)];
  }

  test("a file that held the owner's draft is offered neither for discard nor for resume", async () => {
    const dir = vault();
    write(dir, "notes/existing.md", "# Existing\nowner draft\n");
    await agentWrites(dir, "s-old", "notes/existing.md", "# Existing\nowner draft\nagent line\n", NOW - 3 * HOUR);
    const [left] = await leftChanges(dir, runProcess, NOW);
    expect(left?.mixed).toEqual(["notes/existing.md"]);
    for (const message of await reports(dir)) {
      expect(message).toContain("notes/existing.md may also hold your own uncommitted edits");
      expect(message).toContain("git diff");
      expect(message).not.toContain("resume");
      expect(message).not.toContain("or discard");
      expect(message).not.toContain("commit them");
    }
  });

  test("only the agent's own paths are offered for a commit by resuming the session", async () => {
    const dir = vault();
    await agentWrites(dir, "s-old", "notes/draft.md", "# Draft\n", NOW - 3 * HOUR);
    const [left] = await leftChanges(dir, runProcess, NOW);
    expect(left?.mixed).toEqual([]);
    expect(describeLeft(left as NonNullable<typeof left>)).toContain("resume that session");
    for (const message of await reports(dir)) {
      expect(message).toContain("resume that session");
      expect(message).not.toContain("discard");
      expect(message).not.toContain("may also hold");
    }
  });

  test("one session with both kinds names the paths that may hold the owner's edits, and offers no resume", async () => {
    const dir = vault();
    write(dir, "notes/existing.md", "# Existing\nowner draft\n");
    await agentWrites(dir, "s-old", "notes/existing.md", "# Existing\nowner draft\nagent\n", NOW - 3 * HOUR);
    await agentWrites(dir, "s-old", "notes/new.md", "# New\n", NOW - 3 * HOUR);
    const [left] = await leftChanges(dir, runProcess, NOW);
    expect(left?.paths).toEqual(["notes/existing.md", "notes/new.md"]);
    expect(left?.mixed).toEqual(["notes/existing.md"]);
    for (const message of await reports(dir)) {
      expect(message).toContain("notes/existing.md, notes/new.md");
      expect(message).toContain("notes/existing.md may also hold");
      expect(message).not.toContain("resume");
    }
  });

  test("a path edited after the agent wrote it may hold the owner's edits too", async () => {
    const dir = vault();
    await agentWrites(dir, "s-old", "notes/draft.md", "# Draft\n", NOW - 3 * HOUR);
    write(dir, "notes/draft.md", "# Draft\nowner edit\n");
    const [left] = await leftChanges(dir, runProcess, NOW);
    expect(left?.mixed).toEqual(["notes/draft.md"]);
    expect(describeLeft(left as NonNullable<typeof left>)).not.toContain("resume");
  });

  test("changes recorded outside any session have no session to resume", async () => {
    const dir = vault();
    write(dir, "notes/draft.md", "# Draft\n");
    writeTurnState(dir, recordWrites(dir, { paths: [], retries: 0, seen: NOW - 3 * HOUR }, ["notes/draft.md"]));
    const [left] = await leftChanges(dir, runProcess, NOW);
    expect(left?.session).toBeNull();
    const message = describeLeft(left as NonNullable<typeof left>);
    expect(message).toContain("written outside any agent session");
    expect(message).toContain("commit them yourself");
    expect(message).not.toContain("resume");
    expect(message).not.toContain("discard");
  });

  test("Git that cannot be read leaves every path unchecked, with no advice to resume or discard", async () => {
    const dir = vault();
    await agentWrites(dir, "s-old", "notes/draft.md", "# Draft\n", NOW - 3 * HOUR);
    const [left] = await leftChanges(dir, unreadable, NOW);
    expect(left?.unchecked).toBe(true);
    expect(left?.mixed).toEqual(["notes/draft.md"]);
    const message = describeLeft(left as NonNullable<typeof left>);
    expect(message).toContain("Git could not be read");
    expect(message).toContain("git status");
    expect(message).not.toContain("resume");
    expect(message).not.toContain("discard");
  });

  test("a note about a path the session never recorded, or a path that is clean again, is not a finding", async () => {
    const dir = vault();
    // The owner's draft was noted when a write was announced, but the session never recorded the write.
    write(dir, "notes/owner.md", "# Owner\n");
    await agentWrites(dir, "s-old", "notes/draft.md", "# Draft\n", NOW - 3 * HOUR);
    const state = readTurnState(dir, "s-old");
    writeTurnState(dir, { ...state, before: ["notes/owner.md"] }, "s-old");
    const [left] = await leftChanges(dir, runProcess, NOW);
    expect(left?.paths).toEqual(["notes/draft.md"]);
    expect(left?.mixed).toEqual([]);
    // The owner commits both: nothing is left to report.
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "owner commits");
    expect(await leftChanges(dir, runProcess, NOW)).toEqual([]);
  });
});

describe("#8 the owner's uncommitted edits are never committed as the agent's", () => {
  test("a file the owner had changed before the agent wrote it is left for the owner, with a note", async () => {
    const dir = vault();
    write(dir, "notes/existing.md", "# Existing\nowner draft\n");
    const start = head(dir);
    await agentWrites(dir, "s1", "notes/existing.md", "# Existing\nowner draft\nagent line\n");
    await agentWrites(dir, "s1", "notes/new.md", "# New\n");
    const end = await call(dir, "turn-end", { agent: "claude-code", session: "s1" });
    expect(text(end)).toContain("notes/existing.md already had uncommitted changes before the agent edited it");
    // The agent's own new file is committed; the owner's draft is not.
    expect(git(dir, "show", "--name-only", "--format=", "HEAD").trim()).toBe("notes/new.md");
    expect(git(dir, "show", "HEAD:notes/existing.md")).toBe("# Existing\n");
    expect(head(dir)).not.toBe(start);
    expect(readTurnState(dir, "s1").paths).toEqual([]);
    expect(readTurnState(dir, "s1").before ?? []).toEqual([]);
  });

  test("an untracked file the owner created counts as theirs too", async () => {
    const dir = vault();
    write(dir, "notes/owner.md", "# Owner\n");
    await agentWrites(dir, "s1", "notes/owner.md", "# Owner\nagent\n");
    const end = await call(dir, "turn-end", { session: "s1" });
    expect(text(end)).toContain("notes/owner.md already had uncommitted changes");
    expect(status(dir)).toContain("?? notes/owner.md");
  });

  test("the agent's second write in the same turn is still the agent's, and a clean file is committed", async () => {
    const dir = vault();
    await agentWrites(dir, "s1", "notes/existing.md", "# Existing\none\n");
    await agentWrites(dir, "s1", "notes/existing.md", "# Existing\ntwo\n");
    const end = await call(dir, "turn-end", { session: "s1" });
    expect(text(end)).toContain("Committed: lares: update notes/existing.md");
    expect(status(dir)).toBe("");
  });

  test("once the owner commits their draft, the next agent write is committed normally", async () => {
    const dir = vault();
    write(dir, "notes/existing.md", "# Existing\ndraft\n");
    await agentWrites(dir, "s1", "notes/existing.md", "# Existing\ndraft\nagent\n");
    await call(dir, "turn-end", { session: "s1" });
    git(dir, "commit", "-q", "-am", "owner");
    await agentWrites(dir, "s1", "notes/existing.md", "# Existing\ndraft\nagent\nmore\n");
    const end = await call(dir, "turn-end", { session: "s1" });
    expect(text(end)).toContain("Committed:");
  });
});

describe("#13 a source restored to its first committed content no longer blocks commits", () => {
  test("doctor errors while it differs, and warns once it is restored; the restore can be committed", async () => {
    const dir = vault();
    write(dir, "sources/demo-bank/a.csv", "a,b\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "ingest");
    const first = head(dir);
    // The Git hooks were not installed (stub hooks): the change reaches history.
    write(dir, "sources/demo-bank/a.csv", "a,b\n1,2\n");
    git(dir, "commit", "-q", "-am", "edit a source");
    const errors = async (staged = false) =>
      (await checkSafety({ ...defaultSafetyContext(dir, null, runProcess), staged })).filter((f) =>
        f.code.startsWith("safety.source-"),
      );
    const modified = await errors();
    expect(modified.map((f) => [f.code, f.severity])).toEqual([["safety.source-modified", "error"]]);
    expect(modified[0]?.message).toContain(`git restore --source=${first.slice(0, 12)} --staged --worktree`);

    git(dir, "restore", `--source=${first}`, "--staged", "--worktree", "--", "sources/demo-bank/a.csv");
    // The pre-commit floor judges the restore by what it commits, not by the HEAD it repairs.
    expect((await errors(true)).map((f) => f.severity)).toEqual(["warning"]);
    // The fixture pins no real Bun version: that check is not what this test is about.
    const safetyContext = (v: string) => defaultSafetyContext(v, null, runProcess);
    const floor = await doctor({ vault: dir, json: false, staged: true, only: "safety", safetyContext });
    expect(floor.out).not.toContain("error ");
    expect(floor.code).toBe(0);
    git(dir, "commit", "-q", "-m", "restore the source");
    const after = await errors();
    expect(after.map((f) => [f.code, f.severity])).toEqual([["safety.source-restored", "warning"]]);
    expect((await doctor({ vault: dir, json: false, only: "safety", safetyContext })).code).toBe(0);
  });

  test("a restored file that is edited again, or deleted, is an error again", async () => {
    const dir = vault();
    write(dir, "sources/demo-bank/a.csv", "a,b\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "ingest");
    git(dir, "rm", "-q", "sources/demo-bank/a.csv");
    git(dir, "commit", "-q", "-m", "delete a source");
    write(dir, "sources/demo-bank/a.csv", "a,b\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "back");
    const codes = async () =>
      (await checkSafety(defaultSafetyContext(dir, null, runProcess)))
        .filter((f) => f.code.startsWith("safety.source-"))
        .map((f) => f.code);
    expect(await codes()).toEqual(["safety.source-restored"]);
    write(dir, "sources/demo-bank/a.csv", "a,b\nx\n");
    expect(await codes()).toEqual(["safety.source-modified"]);
    writeFileSync(join(dir, "sources/demo-bank/a.csv"), "a,b\n");
    git(dir, "update-index", "--chmod=+x", "sources/demo-bank/a.csv");
    expect(await codes()).toEqual(["safety.source-modified"]);
  });
});

describe("#19 a lock left behind is reported, never turned into wrong information", () => {
  test("post-write says the file was written but not recorded, and turn-end says why it commits nothing", async () => {
    const dir = vault();
    leftLock(dir, "turn-s1");
    write(dir, "notes/a.md", "# A\n");
    const post = await call(dir, "post-write", { session: "s1", paths: ["notes/a.md"] });
    expect(post.decision).toBe("allow");
    const feedback = "feedback" in post ? (post.feedback ?? "") : "";
    expect(feedback).toContain("Written but not recorded for the end-of-turn commit: notes/a.md");
    expect(feedback).toContain("delete .lares/state/turn-s1.lock");
    expect(feedback).not.toContain("Nothing was written");
    const end = await call(dir, "turn-end", { session: "s1" });
    expect(end.decision).toBe("done");
    expect(text(end)).toContain(".lares/state/turn-s1.lock");
    expect(text(end)).toContain("lares record --session s1");
    // Lares never removes the lock itself.
    expect(readFileSync(join(dir, ".lares/state/turn-s1.lock"), "utf8")).toContain(hostname());
  });

  test("pre-write refuses a write it could not note as the owner's, rather than lose that", async () => {
    const dir = vault();
    write(dir, "notes/existing.md", "# Existing\ndraft\n");
    leftLock(dir, "turn-s1");
    const pre = await call(dir, "pre-write", { session: "s1", writes: [{ path: "notes/existing.md", content: "x" }] });
    expect(pre.decision).toBe("deny");
    expect(text(pre)).toContain("already has uncommitted changes");
    // A clean file needs no note, so the lock does not stand in the way.
    const clean = await call(dir, "pre-write", { session: "s1", writes: [{ path: "notes/b.md", content: "x" }] });
    expect(clean.decision).toBe("allow");
  });
});

describe("#19 what is said is only what is known when Git or a lock gets in the way", () => {
  const unreadable: Runner = async () => null;

  async function preWriteWith(dir: string, run: Runner): Promise<HookDecision> {
    const result = await hook(
      "pre-write",
      JSON.stringify({ session: "s1", writes: [{ path: "notes/existing.md", content: "x" }] }),
      {
        vault: dir,
        now: () => NOW,
        run,
      },
    );
    expect(result.code).toBe(0);
    return JSON.parse(result.out) as HookDecision;
  }

  test("pre-write that cannot read Git and cannot note it does not claim the file has changes", async () => {
    const dir = vault();
    leftLock(dir, "turn-s1");
    const pre = await preWriteWith(dir, unreadable);
    expect(pre.decision).toBe("deny");
    expect(text(pre)).toContain(
      "Git could not be read to tell whether notes/existing.md already has uncommitted changes",
    );
    expect(text(pre)).toContain(".lares/state/turn-s1.lock");
    expect(text(pre)).not.toContain("Not written: notes/existing.md already has uncommitted changes");
  });

  test("pre-write that can only clear an old note says the file is clean, not that it has changes", async () => {
    const dir = vault();
    writeTurnState(dir, { paths: [], retries: 0, before: ["notes/existing.md"], seen: NOW }, "s1");
    leftLock(dir, "turn-s1");
    const pre = await preWriteWith(dir, runProcess);
    expect(pre.decision).toBe("deny");
    expect(text(pre)).toContain("could not clear its earlier note that notes/existing.md had uncommitted changes");
    expect(text(pre)).toContain("clean now");
    expect(text(pre)).not.toContain("already has uncommitted changes");
  });

  test("a note made while Git was unreadable is worded as unsure at turn-end", async () => {
    const dir = vault();
    const pre = await preWriteWith(dir, unreadable);
    expect(pre.decision).toBe("allow");
    expect(readTurnState(dir, "s1").before).toEqual(["notes/existing.md"]);
    write(dir, "notes/existing.md", "# Existing\nagent\n");
    await call(dir, "post-write", { agent: "claude-code", session: "s1", paths: ["notes/existing.md"] });
    const end = await call(dir, "turn-end", { session: "s1" });
    expect(text(end)).toContain("or Git could not be read to tell at that point");
    expect(text(end)).toContain("git diff");
    expect(text(end)).toContain("do not advise discarding");
    expect(status(dir)).toContain("M notes/existing.md");
  });
});

describe("#21 a nested Git repository is refused, not recorded as a pointer", () => {
  function nested(dir: string) {
    write(dir, "areas/code/repo/main.txt", "code\n");
    git(join(dir, "areas/code/repo"), "init", "-q");
    git(join(dir, "areas/code/repo"), "add", "-A");
    git(join(dir, "areas/code/repo"), "commit", "-q", "-m", "inner");
  }

  test("lares record refuses the folder, and a file inside it", async () => {
    const dir = vault();
    nested(dir);
    for (const path of ["areas/code", "areas/code/repo", "areas/code/repo/main.txt"]) {
      const result = await recordCommand(["--session", "s1", path], dir, { cwd: dir, env: {}, now: () => NOW });
      expect(result.code).toBe(1);
      expect(result.out).toContain("separate Git repository");
    }
    expect(readTurnState(dir, "s1").paths).toEqual([]);
  });

  test("turn-end does not commit a recorded nested repository", async () => {
    const dir = vault();
    nested(dir);
    const start = head(dir);
    writeTurnState(
      dir,
      { paths: ["areas/code/repo/"], retries: 0, written: { "areas/code/repo/": "other" }, seen: NOW },
      "s1",
    );
    const end = await call(dir, "turn-end", { session: "s1" });
    expect(text(end)).toContain("inside a separate Git repository");
    expect(head(dir)).toBe(start);
    expect(git(dir, "ls-files", "-s").includes("160000")).toBe(false);
  });

  test("doctor warns about a repository the vault already tracks as a pointer", async () => {
    const dir = vault();
    nested(dir);
    git(dir, "add", "areas/code/repo");
    git(dir, "commit", "-q", "-m", "pointer");
    const findings = await checkSafety(defaultSafetyContext(dir, null, runProcess));
    const found = findings.filter((f) => f.code === "safety.nested-repository");
    expect(found.map((f) => [f.path, f.severity])).toEqual([["areas/code/repo", "warning"]]);
  });
});

describe("protected paths in pre-write are compared without case", () => {
  for (const path of [
    "Sources/demo-bank/a.csv",
    "SOURCES/demo-bank/a.csv",
    "sources./demo-bank/a.csv",
    "sources/_DROP/../demo-bank/a.csv",
    ".GIT/config",
    "areas/code/repo/.git/hooks/pre-commit",
    ".Lares/App/cli/src/main.ts",
    ".lares/UPSTREAM.lock",
    ".lares/state/Backup-Status.json",
  ])
    test(`denied: ${path}`, async () => {
      expect((await call(vault(), "pre-write", { writes: [{ path, content: "x" }] })).decision).toBe("deny");
    });
  test("sources/_drop/ stays writable", async () => {
    const decision = await call(vault(), "pre-write", { writes: [{ path: "sources/_drop/a.csv", content: "x" }] });
    expect(decision.decision).toBe("allow");
  });
});
