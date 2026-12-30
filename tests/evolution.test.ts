import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { dashboardBinary } from "../template/.lares/app/cli/src/dashboard.ts";
import { currentBuild, markBuild } from "../template/.lares/app/cli/src/dashboard-build.ts";
import { evolve, parseEvolution } from "../template/.lares/app/cli/src/evolution.ts";
import type { Runner } from "../template/.lares/app/cli/src/process.ts";
import { textImage } from "../template/.lares/app/cli/src/release.ts";
import { overlapKind } from "../template/.lares/app/cli/src/upgrade.ts";
import { APP, BASE, cleanupEvolutionFixtures, evolutionFixture, NEXT, write } from "./evolution-fixture.ts";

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

test("a dashboard copy failure after the commit is reported as committed, with no recovery marker and a precise retry", async () => {
  const f = evolutionFixture();
  const local = "// Local edit.\n";
  write(f.vault, APP, local);
  // A regular file where the dashboard output folder belongs makes the copy into the vault fail after the commit.
  const blocker = ".lares/app/desktop/target";
  write(f.vault, blocker, "not a folder\n");
  f.commit(f.vault);
  const before = f.git(f.vault, "rev-parse", "HEAD");
  const reset = (args: string[]) =>
    parseEvolution("reset-app", [...args, "--desktop", "--source", f.source, "--path", APP], f.vault);
  const reviewed = await evolve(reset(["plan"]), { run: f.run });
  const digest = /Plan digest: ([a-f0-9]{64})/.exec(reviewed.out)?.[1];
  expect(digest).toBeDefined();
  const result = await evolve(reset(["apply", "--approve", `ordinary:${digest}`]), {
    run: f.run,
    build: async (candidate) => {
      // The candidate holds a copy of the blocker: replace it with a real built dashboard.
      rmSync(join(candidate, blocker), { force: true });
      write(candidate, dashboardBinary(candidate).slice(candidate.length + 1), "built dashboard\n");
    },
  });
  expect(result.code).toBe(2);
  expect(result.out).toContain("committed");
  expect(result.out).toContain("lares dashboard --build");
  expect(result.out).not.toContain("HEAD changed");
  expect(result.out).not.toContain("recovery marker");
  expect(f.git(f.vault, "rev-parse", "HEAD")).not.toBe(before);
  expect(readFileSync(join(f.vault, APP), "utf8")).toBe(BASE);
  expect(f.git(f.vault, "status", "--porcelain")).toBe("");
  expect(existsSync(join(f.vault, MARKER))).toBe(false);
});

const upgrade = (f: ReturnType<typeof evolutionFixture>, ...args: string[]) =>
  parseEvolution("upgrade", [...args, "--tag", NEXT, "--source", f.source], f.vault);
const OVERLAP_HEADING = "Local edits overlap this release. Nothing is discarded or reset.";

test("an upgrade plan names a clean auto-merge of a locally modified app file and applies both edits", async () => {
  const f = evolutionFixture();
  write(f.vault, APP, BASE.replace("First behavior.", "Local behavior."));
  f.commit(f.vault);
  write(f.source, `template/${APP}`, BASE.replace("Independent behavior.", "Release behavior."));
  f.commit(f.source);
  f.release(NEXT);
  const plan = await evolve(upgrade(f, "plan"), { run: f.run });
  expect(plan.code).toBe(0);
  expect(plan.out).toContain(OVERLAP_HEADING);
  expect(plan.out).toContain(`merged: ${APP}`);
  expect(plan.out).toContain("CUSTOM.md");
  expect(readFileSync(join(f.vault, APP), "utf8")).toBe(BASE.replace("First behavior.", "Local behavior."));
  const digest = /Plan digest: ([a-f0-9]{64})/.exec(plan.out)?.[1];
  const applied = await evolve(upgrade(f, "apply", "--approve", `ordinary:${digest}`), {
    run: f.run,
    build: async () => {},
  });
  expect(applied.code).toBe(0);
  expect(readFileSync(join(f.vault, APP), "utf8")).toBe("// Local behavior.\n\n// Release behavior.\n");
});

