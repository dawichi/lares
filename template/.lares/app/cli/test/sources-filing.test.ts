/**
 * Filing a new document under `sources/` (v0.6.1, issue #2): the shell hook refuses every copy, move and link whose
 * destination is in `sources/` (it cannot see what is there, and an original must never be replaced), keeps
 * `sources/_drop/` and the ordinary commands as they were, and lets `lares file` run. The commit at the end of the
 * turn then takes a new source that the CLI recorded itself, and the Git floor still refuses to change an original.
 * Every test makes real hook calls on a temporary vault with invented files.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type HookDecision, hook } from "../src/hook.ts";
import { run } from "../src/main.ts";
import { readTurnState, recordWrites } from "../src/turn-state.ts";
import { updateTurnState } from "../src/turn-update.ts";
import { fullVault, git, tempVault, write } from "./git-vault.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function call(dir: string, event: string, input: object): Promise<HookDecision> {
  const result = await hook(event, JSON.stringify(input), { vault: dir });
  expect(result.code).toBe(0);
  return JSON.parse(result.out) as HookDecision;
}

const bash = (dir: string, command: string, cwd?: string) =>
  call(dir, "pre-bash", { command, ...(cwd === undefined ? {} : { cwd }) });

const reasonOf = (d: HookDecision) => (d.decision === "deny" ? d.reason : "");

const FILE_COMMAND = "lares file sources/_drop/<name> sources/<area>/<name>";

describe("pre-bash refuses a destination in sources/", () => {
  const vault = () => {
    const v = tempVault();
    cleanups.push(v.cleanup);
    write(v.dir, "sources/demo-bank/2026-01-statement.txt", "Statement: demo, 12.50\n");
    write(v.dir, "sources/_drop/receipt.txt", "Receipt: demo shop, 4.00\n");
    write(v.dir, "notes/existing.md", "# Existing\n");
    git(v.dir, "add", "-A");
    git(v.dir, "commit", "-q", "-m", "init");
    return v.dir;
  };

  const refused = [
    "mv sources/_drop/receipt.txt sources/demo-bank/receipt.txt",
    "mv sources/_drop/receipt.txt sources/demo-bank/",
    "mv sources/_drop/receipt.txt sources/demo-bank",
    "mv -f notes/existing.md sources/demo-bank/2026-01-statement.txt",
    "mv -t sources/demo-bank sources/_drop/receipt.txt",
    "mv --target-directory=sources/demo-bank sources/_drop/receipt.txt",
    "mv sources/_drop/receipt.txt -t sources/demo-bank",
    "git mv sources/_drop/receipt.txt sources/demo-bank/receipt.txt",
    "git mv sources/_drop/receipt.txt sources/demo-bank/",
    "cp notes/existing.md sources/demo-bank/2026-01-statement.txt",
    "cp -t sources/demo-bank notes/existing.md",
    "cp --target-directory sources/demo-bank notes/existing.md",
    "install -t sources/demo-bank notes/existing.md",
    "ln -sf ../../notes/existing.md sources/demo-bank/link.txt",
    "ln -s -t sources/demo-bank ../notes/existing.md",
    // GNU options after the operands: their values are not the destination.
    "cp notes/existing.md sources/demo-bank/2026-01-statement.txt -S .bak",
    "cp -b notes/existing.md sources/demo-bank/2026-01-statement.txt --suffix .bak",
    "cp notes/existing.md sources/demo-bank/2026-01-statement.txt --sparse auto",
    "cp notes/existing.md sources/demo-bank/2026-01-statement.txt --no-preserve mode",
    "install notes/existing.md sources/demo-bank/2026-01-statement.txt -m 644",
    "install notes/existing.md sources/demo-bank/2026-01-statement.txt --owner root --group staff --mode 644",
    "install notes/existing.md sources/demo-bank/2026-01-statement.txt --strip-program strip",
    "ln -f notes/existing.md sources/demo-bank/2026-01-statement.txt -S x",
    "cp -bS .bak notes/existing.md sources/demo-bank/2026-01-statement.txt",
    "cp notes/existing.md sources/demo-bank/2026-01-statement.txt -bS.bak",
    "mv notes/existing.md sources/demo-bank/2026-01-statement.txt -S .bak",
    "rsync -a notes/ sources/demo-bank/ --exclude '*.tmp'",
  ];
  for (const command of refused) {
    test(`denied: ${command}`, async () => {
      const decision = await bash(vault(), command);
      expect(decision.decision).toBe("deny");
      const reason = reasonOf(decision);
      expect(reason).toContain("immutable");
      expect(reason).toContain(FILE_COMMAND);
    });
  }

  test("a command inside sources/ is refused from where it runs", async () => {
    const dir = vault();
    expect((await bash(dir, "mv receipt.txt ../demo-bank/", "sources/_drop")).decision).toBe("deny");
    expect((await bash(dir, "cp ../../notes/existing.md .", "sources/demo-bank")).decision).toBe("deny");
    expect((await bash(dir, "git mv ../_drop/receipt.txt .", "sources/demo-bank")).decision).toBe("deny");
  });

  const allowed = [
    // Putting material in the drop folder, naming the file or only the folder.
    "mv notes/existing.md sources/_drop/",
    "mv notes/existing.md sources/_drop",
    "mv -t sources/_drop notes/existing.md",
    "cp notes/existing.md sources/_drop/copy.md",
    "cp -t sources/_drop notes/existing.md",
    "git mv notes/existing.md sources/_drop/existing.md",
    "mv sources/_drop/receipt.txt sources/_drop/renamed.txt",
    "rm sources/_drop/receipt.txt",
    // Taking a file out of the drop folder, and reading originals.
    "mv sources/_drop/receipt.txt notes/receipt.txt",
    "cp sources/demo-bank/2026-01-statement.txt notes/copy.txt",
    "cat sources/demo-bank/2026-01-statement.txt",
    // Ordinary commands elsewhere.
    "mv notes/existing.md notes/renamed.md",
    "mv -t notes notes/existing.md",
    "cp notes/existing.md notes/copy.md",
    "git mv notes/existing.md notes/renamed.md",
    "ln -s existing.md notes/link.md",
    "cp sources/demo-bank/2026-01-statement.txt notes/copy.txt -S .bak",
    "cp -b sources/demo-bank/2026-01-statement.txt notes/copy.txt --suffix .bak",
    "install sources/demo-bank/2026-01-statement.txt notes/copy.txt -m 644",
    "ln -f sources/demo-bank/2026-01-statement.txt notes/copy.txt -S x",
    "cp notes/existing.md sources/_drop/copy.md -S .bak",
    "git status",
    // The filing command, as an agent runs it.
    "lares file sources/_drop/receipt.txt sources/demo-bank/receipt.txt",
    "lares file sources/_drop/receipt.txt sources/demo-bank/receipt.txt --session s-1 --json",
    "lares file sources/_drop/receipt.txt sources/demo-bank/receipt.txt --vault .",
    "bun run lares file sources/_drop/receipt.txt sources/demo-bank/receipt.txt --json",
    ".lares/bin/lares file sources/_drop/receipt.txt sources/demo-bank/receipt.txt",
  ];
  for (const command of allowed) {
    test(`allowed: ${command}`, async () => {
      expect(await bash(vault(), command)).toEqual({ decision: "allow" });
    });
  }

  test("the same refusal through the CLI, as an adapter calls it", async () => {
    const dir = vault();
    const stdin = async () => JSON.stringify({ command: "mv sources/_drop/receipt.txt sources/demo-bank/receipt.txt" });
    const denied = JSON.parse((await run(["hook", "pre-bash", "--vault", dir], dir, stdin)).out) as HookDecision;
    expect(denied.decision).toBe("deny");
    expect(reasonOf(denied)).toContain("lares file");
    const filing = async () =>
      JSON.stringify({ command: "lares file sources/_drop/receipt.txt sources/demo-bank/receipt.txt" });
    expect(JSON.parse((await run(["hook", "pre-bash", "--vault", dir], dir, filing)).out)).toEqual({
      decision: "allow",
    });
  });

  test("a file tool is still refused a path in sources/, with the filing advice", async () => {
    const dir = vault();
    const decision = await call(dir, "pre-write", {
      writes: [{ path: "sources/demo-bank/receipt.txt", content: "x" }],
    });
    expect(decision.decision).toBe("deny");
    expect(reasonOf(decision)).toContain("sources are immutable");
    expect(reasonOf(decision)).toContain(FILE_COMMAND);
    expect((await call(dir, "pre-write", { writes: [{ path: "sources/_drop/a.txt", content: "x" }] })).decision).toBe(
      "allow",
    );
  });

  test("the original stayed as it was after every refused command", async () => {
    const dir = vault();
    for (const command of refused) await bash(dir, command);
    expect(readFileSync(join(dir, "sources/demo-bank/2026-01-statement.txt"), "utf8")).toBe("Statement: demo, 12.50\n");
    expect(git(dir, "status", "--porcelain")).toBe("");
  });
});

describe("the commit at the end of the turn takes a new source that the CLI recorded", () => {
  const SESSION = "s-filing";
  // The real clock, not a fixed date: the hooks take a clock, but the real `lares file` command reads the system
  // clock and refuses a session last seen more than a day ago (SESSION_ACTIVE_MS). A fixed date goes stale.
  const NOW = Date.now();

  function filingVault(): string {
    const v = fullVault();
    cleanups.push(v.cleanup);
    write(v.dir, "sources/demo-bank/2026-01-statement.txt", "Statement: demo, 12.50\n");
    git(v.dir, "add", "-A");
    git(v.dir, "commit", "-q", "-m", "an original");
    return v.dir;
  }

  const turn = async (dir: string, event: string, input: object = {}) => {
    const result = await hook(event, JSON.stringify({ session: SESSION, agent: "claude-code", ...input }), {
      vault: dir,
      now: () => NOW,
    });
    expect(result.code).toBe(0);
    return JSON.parse(result.out) as HookDecision;
  };

  /** A file tool's write into the drop folder: pre-write, the write, post-write. */
  async function drop(dir: string, name: string, text: string): Promise<string> {
    const path = `sources/_drop/${name}`;
    expect((await turn(dir, "pre-write", { writes: [{ path, content: text }] })).decision).toBe("allow");
    write(dir, path, text);
    await turn(dir, "post-write", { paths: [path] });
    return path;
  }

  /** What `lares file` does for the hook state: the move, then the destination and the drop path recorded. */
  async function fileAndRecord(dir: string, from: string, to: string): Promise<void> {
    mkdirSync(join(dir, to, ".."), { recursive: true });
    renameSync(join(dir, from), join(dir, to));
    await updateTurnState(
      dir,
      SESSION,
      (state) => recordWrites(dir, state, [to, from]),
      () => NOW,
    );
  }

  test("a document dropped and filed in one turn is committed as a new file under its area", async () => {
    const dir = filingVault();
    const from = await drop(dir, "receipt.txt", "Receipt: demo shop, 4.00\n");
    const to = "sources/demo-bank/2026-02-receipt.txt";
    await fileAndRecord(dir, from, to);

    const end = await turn(dir, "turn-end");
    expect(end).toMatchObject({ decision: "done", context: expect.stringContaining("Committed") });
    expect(git(dir, "log", "-1", "--format=%s%n%b")).toContain("Lares-Agent: claude-code");
    // The drop path was never committed (it was recorded after being moved away from a clean, untracked state).
    expect(git(dir, "show", "--name-status", "--no-renames", "--format=", "HEAD").trim()).toBe(`A\t${to}`);
    expect(git(dir, "status", "--porcelain")).toBe("");
    expect(existsSync(join(dir, from))).toBe(false);
    expect(readTurnState(dir, SESSION).paths).toEqual([]);
  });

  test("a drop file committed in an earlier turn leaves it when it is filed", async () => {
    const dir = filingVault();
    const from = await drop(dir, "receipt.txt", "Receipt: demo shop, 4.00\n");
    expect((await turn(dir, "turn-end")).decision).toBe("done");
    expect(git(dir, "ls-files", from).trim()).toBe(from);

    const to = "sources/demo-bank/2026-02-receipt.txt";
    await fileAndRecord(dir, from, to);
    const end = await turn(dir, "turn-end");
    expect(end).toMatchObject({ decision: "done", context: expect.stringContaining("Committed") });
    expect(git(dir, "show", "--name-status", "--no-renames", "--format=", "HEAD").trim().split("\n").sort()).toEqual([
      `A\t${to}`,
      `D\t${from}`,
    ]);
    expect(git(dir, "status", "--porcelain")).toBe("");
    // The original is untouched, and a later turn has nothing left to commit.
    expect(git(dir, "diff", "HEAD~2", "--name-only", "--", "sources/demo-bank/2026-01-statement.txt")).toBe("");
    expect(await turn(dir, "turn-end")).toEqual({ decision: "done" });
  });

  test("end to end with the real command: the hook lets it run, and the turn end commits what it filed", async () => {
    const dir = filingVault();
    const from = await drop(dir, "receipt.txt", "Receipt: demo shop, 4.00\n");
    expect((await turn(dir, "turn-end")).decision).toBe("done");
    const to = "sources/demo-bank/2026-02-receipt.txt";

    const command = `lares file ${from} ${to} --session ${SESSION} --json`;
    expect((await turn(dir, "pre-bash", { command })).decision).toBe("allow");
    // The shell steps an agent would have taken by hand are refused, with the way to file instead.
    const byHand = await turn(dir, "pre-bash", { command: `mv ${from} ${to}` });
    expect(byHand.decision).toBe("deny");
    expect(reasonOf(byHand)).toContain(FILE_COMMAND);

    const filed = await run(["file", from, to, "--session", SESSION, "--json", "--vault", dir], dir);
    // Show what the command said when it fails, not only its exit code.
    expect({ code: filed.code, out: filed.out }).toMatchObject({ code: 0 });
    expect(existsSync(join(dir, from))).toBe(false);
    expect(readFileSync(join(dir, to), "utf8")).toBe("Receipt: demo shop, 4.00\n");

    const end = await turn(dir, "turn-end");
    expect(end).toMatchObject({ decision: "done", context: expect.stringContaining("Committed") });
    expect(git(dir, "show", "--name-status", "--no-renames", "--format=", "HEAD").trim().split("\n").sort()).toEqual([
      `A\t${to}`,
      `D\t${from}`,
    ]);
    expect(git(dir, "status", "--porcelain")).toBe("");
    expect(await turn(dir, "turn-end")).toEqual({ decision: "done" });
  });

  test("the Git floor still refuses a recorded change to an original", async () => {
    const dir = filingVault();
    const original = "sources/demo-bank/2026-01-statement.txt";
    writeFileSync(join(dir, original), "Statement: demo, 99.99\n");
    await updateTurnState(
      dir,
      SESSION,
      (state) => recordWrites(dir, state, [original]),
      () => NOW,
    );

    const end = await turn(dir, "turn-end");
    expect(end.decision).toBe("continue");
    expect(end.decision === "continue" && end.reason).toContain("safety.source-modified");
    expect(git(dir, "log", "-1", "--format=%s").trim()).toBe("an original");
  });

  test("a document the user staged is left to them, not committed with the agent's work", async () => {
    const dir = filingVault();
    const from = await drop(dir, "receipt.txt", "Receipt: demo shop, 4.00\n");
    const to = "sources/demo-bank/2026-02-receipt.txt";
    await fileAndRecord(dir, from, to);
    git(dir, "add", to);

    const end = await turn(dir, "turn-end");
    expect(end.decision).toBe("done");
    expect(end.decision === "done" && end.reason).toContain(`Not committed: ${to}`);
    expect(git(dir, "log", "-1", "--format=%s").trim()).toBe("an original");
  });
});
