/**
 * Session-specific commit tracking, coordinated commits and `lares record`: concurrent agents in one vault never
 * commit each other's paths, and their commits never lose each other's work.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { ADAPTERS } from "../src/adapters/index.ts";
import { type HookDecision, hook } from "../src/hook.ts";
import { type Runner, runProcess } from "../src/process.ts";
import { parseRecordArgs, recordCommand } from "../src/record.ts";
import { listSessions, readTurnState, resolveSession, sessionKey } from "../src/turn-state.ts";
import { GIT_ENV, git, tempVault, write } from "./git-vault.ts";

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
  write(v.dir, "notes/doomed.md", "# Doomed\n");
  git(v.dir, "add", "-A");
  git(v.dir, "commit", "-q", "-m", "init");
  return v.dir;
}

async function call(dir: string, event: string, input: object, extra: { run?: Runner; now?: number } = {}) {
  const result = await hook(event, JSON.stringify(input), {
    vault: dir,
    ...(extra.run !== undefined ? { run: extra.run } : {}),
    now: () => extra.now ?? NOW,
  });
  expect(result.code).toBe(0);
  return JSON.parse(result.out) as HookDecision;
}

/** A file tool's write, as the post-write hook of a session sees it. */
async function agentWrites(dir: string, session: string, path: string, text: string) {
  write(dir, path, text);
  await call(dir, "post-write", { agent: "claude-code", session, paths: [path] });
}

const log = (dir: string) => git(dir, "log", "--format=%s").trim().split("\n");
const committed = (dir: string, rev = "HEAD") => git(dir, "ls-tree", "-r", "--name-only", rev).trim().split("\n");

describe("session ids", () => {
  test("a safe id is its own key; anything else becomes a hash that cannot leave the sessions folder", () => {
    expect(sessionKey("0b9f-ABC_1.2")).toBe("0b9f-ABC_1.2");
    expect(sessionKey(undefined)).toBeUndefined();
    expect(sessionKey("  ")).toBeUndefined();
    for (const id of ["../../evil", "a/b", "..", "x".repeat(300), "sesión"]) {
      expect(sessionKey(id)).toMatch(/^h-[0-9a-f]{32}$/);
    }
    expect(sessionKey("a/b")).not.toBe(sessionKey("a\\b"));
    expect(sessionKey(sessionKey("a/b"))).toBe(sessionKey("a/b"));
  });

  test("a hostile id writes inside the sessions folder only", async () => {
    const dir = vault();
    await agentWrites(dir, "../../../escape", "notes/a.md", "# A\n");
    expect(readdirSync(join(dir, ".lares/state/sessions")).every((f) => /^h-[0-9a-f]{32}\.json$/.test(f))).toBe(true);
    expect(existsSync(join(dir, "..", "escape.json"))).toBe(false);
  });
});

describe("one session's turn-end commits only that session's paths", () => {
  test("each session commits its own files; the other's stay pending until its own turn-end", async () => {
    const dir = vault();
    await agentWrites(dir, "sess-a", "notes/a.md", "# A\n");
    await agentWrites(dir, "sess-b", "notes/b.md", "# B\n");

    expect(await call(dir, "turn-end", { agent: "claude-code", session: "sess-a" })).toEqual({
      decision: "done",
      context: "Committed: lares: update notes/a.md",
    });
    expect(committed(dir)).toContain("notes/a.md");
    expect(committed(dir)).not.toContain("notes/b.md");
    expect(readTurnState(dir, "sess-b").paths).toEqual(["notes/b.md"]);
    expect(readTurnState(dir, "sess-a").paths).toEqual([]);

    expect((await call(dir, "turn-end", { agent: "codex", session: "sess-b" })).decision).toBe("done");
    expect(committed(dir)).toContain("notes/b.md");
    expect(log(dir)).toEqual(["lares: update notes/b.md", "lares: update notes/a.md", "init"]);
    expect(git(dir, "status", "--porcelain")).toBe("");
  });

  test("a sessionless write is never committed by a session's turn-end", async () => {
    const dir = vault();
    write(dir, "notes/orphan.md", "# Orphan\n");
    await call(dir, "post-write", { paths: ["notes/orphan.md"] });
    await agentWrites(dir, "sess-a", "notes/a.md", "# A\n");
    await call(dir, "turn-end", { session: "sess-a" });
    expect(committed(dir)).not.toContain("notes/orphan.md");
    expect(readTurnState(dir).paths).toEqual(["notes/orphan.md"]);
    // The shared bucket keeps its old behaviour for a turn-end with no session.
    await call(dir, "turn-end", {});
    expect(committed(dir)).toContain("notes/orphan.md");
  });

  test("retries are counted per session", async () => {
    const dir = vault();
    await agentWrites(dir, "sess-a", "notes/a.md", "# A\n");
    await agentWrites(dir, "sess-b", "notes/b.md", "# B\n");
    write(dir, ".git/hooks/pre-commit", "#!/bin/sh\necho blocked\nexit 1\n");
    git(dir, "config", "core.hooksPath", ".git/hooks");
    Bun.spawnSync(["chmod", "+x", join(dir, ".git/hooks/pre-commit")]);
    const first = await call(dir, "turn-end", { session: "sess-a" });
    expect(first.decision).toBe("continue");
    expect(readTurnState(dir, "sess-a").retries).toBe(1);
    expect(readTurnState(dir, "sess-b").retries).toBe(0);
  });

  test("a path edited by the user, or staged by them, stays out for every session", async () => {
    const dir = vault();
    await agentWrites(dir, "sess-a", "notes/a.md", "# A\n");
    await agentWrites(dir, "sess-b", "notes/b.md", "# B\n");
    write(dir, "notes/a.md", "# A, edited by the user\n");
    git(dir, "add", "notes/b.md");
    const a = await call(dir, "turn-end", { session: "sess-a" });
    const b = await call(dir, "turn-end", { session: "sess-b" });
    expect(a.decision === "done" && a.reason).toContain("changed after the agent last wrote it");
    expect(b.decision === "done" && b.reason).toContain("staged themselves");
    expect(log(dir)).toEqual(["init"]);
    expect(git(dir, "diff", "--cached", "--name-only").trim()).toBe("notes/b.md");
  });
});

