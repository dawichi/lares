import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { doctor } from "../src/doctor.ts";
import { installHooks } from "../src/git-floor.ts";
import { fullVault, GIT_ENV, git, tempVault, write } from "./git-vault.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function vault(): string {
  const v = fullVault();
  cleanups.push(v.cleanup);
  return v.dir;
}

/** Runs git without throwing, as an agent or the user would. */
function tryGit(dir: string, args: string[], env: Record<string, string> = {}) {
  const result = Bun.spawnSync(["git", ...args], { cwd: dir, env: { ...process.env, ...GIT_ENV, ...env } });
  return { code: result.exitCode, output: `${result.stdout.toString()}${result.stderr.toString()}` };
}

const LOOPS = (status: string) =>
  [
    "---",
    "type: registry",
    "schema: loops",
    "---",
    "",
    "| id | title | status | opened | review | area | source |",
    "|---|---|---|---|---|---|---|",
    `| L-001 | Renew the flat insurance | ${status} | 2026-11-02 | 2026-12-20 | home | Insurer letter |`,
    "",
  ].join("\n");

describe("the Git floor", () => {
  test("a valid commit passes", () => {
    const dir = vault();
    write(dir, "loops.md", LOOPS("open"));
    git(dir, "add", "loops.md");
    expect(tryGit(dir, ["commit", "-q", "-m", "add loop"]).code).toBe(0);
  }, 30_000);

  test("a commit with an invalid registry row is blocked", () => {
    const dir = vault();
    write(dir, "loops.md", LOOPS("someday"));
    git(dir, "add", "loops.md");
    const result = tryGit(dir, ["commit", "-q", "-m", "bad loop"]);
    expect(result.code).not.toBe(0);
    expect(result.output).toContain("registry.row-invalid");
    expect(git(dir, "log", "--format=%s").trim()).toBe("init");
  }, 30_000);

  test("a commit adding an IBAN is blocked without printing it", () => {
    const dir = vault();
    const iban = ["DE44", "5001", "0517", "5407", "3249", "31"].join("");
    write(dir, "notes/rent.md", `Rent goes to ${iban}.\n`);
    git(dir, "add", "notes/rent.md");
    const result = tryGit(dir, ["commit", "-q", "-m", "rent"]);
    expect(result.code).not.toBe(0);
    expect(result.output).toContain("notes/rent.md:1:14  secret.iban");
    expect(result.output).not.toContain(iban.slice(2));
  }, 30_000);

  test("staging the deletion of a committed source is blocked", () => {
    const dir = vault();
    write(dir, "sources/demo-bank/2026-01.csv", "date,amount\n2026-01-02,-3.20\n");
    git(dir, "add", "-A");
    expect(tryGit(dir, ["commit", "-q", "-m", "source"]).code).toBe(0);
    git(dir, "rm", "-q", "--cached", "sources/demo-bank/2026-01.csv");
    const result = tryGit(dir, ["commit", "-q", "-m", "drop source"]);
    expect(result.code).not.toBe(0);
    expect(result.output).toContain("safety.source-modified");
  }, 30_000);

  test("a push always fails, even to an explicit URL", () => {
    const dir = vault();
    const bare = realpathSync(mkdtempSync(join(tmpdir(), "lares-bare-")));
    cleanups.push(() => rmSync(bare, { recursive: true, force: true }));
    git(bare, "init", "-q", "--bare");
    const result = tryGit(dir, ["push", bare, "HEAD:refs/heads/main"]);
    expect(result.code).not.toBe(0);
    expect(result.output).toContain("push refused");
    expect(git(bare, "for-each-ref").trim()).toBe("");
  }, 30_000);

  test("without Bun on PATH the pre-commit hook fails loudly", () => {
    const dir = vault();
    write(dir, "notes/a.md", "# A\n");
    git(dir, "add", "notes/a.md");
    const gitBin = Bun.which("git") ?? "/usr/bin/git";
    const result = Bun.spawnSync([gitBin, "commit", "-q", "-m", "a"], {
      cwd: dir,
      env: { ...GIT_ENV, PATH: "/usr/bin:/bin", HOME: dir },
    });
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr.toString()).toContain("Bun is not on PATH");
  }, 30_000);
});

describe("doctor --staged", () => {
  test("checks the index, not the working tree", async () => {
    const dir = vault();
    write(dir, "loops.md", LOOPS("open"));
    git(dir, "add", "loops.md");
    write(dir, "loops.md", LOOPS("someday"));
    const staged = await doctor({ vault: dir, json: true, staged: true, only: "contract" });
    const worktree = await doctor({ vault: dir, json: true, only: "contract" });
    expect(staged.code).toBe(0);
    expect(worktree.code).toBe(1);
    expect(JSON.parse(staged.out).staged).toBe(true);
  }, 30_000);
});

describe("lares hooks install", () => {
  test("sets core.hooksPath so doctor's hook check passes", async () => {
    const v = fullVault();
    cleanups.push(v.cleanup);
    git(v.dir, "config", "--unset", "core.hooksPath");
    const before = await doctor({ vault: v.dir, json: true, only: "safety" });
    expect(before.out).toContain("safety.hooks-not-installed");
    expect((await installHooks(v.dir)).code).toBe(0);
    expect(git(v.dir, "config", "core.hooksPath").trim()).toBe(".lares/hooks");
    const after = await doctor({ vault: v.dir, json: true, only: "safety" });
    expect(after.out).not.toContain("safety.hooks-not-installed");
  }, 30_000);

  test("refuses a folder that is not its own repository", async () => {
    const v = tempVault({ git: false });
    cleanups.push(v.cleanup);
    expect((await installHooks(v.dir)).code).toBe(2);
  });
});

describe("turn-end through the real Git floor", () => {
  test("an invalid agent write continues the turn; the fix commits only the agent's file", async () => {
    const { hook } = await import("../src/hook.ts");
    const dir = vault();
    const call = async (event: string, input: object) =>
      JSON.parse((await hook(event, JSON.stringify(input), { vault: dir })).out) as {
        decision: string;
        reason?: string;
      };
    write(dir, "notes/user.md", "# The user's own draft\n");
    git(dir, "add", "notes/user.md");
    write(dir, "loops.md", LOOPS("someday"));
    await call("post-write", { paths: ["loops.md"] });

    const blocked = await call("turn-end", { continued: false });
    expect(blocked.decision).toBe("continue");
    expect(blocked.reason).toContain("registry.row-invalid");

    write(dir, "loops.md", LOOPS("open"));
    await call("post-write", { paths: ["loops.md"] }); // the agent's fix goes through post-write too
    expect((await call("turn-end", { continued: true })).decision).toBe("done");
    expect(git(dir, "show", "--name-only", "--format=%s", "HEAD").trim().split("\n")).toEqual([
      "lares: update loops.md",
      "",
      "loops.md",
    ]);
    expect(git(dir, "status", "--porcelain")).toContain("A  notes/user.md");
  }, 30_000);
});