test("an upgrade plan names a local edit that already equals the release as identical, without changing it", async () => {
  const f = evolutionFixture();
  const same = BASE.replace("First behavior.", "Shared behavior.");
  write(f.vault, APP, same);
  f.commit(f.vault);
  write(f.source, `template/${APP}`, same);
  f.commit(f.source);
  f.release(NEXT);
  const plan = await evolve(upgrade(f, "plan"), { run: f.run });
  expect(plan.code).toBe(0);
  expect(plan.out).toContain(OVERLAP_HEADING);
  expect(plan.out).toContain(`identical: ${APP}`);
  expect(plan.out).not.toContain(`modify ${APP}`);
  expect(readFileSync(join(f.vault, APP), "utf8")).toBe(same);
});

test("a conflicting upgrade stops, names the overlap, and leaves the local edit untouched", async () => {
  const f = evolutionFixture();
  const local = BASE.replace("First behavior.", "Local behavior.");
  write(f.vault, APP, local);
  f.commit(f.vault);
  write(f.source, `template/${APP}`, BASE.replace("First behavior.", "Release behavior."));
  f.commit(f.source);
  f.release(NEXT);
  const head = f.git(f.vault, "rev-parse", "HEAD");
  const plan = await evolve(upgrade(f, "plan"), { run: f.run });
  expect(plan.code).toBe(2);
  expect(plan.out).toContain("overlapping edits");
  expect(plan.out).toContain(OVERLAP_HEADING);
  expect(plan.out).toContain(`conflict: ${APP}`);
  const applied = await evolve(upgrade(f, "apply", "--approve", `ordinary:${"0".repeat(64)}`), {
    run: f.run,
    build: async () => {},
  });
  expect(applied.code).toBe(2);
  expect(readFileSync(join(f.vault, APP), "utf8")).toBe(local);
  expect(f.git(f.vault, "rev-parse", "HEAD")).toBe(head);
  expect(f.git(f.vault, "status", "--porcelain")).toBe("");
});

test("an upgrade of an unmodified app file or an unchanged upstream file reports no overlap", async () => {
  const f = evolutionFixture();
  write(f.source, `template/${APP}`, BASE.replace("First behavior.", "Release behavior."));
  f.commit(f.source);
  f.release(NEXT);
  const clean = await evolve(upgrade(f, "plan"), { run: f.run });
  expect(clean.code).toBe(0);
  expect(clean.out).not.toContain("Local edits overlap");
  expect(clean.out).toContain(`modify ${APP}`);
});

test("an overlap is only reported for app files", () => {
  const edited = textImage("// edited\n");
  const base = textImage("// base\n");
  const next = textImage("// next\n");
  expect(overlapKind(".lares/app/cli/src/x.ts", base, edited, next, true)).toBe("merged");
  expect(overlapKind(".lares/app/cli/src/x.ts", base, edited, next, false)).toBe("conflict");
  expect(overlapKind(".lares/app/cli/src/x.ts", base, next, next, true)).toBe("identical");
  expect(overlapKind(".lares/app/cli/src/x.ts", base, base, next, true)).toBeNull();
  expect(overlapKind(".lares/app/cli/src/x.ts", base, edited, base, true)).toBeNull();
  expect(overlapKind(".lares/skills/x/SKILL.md", base, edited, next, true)).toBeNull();
});

// ADR 0026: dashboard.ui decides which installs and builds an upgrade or reset runs.
const MANIFEST = ".lares/manifest.yaml";
const STALE_BINARY = ".lares/app/desktop/target/release/lares-dashboard";
const FILTERED = "bun install --frozen-lockfile --filter @lares/cli --filter @lares/core";

