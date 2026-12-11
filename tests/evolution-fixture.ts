import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { writeUpstreamLock } from "../template/.lares/app/cli/src/lock.ts";
import type { Runner } from "../template/.lares/app/cli/src/process.ts";

export const OLD = "v1.0.0";
export const NEXT = "v1.1.0";
export const APP = ".lares/app/cli/src/today.ts";
export const BASE = "// First behavior.\n\n// Independent behavior.\n";
const DATE = "2026-12-07T12:00:00Z";
const roots: string[] = [];
export function cleanupEvolutionFixtures() {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
}

export function write(root: string, path: string, text: string) {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

export function evolutionFixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lares-evolution-test-")));
  roots.push(root);
  const seed = join(root, "seed");
  const source = join(root, "release");
  const vault = join(root, "vault");
  mkdirSync(seed);
  mkdirSync(vault);
  const env = {
    PATH: process.env["PATH"] ?? "",
    ...(process.env["SystemRoot"] ? { SystemRoot: process.env["SystemRoot"] } : {}),
    HOME: root,
    USERPROFILE: root,
    GIT_CONFIG_GLOBAL: join(root, "gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_DATE: DATE,
    GIT_COMMITTER_DATE: DATE,
    GIT_AUTHOR_NAME: "Lares Test",
    GIT_COMMITTER_NAME: "Lares Test",
    GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_EMAIL: "test@example.invalid",
  };
  const gitRun = (cwd: string, args: readonly string[]) => {
    const result = Bun.spawnSync(["git", ...args], { cwd, env, timeout: 5000 });
    return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
  };
  const git = (cwd: string, ...args: string[]) => {
    const result = gitRun(cwd, args);
    if (result.code !== 0) throw new Error(`git ${args[0]}: ${result.stderr}`);
    return result.stdout.trim();
  };
  git(seed, "init", "-q", "--template=");
  const inputs = new Map([
    [APP, BASE],
    [".lares/app/LICENSE", "MIT license fixture\n"],
    [".lares/app/package.json", JSON.stringify({ packageManager: `bun@${Bun.version}` })],
  ]);
  for (const [path, text] of inputs) {
    write(seed, `template/${path}`, text);
    write(vault, path, text);
  }
  write(seed, `migrations/${NEXT}.md`, "# Migration fixture\n\nRename a colliding vault schema first.\n");
  git(seed, "add", "--all");
  git(seed, "commit", "-qm", "Base release");
  git(root, "clone", "-q", "--no-local", "--template=", seed, source);
  git(source, "remote", "remove", "origin");
  git(source, "tag", OLD);
  const baseCommit = git(source, "rev-parse", "HEAD");
  write(vault, ".lares/manifest.yaml", "lares: 1.0.0\nmodules: []\n");
  writeUpstreamLock(vault, { tag: OLD, commit: baseCommit, repository: "unknown" }, inputs);
  git(vault, "init", "-q", "--template=");
  git(vault, "config", "core.hooksPath", ".lares/hooks");
  const commit = (dir: string) => {
    git(dir, "add", "--all");
    git(dir, "commit", "-qm", "Fixture change");
  };
  commit(vault);
  /** An annotated release tag, as the maintainer creates it (releases are not signed: ADR 0021). */
  const release = (tag: string, object = "HEAD") => git(source, "tag", "-a", "-m", "Test release", tag, object);
  const run: Runner = async (args, opts) =>
    args[0] === "git" ? gitRun(opts?.cwd ?? vault, args.slice(1)) : { code: 0, stdout: "", stderr: "" };
  return { root, source, vault, git, commit, baseCommit, release, run };
}
