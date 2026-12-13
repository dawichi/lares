import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { evolve, parseEvolution } from "../template/.lares/app/cli/src/evolution.ts";
import type { Runner } from "../template/.lares/app/cli/src/process.ts";
import { APP, BASE, cleanupEvolutionFixtures, evolutionFixture, write } from "./evolution-fixture.ts";

afterEach(cleanupEvolutionFixtures);

const MARKER = ".git/lares-evolution";

test("apply recomputes the plan and refuses a previously reviewed digest after HEAD changes", async () => {
  const f = evolutionFixture();
  write(f.vault, APP, "// Local edit.\n");
  f.commit(f.vault);
  const reset = (args: string[]) =>
    parseEvolution("reset-app", [...args, "--source", f.source, "--path", APP], f.vault);
  const deps = {
    run: f.run,
    build: async () => {
      throw new Error("A stale plan must never build.");
    },
  };
  const reviewed = await evolve(reset(["plan"]), deps);
  expect(reviewed.code).toBe(0);
  const digest = /Plan digest: ([a-f0-9]{64})/.exec(reviewed.out)?.[1];
  expect(digest).toBeDefined();
  f.git(f.vault, "commit", "--allow-empty", "-qm", "Advance vault HEAD after review");
  const result = await evolve(reset(["apply", "--approve", `ordinary:${digest}`]), deps);
  expect(result.code).toBe(2);
  expect(result.out).toContain("digest does not match");
  expect(readFileSync(join(f.vault, APP), "utf8")).toBe("// Local edit.\n");
  expect(existsSync(join(f.vault, MARKER))).toBe(false);
});

test("the interruption marker preserves recovery inputs and a documented recovery allows retry", async () => {
  const f = evolutionFixture();
  const local = "// Local edit.\n";
  write(f.vault, APP, local);
  f.commit(f.vault);
  const head = f.git(f.vault, "rev-parse", "HEAD");
  const reset = (args: string[]) =>
    parseEvolution("reset-app", [...args, "--source", f.source, "--path", APP], f.vault);
  const reviewed = await evolve(reset(["plan"]), { run: f.run });
  expect(reviewed.code).toBe(0);
  const digest = /Plan digest: ([a-f0-9]{64})/.exec(reviewed.out)?.[1];
  expect(digest).toBeDefined();
  const apply = reset(["apply", "--approve", `ordinary:${digest}`]);
  let interrupted = false;
  const interruptedRun: Runner = async (args, opts) => {
    if (args.includes("doctor")) {
      expect(readFileSync(join(f.vault, APP), "utf8")).toBe(BASE);
      interrupted = true;
      return null;
    }
    if (interrupted && args[0] === "git" && args[1] === "rev-parse" && args[2] === "HEAD") return null;
    return f.run(args, opts);
  };
  const result = await evolve(apply, { run: interruptedRun, build: async () => {} });
  expect(result.code).toBe(2);
  expect(result.out).toContain("Interrupted apply");
  const record = JSON.parse(readFileSync(join(f.vault, MARKER, "plan.json"), "utf8")) as {
    head: string;
    paths: string[];
  };
  expect(record).toEqual({ head, paths: [APP] });
  expect(f.git(f.vault, "rev-parse", "HEAD")).toBe(head);

  // Follow the documented manual recovery in this throwaway vault.
  f.git(f.vault, "restore", `--source=${record.head}`, "--staged", "--worktree", "--", ...record.paths);
  expect(readFileSync(join(f.vault, APP), "utf8")).toBe(local);
  const retryWhileMarked = await evolve(apply, { run: f.run, build: async () => {} });
  expect(retryWhileMarked.out).toContain("was interrupted");
  rmSync(join(f.vault, MARKER), { recursive: true });
  const retried = await evolve(apply, { run: f.run, build: async () => {} });
  expect(retried.code).toBe(0);
  expect(readFileSync(join(f.vault, APP), "utf8")).toBe(BASE);
  expect(f.git(f.vault, "status", "--porcelain")).toBe("");
  expect(existsSync(join(f.vault, MARKER))).toBe(false);
});

test("the CLI rejects ordinary approval for a sensitive plan and respects a terminal refusal", async () => {
  const f = evolutionFixture();
  const path = ".lares/app/package.json";
  const local = JSON.stringify({ packageManager: `bun@${Bun.version}`, description: "Local package metadata" });
  write(f.vault, path, local);
  f.commit(f.vault);
  const reset = (args: string[]) =>
    parseEvolution("reset-app", [...args, "--source", f.source, "--path", path], f.vault);
  const deps = {
    run: f.run,
    build: async () => {
      throw new Error("An unapproved plan must never build.");
    },
  };
  const reviewed = await evolve(reset(["plan"]), deps);
  expect(reviewed.code).toBe(0);
  const digest = /Plan digest: ([a-f0-9]{64})/.exec(reviewed.out)?.[1];
  expect(digest).toBeDefined();
  const ordinary = await evolve(reset(["apply", "--approve", `ordinary:${digest}`]), deps);
  expect(ordinary).toMatchObject({ code: 2, out: expect.stringContaining("ordinary plans only") });
  const denied = await evolve(reset(["apply", "--terminal"]), {
    ...deps,
    confirm: async (plan) => {
      expect(plan.digest).toBe(digest as string);
      expect(plan.sensitive).toBe(true);
      return false;
    },
  });
  expect(denied).toMatchObject({ code: 2, out: expect.stringContaining("confirmation was declined") });
  expect(readFileSync(join(f.vault, path), "utf8")).toBe(local);
  expect(existsSync(join(f.vault, MARKER))).toBe(false);
});

test("an upgrade or reset without Rust: the desktop dashboard is built only when the vault has it, or with --desktop", async () => {
  const f = evolutionFixture();
  write(f.vault, APP, "// Local edit.\n");
  f.commit(f.vault);
  const calls: string[] = [];
  // No cargo on this machine.
  const noCargo: Runner = async (args, opts) => {
    calls.push(args.join(" "));
    return args[0] === "cargo" ? null : f.run(args, opts);
  };
  const reset = (args: string[]) =>
    parseEvolution("reset-app", [...args, "--source", f.source, "--path", APP], f.vault);
  const digest = (out: string) => /Plan digest: ([a-f0-9]{64})/.exec(out)?.[1] ?? "";
  const plan = await evolve(reset(["plan"]), { run: noCargo });
  const applied = await evolve(reset(["apply", "--approve", `ordinary:${digest(plan.out)}`]), { run: noCargo });
  expect(applied.code).toBe(0);
  expect(applied.out).toContain("not rebuilt");
  expect(calls.some((c) => c.startsWith("cargo"))).toBe(false);
  expect(readFileSync(join(f.vault, APP), "utf8")).toBe(BASE);

  // Asked for explicitly, the build runs (and fails clearly without cargo), with the vault's target folder.
  write(f.vault, APP, "// Another local edit.\n");
  f.commit(f.vault);
  calls.length = 0;
  const again = await evolve(reset(["plan"]), { run: noCargo });
  const desktop = await evolve(reset(["apply", "--desktop", "--approve", `ordinary:${digest(again.out)}`]), {
    run: noCargo,
  });
  expect(desktop.code).toBe(2);
  expect(desktop.out).toContain("Desktop build failed");
  expect(calls.find((c) => c.startsWith("cargo"))).toContain("--target-dir");
  expect(readFileSync(join(f.vault, APP), "utf8")).toBe("// Another local edit.\n");
});