async function modeRun(dashboard: string | null, extra: string[] = [], failDoctor = false, stubBuild = false) {
  const f = evolutionFixture();
  write(f.vault, MANIFEST, `lares: 1.0.0\nmodules: []\n${dashboard ?? ""}`);
  write(f.vault, STALE_BINARY, "stale native build\n");
  write(f.vault, APP, "// Local edit.\n");
  f.commit(f.vault);
  const calls: string[] = [];
  const run: Runner = async (args, opts) => {
    if (args[0] !== "git") calls.push(args.join(" "));
    if (failDoctor && args.includes("doctor")) return { code: 1, stdout: "", stderr: "" };
    return f.run(args, opts);
  };
  const reset = (args: string[]) =>
    parseEvolution("reset-app", [...args, ...extra, "--source", f.source, "--path", APP], f.vault);
  const built: string[] = [];
  // Without the stub, the real build steps run through the recorded runner, so a stray cargo or UI build is visible.
  const build = async (candidate: string) => {
    built.push(candidate);
    write(candidate, dashboardBinary(candidate).slice(candidate.length + 1), "stubbed build\n");
  };
  const deps = { run, ...(stubBuild ? { build } : {}) };
  const plan = await evolve(reset(["plan"]), deps);
  const digest = /Plan digest: ([a-f0-9]{64})/.exec(plan.out)?.[1] ?? "";
  const apply = () => evolve(reset(["apply", "--approve", `ordinary:${digest || "0".repeat(64)}`]), deps);
  return { f, calls, plan, digest, apply, built };
}

test("dashboard.ui none installs only the CLI and core packages and builds nothing, even with a native build present", async () => {
  const m = await modeRun("dashboard:\n  ui: none\n");
  expect(m.plan.code).toBe(0);
  expect(m.plan.out).toContain("Dashboard mode none");
  const result = await m.apply();
  expect(result.code).toBe(0);
  expect(result.out).toContain("dashboard.ui is none");
  // Candidate and vault: two filtered installs, no full install, no UI build, no Rust, no native copy.
  expect(m.calls.filter((c) => c.startsWith("bun install"))).toEqual([FILTERED, FILTERED]);
  expect(m.calls.some((c) => c.startsWith("bun run build") || c.startsWith("cargo"))).toBe(false);
  expect(m.built).toEqual([]);
  expect(readFileSync(join(m.f.vault, STALE_BINARY), "utf8")).toBe("stale native build\n");
  expect(readFileSync(join(m.f.vault, APP), "utf8")).toBe(BASE);
});

test("a failed apply in none mode rolls back with the same filtered install and no UI build", async () => {
  const m = await modeRun("dashboard:\n  ui: none\n", [], true);
  const result = await m.apply();
  expect(result.code).toBe(2);
  expect(result.out).toContain("rolled back");
  expect(m.calls.filter((c) => c.startsWith("bun install"))).toEqual([FILTERED, FILTERED, FILTERED]);
  expect(m.calls.some((c) => c.startsWith("bun run build") || c.startsWith("cargo"))).toBe(false);
  expect(readFileSync(join(m.f.vault, APP), "utf8")).toBe("// Local edit.\n");
  expect(m.f.git(m.f.vault, "status", "--porcelain")).toBe("");
  expect(existsSync(join(m.f.vault, MARKER))).toBe(false);
});

test("dashboard.ui web does the full install and the UI build, never a native build or refresh", async () => {
  const m = await modeRun("dashboard:\n  ui: web\n");
  expect(m.plan.out).toContain("Dashboard mode web");
  const result = await m.apply();
  expect(result.code).toBe(0);
  expect(m.calls.filter((c) => c.startsWith("bun install"))).toEqual([
    "bun install --frozen-lockfile",
    "bun install --frozen-lockfile",
  ]);
  expect(m.calls.filter((c) => c.startsWith("bun run build"))).toHaveLength(1);
  expect(m.calls.some((c) => c.startsWith("cargo"))).toBe(false);
  expect(m.built).toEqual([]);
  expect(readFileSync(join(m.f.vault, STALE_BINARY), "utf8")).toBe("stale native build\n");
});