describe("a path pending in two sessions", () => {
  test("neither session commits it; the user's own commit settles it", async () => {
    const dir = vault();
    await agentWrites(dir, "sess-a", "notes/shared.md", "# From A\n");
    await agentWrites(dir, "sess-b", "notes/shared.md", "# From B\n");
    await agentWrites(dir, "sess-a", "notes/a.md", "# A\n");

    const a = await call(dir, "turn-end", { session: "sess-a" });
    expect(a.decision === "done" && a.context).toBe("Committed: lares: update notes/a.md");
    expect(a.decision === "done" && a.reason).toContain("also written by another agent session (sess-b)");
    const b = await call(dir, "turn-end", { session: "sess-b" });
    expect(b.decision === "done" && b.reason).toContain("also written by another agent session (sess-a)");
    expect(committed(dir)).not.toContain("notes/shared.md");
    expect(readTurnState(dir, "sess-a").paths).toEqual(["notes/shared.md"]);
    expect(readTurnState(dir, "sess-b").paths).toEqual(["notes/shared.md"]);

    git(dir, "add", "notes/shared.md");
    git(dir, "commit", "-q", "-m", "user: shared");
    expect(await call(dir, "turn-end", { session: "sess-a" })).toEqual({ decision: "done" });
    expect(await call(dir, "turn-end", { session: "sess-b" })).toEqual({ decision: "done" });
    expect(readTurnState(dir, "sess-a").paths).toEqual([]);
    expect(readTurnState(dir, "sess-b").paths).toEqual([]);
  });

  test("a session idle for a day no longer holds a path", async () => {
    const dir = vault();
    await agentWrites(dir, "sess-old", "notes/shared.md", "# Old\n");
    await agentWrites(dir, "sess-new", "notes/shared.md", "# New\n");
    const decision = await call(dir, "turn-end", { session: "sess-new" }, { now: NOW + 25 * HOUR });
    expect(decision).toEqual({ decision: "done", context: "Committed: lares: update notes/shared.md" });
  });
});

