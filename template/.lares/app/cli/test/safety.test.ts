import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { doctor } from "../src/doctor.ts";
import { type Runner, runProcess } from "../src/process.ts";
import { checkSafety, defaultSafetyContext } from "../src/safety.ts";
import { git, tempVault, write } from "./git-vault.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function vault(options?: { git?: boolean; hooks?: boolean }): string {
  const v = tempVault(options);
  cleanups.push(v.cleanup);
  return v.dir;
}

/** Error codes only: FDE and sync warnings depend on the machine running the tests. */
async function errors(dir: string, manifestBun: string | null = null, run: Runner = runProcess): Promise<string[]> {
  const findings = await checkSafety(defaultSafetyContext(dir, manifestBun, run));
  return findings.filter((f) => f.severity === "error").map((f) => (f.path ? `${f.code} ${f.path}` : f.code));
}

describe("lares doctor safety checks", () => {
  test("a Git vault with hooks installed has no safety errors", async () => {
    expect(await errors(vault())).toEqual([]);
  });

  test("a folder that is not a Git repository fails", async () => {
    expect(await errors(vault({ git: false }))).toEqual(["safety.not-git-root"]);
  });

  test("a vault inside another repository fails", async () => {
    const outer = vault();
    write(outer, "inner/.lares/manifest.yaml", "lares: 0.0.0\n");
    expect(await errors(join(outer, "inner"))).toEqual(["safety.not-git-root", "safety.lock-missing"]);
  });

  test("hooks must be installed", async () => {
    expect(await errors(vault({ hooks: false }))).toEqual(["safety.hooks-not-installed"]);
  });

  test("a remote fails", async () => {
    const dir = vault();
    git(dir, "remote", "add", "origin", "https://example.invalid/vault.git");
    expect(await errors(dir)).toEqual(["safety.git-remote"]);
  });

  test("a wrong Bun version fails", async () => {
    expect(await errors(vault(), "0.0.1")).toEqual(["safety.bun-version"]);
    expect(await errors(vault(), Bun.version)).toEqual([]);
  });

  test("a Syncthing marker in the vault fails", async () => {
    const dir = vault();
    write(dir, ".stfolder/.keep", "");
    expect(await errors(dir)).toEqual(["safety.synced-folder"]);
  });

  test("sources are immutable once committed; ingesting from _drop is fine", async () => {
    const dir = vault();
    write(dir, "sources/_drop/statement.csv", "a,b\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "drop");
    mkdirSync(join(dir, "sources/demo-bank"));
    git(dir, "mv", "sources/_drop/statement.csv", "sources/demo-bank/statement.csv");
    git(dir, "commit", "-q", "-m", "ingest");
    expect(await errors(dir)).toEqual([]);

    write(dir, "sources/demo-bank/statement.csv", "a,b\n1,2\n");
    expect(await errors(dir)).toEqual(["safety.source-modified sources/demo-bank/statement.csv"]);
    git(dir, "commit", "-q", "-am", "edit");
    expect(await errors(dir)).toEqual(["safety.source-modified sources/demo-bank/statement.csv"]);
  });

  test("git that can't run is reported, not skipped", async () => {
    const noGit: Runner = async (cmd, options) => (cmd[0] === "git" ? null : runProcess(cmd, options));
    expect(await errors(vault(), null, noGit)).toEqual(["safety.git-unavailable"]);
  });

  test("a failing FDE probe is a warning, never a pass", async () => {
    const noTools: Runner = async (cmd, options) => (cmd[0] === "git" ? runProcess(cmd, options) : null);
    const findings = await checkSafety(defaultSafetyContext(vault(), null, noTools));
    expect(findings.map((f) => f.code)).toContain("safety.fde-unknown");
  });
});

describe("doctor output", () => {
  test("--only safety skips the contract; JSON lists safety findings", async () => {
    const dir = vault({ git: false });
    const result = await doctor({ vault: dir, json: true, only: "safety" });
    expect(result.code).toBe(1);
    const json = JSON.parse(result.out) as { summary: { files: unknown }; safety: { code: string }[] };
    expect(json.summary.files).toBeNull();
    expect(json.safety.map((f) => f.code)).toContain("safety.not-git-root");
  });

  test("--only contract never runs probes", async () => {
    const forbidden: Runner = async () => {
      throw new Error("no probe expected");
    };
    const result = await doctor({ vault: vault({ git: false }), json: false, only: "contract", run: forbidden });
    expect(result.out).not.toContain("safety.");
  });

  test("human output has a Safety section", async () => {
    const result = await doctor({ vault: vault({ git: false }), json: false, only: "safety" });
    expect(result.out).toContain("Safety");
    expect(result.out).toContain("safety.not-git-root");
  });
});