test("--desktop is refused for none and web, in the plan and in the apply, before anything runs", async () => {
  for (const ui of ["none", "web"]) {
    const m = await modeRun(`dashboard:\n  ui: ${ui}\n`, ["--desktop"]);
    expect(m.plan).toMatchObject({
      code: 2,
      out: expect.stringContaining(`--desktop conflicts with dashboard.ui: ${ui}`),
    });
    expect((await m.apply()).code).toBe(2);
    expect(m.calls).toEqual([]);
    expect(readFileSync(join(m.f.vault, APP), "utf8")).toBe("// Local edit.\n");
  }
});

test("dashboard.ui desktop keeps the native build, and the plan states whether it will be made", async () => {
  const m = await modeRun("dashboard:\n  ui: desktop\n", [], false, true);
  expect(m.plan.out).toContain("the desktop build is made");
  expect((await m.apply()).code).toBe(0);
  expect(m.calls.filter((c) => c.startsWith("bun install"))).toEqual([
    "bun install --frozen-lockfile",
    "bun install --frozen-lockfile",
  ]);
  expect(m.built).toHaveLength(1);
  expect(m.calls.filter((c) => c.startsWith("bun run build"))).toHaveLength(0);
});

test("an explicit but invalid dashboard.ui stops the plan and the apply before anything is installed or changed", async () => {
  for (const dashboard of [
    "dashboard:\n  ui: native\n",
    "dashboard:\n  ui:\n",
    "dashboard:\n  ui: [none]\n",
    "dashboard: none\n",
  ]) {
    const m = await modeRun(dashboard);
    expect(m.plan.code).toBe(2);
    expect(m.plan.out).toContain("dashboard");
    const result = await m.apply();
    expect(result.code).toBe(2);
    expect(m.calls).toEqual([]);
    expect(m.built).toEqual([]);
    expect(readFileSync(join(m.f.vault, APP), "utf8")).toBe("// Local edit.\n");
    expect(existsSync(join(m.f.vault, MARKER))).toBe(false);
  }
});

test("without dashboard.ui the legacy behavior is unchanged, and the approval digest binds an explicit mode", async () => {
  const legacy = await modeRun(null, [], false, true);
  expect(legacy.plan.out).not.toContain("Dashboard mode");
  expect((await legacy.apply()).code).toBe(0);
  // A native build exists, so the legacy rule builds it; installs are the full, unfiltered one.
  expect(legacy.built).toHaveLength(1);
  expect(legacy.calls.filter((c) => c.startsWith("bun install"))).toEqual([
    "bun install --frozen-lockfile",
    "bun install --frozen-lockfile",
  ]);
  const none = await modeRun("dashboard:\n  ui: none\n");
  const web = await modeRun("dashboard:\n  ui: web\n");
  expect(new Set([legacy.digest, none.digest, web.digest]).size).toBe(3);
});

const WEB_STAMP = ".lares/app/desktop/ui/dist/.lares-build";
const DESKTOP_STAMP = ".lares/app/desktop/target/release/.lares-build";