describe("concurrent commits", () => {
  test("turn-ends of several sessions at once make one commit each and lose nothing", async () => {
    const dir = vault();
    const sessions = Array.from({ length: 5 }, (_, i) => `sess-${i}`);
    for (const s of sessions) await agentWrites(dir, s, `notes/${s}.md`, `# ${s}\n`);
    const decisions = await Promise.all(sessions.map((s) => call(dir, "turn-end", { agent: "codex", session: s })));
    for (const d of decisions) expect(d.decision === "done" && d.context).toContain("Committed: lares: update notes/");
    expect(log(dir)).toHaveLength(6);
    for (const s of sessions) {
      expect(committed(dir)).toContain(`notes/${s}.md`);
      expect(readTurnState(dir, s).paths).toEqual([]);
    }
    expect(git(dir, "status", "--porcelain")).toBe("");
    expect(readdirSync(join(dir, ".lares/state")).filter((f) => f.endsWith(".lock"))).toEqual([]);
    expect(readdirSync(join(dir, ".git")).filter((f) => f.startsWith("lares-turn-index"))).toEqual([]);
  }, 30_000);

  test("the same, from separate processes", async () => {
    const dir = vault();
    const sessions = Array.from({ length: 4 }, (_, i) => `proc-${i}`);
    for (const s of sessions) await agentWrites(dir, s, `notes/${s}.md`, `# ${s}\n`);
    const main = join(import.meta.dir, "../src/main.ts");
    const runs = sessions.map((s) =>
      Bun.spawn(["bun", main, "hook", "turn-end", "--vault", dir], {
        stdin: new TextEncoder().encode(JSON.stringify({ session: s })),
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, ...GIT_ENV },
      }),
    );
    for (const p of runs) expect(await p.exited).toBe(0);
    for (const s of sessions) expect(committed(dir)).toContain(`notes/${s}.md`);
    expect(log(dir)).toHaveLength(5);
    expect(git(dir, "status", "--porcelain")).toBe("");
  }, 60_000);

  test("parallel post-write hooks of one session keep every path", async () => {
    const dir = vault();
    const names = Array.from({ length: 12 }, (_, i) => `notes/p${i}.md`);
    for (const n of names) write(dir, n, `# ${n}\n`);
    await Promise.all(names.map((n) => call(dir, "post-write", { session: "sess-a", paths: [n] })));
    expect(readTurnState(dir, "sess-a").paths).toEqual([...names].sort());
    expect(Object.keys(readTurnState(dir, "sess-a").written ?? {})).toHaveLength(12);
  }, 30_000);

  test("a commit the user makes while the agent's commit is built is not undone", async () => {
    const dir = vault();
    await agentWrites(dir, "sess-a", "notes/a.md", "# A\n");
    write(dir, "notes/user.md", "# User\n");
    let moved = false;
    const run: Runner = async (cmd, options) => {
      const result = await runProcess(cmd, options);
      // Right after the agent's tree is built, the user commits their own file.
      if (!moved && cmd.includes("add") && options?.env?.["GIT_INDEX_FILE"] !== undefined) {
        moved = true;
        git(dir, "add", "notes/user.md");
        git(dir, "commit", "-q", "-m", "user: own file");
      }
      return result;
    };
    const decision = await call(dir, "turn-end", { session: "sess-a" }, { run });
    expect(decision.decision === "done" && decision.context).toBe("Committed: lares: update notes/a.md");
    expect(log(dir)).toEqual(["lares: update notes/a.md", "user: own file", "init"]);
    expect(committed(dir)).toEqual(expect.arrayContaining(["notes/a.md", "notes/user.md", "notes/existing.md"]));
    expect(git(dir, "status", "--porcelain")).toBe("");
  });
});

describe("session start", () => {
  test("names the session for `lares record`, counts only its own pending paths, and makes it active", async () => {
    const dir = vault();
    await agentWrites(dir, "sess-a", "notes/a.md", "# A\n");
    await agentWrites(dir, "sess-b", "notes/b.md", "# B\n");
    write(dir, "notes/orphan.md", "# Orphan\n");
    await call(dir, "post-write", { paths: ["notes/orphan.md"] });
    const start = await call(dir, "session-start", { agent: "claude-code", session: "sess-a" });
    const context = start.decision === "allow" ? (start.context ?? "") : "";
    expect(context).toContain("lares record --session sess-a <path>");
    expect(context).toContain("1 agent-written paths of this session not yet committed");
    expect(context).toContain("1 paths written outside any agent session");
    await call(dir, "session-start", { session: "sess-c" });
    expect(listSessions(dir).map((s) => s.key)).toEqual(["sess-a", "sess-b", "sess-c"]);
  });
});

describe("resolveSession", () => {
  test("explicit, then LARES_SESSION, then the only active session; several is an error; none is sessionless", async () => {
    const dir = vault();
    expect(resolveSession(dir, undefined, {}, NOW)).toEqual({ session: undefined });
    await call(dir, "session-start", { session: "sess-a" });
    expect(resolveSession(dir, undefined, {}, NOW)).toEqual({ session: "sess-a" });
    expect(resolveSession(dir, undefined, {}, NOW + 25 * HOUR)).toEqual({ session: undefined });
    await call(dir, "session-start", { session: "sess-b" });
    expect(resolveSession(dir, undefined, {}, NOW)).toEqual({ error: expect.stringContaining("sess-a, sess-b") });
    expect(resolveSession(dir, "sess-b", {}, NOW)).toEqual({ session: "sess-b" });
    expect(resolveSession(dir, undefined, { LARES_SESSION: "sess-a" }, NOW)).toEqual({ session: "sess-a" });
    expect(resolveSession(dir, "sess-b", { LARES_SESSION: "sess-a" }, NOW)).toEqual({ session: "sess-b" });
  });
});

