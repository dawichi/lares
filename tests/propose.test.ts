import { afterEach, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { writeUpstreamLock } from "../template/.lares/app/cli/src/lock.ts";
import { run } from "../template/.lares/app/cli/src/main.ts";
import { isolatedGit } from "../template/.lares/app/cli/src/release.ts";
import { REPO } from "./helpers.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const view = ".lares/views/proposal-demo.view.yaml";
const draft = ".lares/state/proposal-draft";

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "lares-propose-test-"));
  dirs.push(dir);
  const demo = join(REPO, "demo-vault");
  mkdirSync(join(dir, ".lares"));
  cpSync(join(demo, "about"), join(dir, "about"), { recursive: true });
  cpSync(join(demo, ".lares/manifest.yaml"), join(dir, ".lares/manifest.yaml"));
  writeUpstreamLock(dir, { repository: "unknown", tag: "v0.0.1-test", commit: "a".repeat(40) }, new Map());
  const write = (path: string, value: string) => {
    const target = join(dir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, value);
  };
  expect(isolatedGit(dir, ["init", "--template="]).exitCode).toBe(0);
  write(".gitignore", ".lares/state/\n");
  return { dir, write, propose: (...args: string[]) => run(["propose", ...args], dir, undefined, {}) };
}

test("exports exactly the reviewed patch and issue text locally and refuses a stale draft", async () => {
  const vault = fixture();
  vault.write(view, "title: Games by status\n");
  const plan = await vault.propose("plan", "--path", view);
  expect(plan.code).toBe(0);
  expect(plan.out).toContain(`diff --git a/template/${view} b/template/${view}`);
  expect(plan.out).toContain("+title: Games by status");
  expect(existsSync(join(vault.dir, ".lares/state/proposals"))).toBe(false);
  const digest = /Proposal digest: ([a-f0-9]{64})/.exec(plan.out)?.[1] ?? "";
  vault.write(view, "title: Library by status\n");
  expect((await vault.propose("write", "--path", view, "--approve", digest)).code).toBe(2);
  expect(existsSync(join(vault.dir, ".lares/state/proposals"))).toBe(false);
  vault.write(view, "title: Games by status\n");
  expect((await vault.propose("write", "--path", view, "--approve", digest)).code).toBe(0);
  expect(readFileSync(join(vault.dir, ".lares/state/proposals", digest, "change.patch"), "utf8")).toContain(
    "+title: Games by status",
  );
  expect(readFileSync(join(vault.dir, ".lares/state/proposals", digest, "issue.md"), "utf8")).toContain(
    "# Lares structural change",
  );
  expect((await vault.propose("write", "--path", view, "--approve", digest)).code).toBe(0);
});

test("blocks profile names in path, content and issue text, and reviews sanitized replacement files", async () => {
  const vault = fixture();
  const person = "Robin Vale";
  vault.write(view, `title: ${person}\n`);
  let result = await vault.propose("plan", "--path", view);
  expect(result).toMatchObject({ code: 2 });
  expect(result.out).toContain("a name from about/");
  expect(result.out).not.toContain(person);
  result = await vault.propose("plan", "--path", ".lares/views/robin-vale.view.yaml");
  expect(result.out).toContain("a name from about/");
  expect(result.out).not.toContain("robin-vale");
  vault.write(`${draft}/${view}`, "title: Games by status\n");
  vault.write(`${draft}/issue.md`, `Example for ${person}.\n`);
  result = await vault.propose("plan", "--path", view, "--draft", draft);
  expect(result.out).toContain("Issue text");
  expect(result.out).not.toContain(person);
  vault.write(`${draft}/issue.md`, "Verify with the media-log demo dataset.\n");
  result = await vault.propose("plan", "--path", view, "--draft", draft);
  expect(result.code).toBe(0);
  expect(result.out).toContain("Verify with the media-log demo dataset.");
  expect(readFileSync(join(vault.dir, view), "utf8")).toContain(person);
});

test("excludes vault content, app build output and symlinks before export", async () => {
  const vault = fixture();
  for (const path of [
    "about/people.md",
    "sources/media-log/export.csv",
    ".lares/app/desktop/ui/dist/index.html",
    ".lares/app/CUSTOM.md",
    ".lares/../about/people.md",
    ".lares/modules/media-log/scaffold/data/games.csv",
  ]) {
    const result = await vault.propose("plan", "--path", path);
    expect(result.code).toBe(2);
    expect(result.out).not.toContain("Robin Vale");
  }
  vault.write(".lares/views/keep.yaml", "title: Games\n");
  symlinkSync(join(vault.dir, "about/people.md"), join(vault.dir, view));
  const result = await vault.propose("plan", "--path", view);
  expect(result.code).toBe(2);
  expect(result.out).not.toContain("Robin Vale");
});

test("proposal app code is scanned even though the vault commit scan excludes it", async () => {
  const vault = fixture();
  const path = ".lares/app/core/src/example.ts";
  const privateExample = `const apiKey = "${"ghp_"}${"x".repeat(36)}";\n`;
  vault.write(path, privateExample);
  const result = await vault.propose("plan", "--path", path);
  expect(result.code).toBe(2);
  expect(result.out).toContain("secret.token");
  expect(result.out).not.toContain("x".repeat(36));
});