/** A vault with an edited app file and the real build steps; cargo is faked and writes `binary`, if any. */
function stampRun(
  ui: "none" | "web" | "desktop" | null,
  { binary = "new binary\n" as string | null, fail = false } = {},
) {
  const f = evolutionFixture();
  write(f.vault, MANIFEST, `lares: 1.0.0\nmodules: []\n${ui === null ? "" : `dashboard:\n  ui: ${ui}\n`}`);
  // As in a real vault, build output is ignored by Git.
  write(f.vault, ".gitignore", "dist/\ntarget/\n");
  write(f.vault, APP, "// Local edit.\n");
  f.commit(f.vault);
  const calls: string[] = [];
  const run: Runner = async (args, opts) => {
    if (args[0] !== "git") calls.push(args.join(" "));
    if (fail && args.includes("doctor")) return { code: 1, stdout: "", stderr: "" };
    const target = args[args.indexOf("--target-dir") + 1];
    if (args[0] === "cargo" && binary !== null && target !== undefined)
      write(target, dashboardBinary(f.vault).slice(dashboardBinary(f.vault).lastIndexOf("release")), binary);
    return f.run(args, opts);
  };
  const apply = async (command: "reset" | "upgrade" = "reset", ...extra: string[]) => {
    const options = (args: string[]) =>
      command === "reset"
        ? parseEvolution("reset-app", [...args, ...extra, "--source", f.source, "--path", APP], f.vault)
        : upgrade(f, ...args, ...extra);
    const plan = await evolve(options(["plan"]), { run });
    const digest = /Plan digest: ([a-f0-9]{64})/.exec(plan.out)?.[1] ?? "";
    return evolve(options(["apply", "--approve", `ordinary:${digest}`]), { run });
  };
  return { f, calls, apply };
}

test("web mode reset and upgrade leave a current web stamp and no desktop stamp", async () => {
  const reset = stampRun("web");
  expect((await reset.apply()).code).toBe(0);
  expect(currentBuild(reset.f.vault, "web")).toBe(true);
  expect(existsSync(join(reset.f.vault, DESKTOP_STAMP))).toBe(false);

  const m = stampRun("web");
  m.f.git(m.f.vault, "restore", "--source=HEAD~1", "--", APP);
  m.f.commit(m.f.vault);
  write(m.f.source, `template/${APP}`, BASE.replace("First behavior.", "Release behavior."));
  m.f.commit(m.f.source);
  m.f.release(NEXT);
  markBuild(m.f.vault, "web", true);
  expect((await m.apply("upgrade")).code).toBe(0);
  expect(readFileSync(join(m.f.vault, APP), "utf8")).toContain("Release behavior.");
  expect(currentBuild(m.f.vault, "web")).toBe(true);
});

test("none mode writes no stamp and a previous build reads as stale afterwards", async () => {
  const m = stampRun("none");
  markBuild(m.f.vault, "web", true);
  const before = readFileSync(join(m.f.vault, WEB_STAMP), "utf8");
  expect((await m.apply()).code).toBe(0);
  expect(readFileSync(join(m.f.vault, WEB_STAMP), "utf8")).toBe(before);
  expect(currentBuild(m.f.vault, "web")).toBe(false);
  expect(existsSync(join(m.f.vault, DESKTOP_STAMP))).toBe(false);
});

test("desktop mode stamps the copied binary and the rebuilt UI", async () => {
  const m = stampRun("desktop");
  expect((await m.apply("reset", "--desktop")).code).toBe(0);
  expect(readFileSync(dashboardBinary(m.f.vault), "utf8")).toBe("new binary\n");
  expect(currentBuild(m.f.vault, "desktop")).toBe(true);
  expect(currentBuild(m.f.vault, "web")).toBe(true);
});

test("a native build that leaves no new binary stops before the vault is written, legacy and explicit", async () => {
  for (const ui of [null, "desktop"] as const) {
    for (const binary of [null, ""]) {
      const m = stampRun(ui, { binary });
      write(m.f.vault, dashboardBinary(m.f.vault).slice(m.f.vault.length + 1), "old binary\n");
      if (ui !== null) markBuild(m.f.vault, "desktop", true);
      const head = m.f.git(m.f.vault, "rev-parse", "HEAD");
      const result = await m.apply();
      expect(result.code).toBe(2);
      expect(result.out).toContain("made no dashboard binary");
      expect(result.out).not.toContain("Applied");
      expect(result.out).not.toContain("committed");
      expect(m.f.git(m.f.vault, "rev-parse", "HEAD")).toBe(head);
      expect(readFileSync(join(m.f.vault, APP), "utf8")).toBe("// Local edit.\n");
      expect(readFileSync(dashboardBinary(m.f.vault), "utf8")).toBe("old binary\n");
      expect(existsSync(join(m.f.vault, MARKER))).toBe(false);
    }
  }
});