describe("lares record", () => {
  const rec = (dir: string, args: string[], extra: { env?: Record<string, string>; now?: number } = {}) =>
    recordCommand(args, dir, { cwd: dir, env: extra.env ?? {}, now: () => extra.now ?? NOW });

  test("parses its arguments", () => {
    expect(parseRecordArgs(["a.md", "--json", "--session", "s1"])).toEqual({
      paths: ["a.md"],
      json: true,
      session: "s1",
    });
    expect(parseRecordArgs(["--", "--odd.md"])).toEqual({ paths: ["--odd.md"], json: false });
    expect(parseRecordArgs(["--session=s2", "x"])).toEqual({ paths: ["x"], json: false, session: "s2" });
    expect(parseRecordArgs([])).toEqual({ error: "record needs at least one path" });
    expect(parseRecordArgs(["--nope", "x"])).toEqual({ error: "Unknown option: --nope" });
    expect(parseRecordArgs(["--session"])).toEqual({ error: "--session needs an id" });
  });

  test("a shell deletion and a shell edit are recorded and committed by that session only", async () => {
    const dir = vault();
    await agentWrites(dir, "sess-b", "notes/b.md", "# B\n");
    rmSync(join(dir, "notes/doomed.md"));
    write(dir, "notes/existing.md", "# Existing, edited with sed\n");
    write(dir, "notes/made-by-script.md", "# Script\n");
    const result = await rec(dir, [
      "notes/doomed.md",
      "notes/existing.md",
      "notes/made-by-script.md",
      "--session",
      "sess-a",
    ]);
    expect(result.code).toBe(0);
    expect(result.out).toContain("notes/doomed.md (deleted)");
    expect(readTurnState(dir, "sess-a").paths).toEqual([
      "notes/doomed.md",
      "notes/existing.md",
      "notes/made-by-script.md",
    ]);

    const end = await call(dir, "turn-end", { agent: "claude-code", session: "sess-a" });
    expect(end.decision === "done" && end.context).toBe("Committed: lares: update 3 files (notes)");
    expect(committed(dir)).not.toContain("notes/doomed.md");
    expect(committed(dir)).toContain("notes/made-by-script.md");
    expect(git(dir, "show", "HEAD:notes/existing.md")).toBe("# Existing, edited with sed\n");
    // The other session's file was not part of it.
    expect(committed(dir)).not.toContain("notes/b.md");
    expect(readTurnState(dir, "sess-b").paths).toEqual(["notes/b.md"]);
  });

  test("a folder stands for the files Git reports changed under it, deletions included, and nothing else", async () => {
    const dir = vault();
    write(dir, "areas/x/kept.md", "# Kept\n");
    write(dir, "areas/x/gone.md", "# Gone\n");
    write(dir, "areas/x/edited.md", "# Edited\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "areas");
    rmSync(join(dir, "areas/x/gone.md"));
    write(dir, "areas/x/edited.md", "# Edited again\n");
    write(dir, "areas/x/new/deep.md", "# Deep\n");
    const result = await rec(dir, ["areas/x"], { env: { LARES_SESSION: "sess-a" } });
    expect(result.code).toBe(0);
    expect(readTurnState(dir, "sess-a").paths).toEqual(["areas/x/edited.md", "areas/x/gone.md", "areas/x/new/deep.md"]);
    // A fully deleted folder works too.
    rmSync(join(dir, "areas/x"), { recursive: true });
    const gone = await rec(dir, ["areas/x"], { env: { LARES_SESSION: "sess-a" } });
    expect(gone.code).toBe(0);
    expect(readTurnState(dir, "sess-a").paths).toContain("areas/x/kept.md");
    await call(dir, "turn-end", { session: "sess-a" });
    expect(committed(dir).filter((p) => p.startsWith("areas/"))).toEqual([]);
  });

  test("refuses outside the vault, the Git folder, framework code and a secret, recording nothing", async () => {
    const dir = vault();
    write(dir, "notes/ok.md", "# Ok\n");
    const iban = ["DE44", "5001", "0517", "5407", "3249", "31"].join("");
    write(dir, "notes/secret.md", `iban ${iban}\n`);
    write(dir, "sources/demo/a.csv", "x\n");
    for (const bad of ["../elsewhere.md", "/etc/hosts", ".git/config", "sources/demo/a.csv", "notes/secret.md"]) {
      const result = await rec(dir, ["notes/ok.md", bad, "--session", "sess-a"]);
      expect(result.code).toBe(1);
      expect(result.out).toContain("Nothing was recorded");
      expect(result.out).not.toContain(iban.slice(2));
    }
    expect((await rec(dir, ["nowhere/at-all.md", "--session", "sess-a"])).out).toContain("not found");
    expect((await rec(dir, [".", "--session", "sess-a"])).out).toContain("not the whole vault");
    expect(readTurnState(dir, "sess-a").paths).toEqual([]);
  });

  test("an unchanged file is not recorded; several active sessions need --session; --json is machine-readable", async () => {
    const dir = vault();
    const unchanged = await rec(dir, ["notes/existing.md", "--session", "sess-a"]);
    expect(unchanged).toEqual({ code: 0, out: "Nothing to record: notes/existing.md has no changes." });
    expect(readTurnState(dir, "sess-a").paths).toEqual([]);

    await call(dir, "session-start", { session: "sess-a" });
    await call(dir, "session-start", { session: "sess-b" });
    write(dir, "notes/new.md", "# New\n");
    const ambiguous = await rec(dir, ["notes/new.md"]);
    expect(ambiguous.code).toBe(2);
    expect(ambiguous.out).toContain("sess-a, sess-b");
    expect(readTurnState(dir, "sess-a").paths).toEqual([]);

    const json = await rec(dir, ["notes/new.md", "--json", "--session", "sess-b"]);
    expect(JSON.parse(json.out)).toEqual({
      session: "sess-b",
      recorded: [{ path: "notes/new.md", state: "changed" }],
      issues: [],
    });
  });

  test("with no session at all the path goes to the shared bucket; contract issues are reported", async () => {
    const dir = vault();
    write(dir, "loops.md", "---\ntype: registry\nschema: nope\n---\n");
    const result = await rec(dir, ["loops.md"]);
    expect(result.code).toBe(1);
    expect(result.out).toContain("with no agent session");
    expect(result.out).toContain("registry.unknown-schema");
    expect(readTurnState(dir).paths).toEqual(["loops.md"]);
  });

  test("a symlink is recorded as a link, not as its target", async () => {
    const dir = vault();
    symlinkSync("existing.md", join(dir, "notes/link.md"));
    const result = await rec(dir, ["notes/link.md", "--session", "sess-a"]);
    expect(result.code).toBe(0);
    expect(readTurnState(dir, "sess-a").written?.["notes/link.md"]).toMatch(/^link:/);
  });

  test("when Git cannot verify changes it refuses the entire selection", async () => {
    const v = tempVault({ git: false });
    cleanups.push(v.cleanup);
    write(v.dir, "notes/a.md", "# A\n");
    const result = await rec(v.dir, ["notes", "--session", "sess-a"]);
    expect(result.code).toBe(1);
    expect(readTurnState(v.dir, "sess-a").paths).toEqual([]);
  });

  test("not a vault is a usage error", async () => {
    const v = tempVault({ git: false });
    cleanups.push(v.cleanup);
    rmSync(join(v.dir, ".lares"), { recursive: true });
    expect((await recordCommand(["x"], v.dir, { cwd: v.dir, env: {} })).code).toBe(2);
  });
});

describe("agent adapters pass the session", () => {
  test("Claude Code and Codex payloads carry session_id into the normalized event", () => {
    for (const [name, adapter] of Object.entries(ADAPTERS)) {
      for (const event of ["turn-end", "session-start", "pre-bash"]) {
        const input = adapter.from(event, { session_id: "abc-123", stop_hook_active: false, tool_input: {} });
        expect("session" in input && input.session, `${name} ${event}`).toBe("abc-123");
        expect("session" in adapter.from(event, { tool_input: {} }), `${name} ${event} without an id`).toBe(false);
      }
    }
    const write = ADAPTERS["claude-code"]?.from("post-write", {
      session_id: "abc-123",
      tool_input: { file_path: "/v/a.md", content: "x" },
    });
    expect(write && "session" in write && write.session).toBe("abc-123");
    const patch = "*** Begin Patch\n*** Add File: a.md\n+x\n*** End Patch";
    const codex = ADAPTERS["codex"]?.from("post-write", {
      session_id: "abc-123",
      tool_name: "apply_patch",
      tool_input: { command: patch },
    });
    expect(codex && "session" in codex && codex.session).toBe("abc-123");
  });
});