test("the candidate holds no earlier binary that a build could pass off as its own", async () => {
  const m = await modeRun("dashboard:\n  ui: desktop\n");
  let inherited: boolean | undefined;
  const run: Runner = async (args, opts) =>
    args[0] === "git" ? m.f.run(args, opts) : { code: 0, stdout: "", stderr: "" };
  const result = await evolve(
    parseEvolution(
      "reset-app",
      ["apply", "--approve", `ordinary:${m.digest}`, "--source", m.f.source, "--path", APP],
      m.f.vault,
    ),
    {
      run,
      build: async (candidate) => {
        inherited = existsSync(dashboardBinary(candidate));
      },
    },
  );
  expect(inherited).toBe(false);
  expect(result.code).toBe(2);
});

test("a legacy apply withdraws stamps left by an earlier explicit mode", async () => {
  const m = stampRun(null);
  markBuild(m.f.vault, "web", true);
  markBuild(m.f.vault, "desktop", true);
  expect((await m.apply("reset", "--desktop")).code).toBe(0);
  expect(existsSync(join(m.f.vault, WEB_STAMP))).toBe(false);
  expect(existsSync(join(m.f.vault, DESKTOP_STAMP))).toBe(false);
});

test("a rolled back apply leaves stamps that match the restored application", async () => {
  for (const ui of ["web", "desktop"] as const) {
    const m = stampRun(ui, { fail: true });
    const extra = ui === "desktop" ? ["--desktop"] : [];
    if (ui === "desktop") markBuild(m.f.vault, "desktop", true);
    const result = await m.apply("reset", ...extra);
    expect(result.out).toContain("rolled back");
    expect(readFileSync(join(m.f.vault, APP), "utf8")).toBe("// Local edit.\n");
    // The UI is rebuilt and stamped again for the restored files; the old native binary was never replaced.
    expect(currentBuild(m.f.vault, "web")).toBe(true);
    expect(currentBuild(m.f.vault, "desktop")).toBe(ui === "desktop");
    expect(existsSync(dashboardBinary(m.f.vault))).toBe(false);
  }
});

test("a failed UI rebuild during rollback leaves the web stamp invalid", async () => {
  const m = stampRun("web");
  let builds = 0;
  const run: Runner = async (args, opts) => {
    if (args.includes("doctor")) return { code: 1, stdout: "", stderr: "" };
    // The build of the applied files passes; the rebuild after restoring the files fails.
    if (args[1] === "run" && args[2] === "build" && ++builds === 2) return { code: 1, stdout: "", stderr: "" };
    return m.f.run(args, opts);
  };
  const options = (args: string[]) =>
    parseEvolution("reset-app", [...args, "--source", m.f.source, "--path", APP], m.f.vault);
  const plan = await evolve(options(["plan"]), { run });
  const digest = /Plan digest: ([a-f0-9]{64})/.exec(plan.out)?.[1] ?? "";
  expect((await evolve(options(["apply", "--approve", `ordinary:${digest}`]), { run })).code).toBe(2);
  expect(builds).toBe(2);
  expect(currentBuild(m.f.vault, "web")).toBe(false);
});

test("without dashboard.ui an apply with a native build writes no stamps", async () => {
  const m = stampRun(null);
  expect((await m.apply("reset", "--desktop")).code).toBe(0);
  expect(readFileSync(dashboardBinary(m.f.vault), "utf8")).toBe("new binary\n");
  expect(existsSync(join(m.f.vault, WEB_STAMP))).toBe(false);
  expect(existsSync(join(m.f.vault, DESKTOP_STAMP))).toBe(false);
});
