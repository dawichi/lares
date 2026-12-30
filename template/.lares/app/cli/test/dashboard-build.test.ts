import { afterEach, expect, test } from "bun:test";
import { existsSync, lstatSync, readFileSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { dashboard, dashboardBinary } from "../src/dashboard.ts";
import { currentBuild, markBuild } from "../src/dashboard-build.ts";
import { serve } from "../src/serve/command.ts";
import { tempVault, write } from "./git-vault.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

test("web launch rejects disabled, invalid and stale outputs before starting a server", async () => {
  const vault = tempVault({ git: false });
  cleanups.push(vault.cleanup);
  write(vault.dir, ".lares/app/desktop/ui/dist/index.html", "old");
  let calls = 0;
  const run = async () => {
    calls++;
    return 1;
  };
  for (const mode of ["none", "invalid"]) {
    write(vault.dir, ".lares/manifest.yaml", `dashboard:\n  ui: ${mode}\n`);
    expect((await serve({ vault: vault.dir, build: true }, run)).code).toBe(2);
  }
  expect(calls).toBe(0);
  write(vault.dir, ".lares/manifest.yaml", "dashboard:\n  ui: web\n");
  expect((await serve({ vault: vault.dir, build: false }, run)).out).toContain("stale");
  markBuild(vault.dir, "web", true);
  expect(currentBuild(vault.dir, "web")).toBe(true);
  write(vault.dir, ".lares/app/core/source.ts", "updated");
  expect(currentBuild(vault.dir, "web")).toBe(false);
  expect((await serve({ vault: vault.dir, build: true }, run)).out).toContain("--frozen-lockfile");
  expect(currentBuild(vault.dir, "web")).toBe(false);
});

test("build stamps do not follow linked parents or overwrite linked files", () => {
  const vault = tempVault({ git: false });
  cleanups.push(vault.cleanup);
  const { mkdirSync, symlinkSync, linkSync, readFileSync } = require("node:fs") as typeof import("node:fs");
  const { join } = require("node:path") as typeof import("node:path");
  const outside = join(vault.dir, "outside");
  mkdirSync(outside);
  write(vault.dir, "outside/target", "untouched");
  mkdirSync(join(vault.dir, ".lares/app/desktop/ui"), { recursive: true });
  symlinkSync(outside, join(vault.dir, ".lares/app/desktop/ui/dist"));
  expect(() => markBuild(vault.dir, "web", false)).toThrow();
  expect(readFileSync(join(outside, "target"), "utf8")).toBe("untouched");
  mkdirSync(join(vault.dir, ".lares/app/desktop/target/release"), { recursive: true });
  linkSync(join(outside, "target"), join(vault.dir, ".lares/app/desktop/target/release/.lares-build"));
  markBuild(vault.dir, "desktop", false);
  expect(readFileSync(join(outside, "target"), "utf8")).toBe("untouched");
});

const STAMPS = {
  web: ".lares/app/desktop/ui/dist/.lares-build",
  desktop: ".lares/app/desktop/target/release/.lares-build",
} as const;

// Creating a file symlink needs extra privileges on Windows.
test.skipIf(process.platform === "win32")(
  "a symlinked stamp is never trusted, and marking replaces only the link",
  () => {
    const vault = tempVault({ git: false });
    cleanups.push(vault.cleanup);
    write(vault.dir, ".lares/app/core/source.ts", "source");
    for (const artifact of ["web", "desktop"] as const) {
      const stamp = join(vault.dir, STAMPS[artifact]);
      markBuild(vault.dir, artifact, true);
      const valid = readFileSync(stamp, "utf8");
      const outside = join(vault.dir, `outside-${artifact}`);
      write(vault.dir, `outside-${artifact}`, valid);
      // A link whose target holds the right fingerprint must still not count.
      renameSync(stamp, `${stamp}.old`);
      symlinkSync(outside, stamp);
      expect(currentBuild(vault.dir, artifact)).toBe(false);
      markBuild(vault.dir, artifact, false);
      expect(lstatSync(stamp).isSymbolicLink()).toBe(false);
      expect(readFileSync(outside, "utf8")).toBe(valid);
    }
  },
);

test("installed packages and build output never make a build stale", () => {
  const vault = tempVault({ git: false });
  cleanups.push(vault.cleanup);
  write(vault.dir, ".lares/app/core/source.ts", "source");
  markBuild(vault.dir, "web", true);
  markBuild(vault.dir, "desktop", true);
  for (const path of [
    ".lares/app/node_modules/dep/index.js",
    ".lares/app/cli/node_modules/dep/index.js",
    ".lares/app/desktop/ui/dist/assets/app.js",
    ".lares/app/desktop/target/release/lares-dashboard",
  ])
    write(vault.dir, path, "generated");
  expect(currentBuild(vault.dir, "web")).toBe(true);
  expect(currentBuild(vault.dir, "desktop")).toBe(true);
  write(vault.dir, ".lares/upstream.lock", "another release");
  expect(currentBuild(vault.dir, "web")).toBe(false);
  expect(currentBuild(vault.dir, "desktop")).toBe(false);
});

test("without dashboard.ui no stamp is required or written", async () => {
  const vault = tempVault({ git: false });
  cleanups.push(vault.cleanup);
  write(vault.dir, ".lares/manifest.yaml", "lares: 1.0.0\n");
  const run = async (cmd: readonly string[]) => {
    if (cmd[0] === "cargo") write(vault.dir, dashboardBinary(vault.dir).slice(vault.dir.length + 1), "binary");
    return 0;
  };
  expect((await dashboard({ vault: vault.dir, build: true, selfTest: true }, run)).code).toBe(0);
  expect((await dashboard({ vault: vault.dir, build: false, selfTest: true }, run)).code).toBe(0);
  const failed = await serve({ vault: vault.dir, build: true }, async () => 1);
  expect(failed.out).not.toContain("--frozen-lockfile");
  expect(existsSync(join(vault.dir, STAMPS.web))).toBe(false);
  expect(existsSync(join(vault.dir, STAMPS.desktop))).toBe(false);
});

test("a legacy rebuild, even a failed one, withdraws an explicit stamp: explicit, legacy, explicit is stale", async () => {
  const vault = tempVault({ git: false });
  cleanups.push(vault.cleanup);
  const explicit = "dashboard:\n  ui: desktop\n";
  const legacy = "lares: 1.0.0\n";
  const manifest = (text: string) => write(vault.dir, ".lares/manifest.yaml", text);
  const binary = dashboardBinary(vault.dir).slice(vault.dir.length + 1);
  const options = { vault: vault.dir, selfTest: true };
  const succeed = async (cmd: readonly string[]) => {
    if (cmd[0] === "cargo") write(vault.dir, binary, "binary");
    return 0;
  };
  const failUi = async () => 1;
  const failCargo = async (cmd: readonly string[]) => (cmd[0] === "cargo" ? 1 : 0);
  write(vault.dir, ".lares/app/desktop/ui/dist/index.html", "page");
  for (const run of [succeed, failUi, failCargo]) {
    manifest(explicit);
    expect((await dashboard({ ...options, build: true }, succeed)).code).toBe(0);
    manifest(legacy);
    await dashboard({ ...options, build: true }, run);
    expect(existsSync(join(vault.dir, STAMPS.web))).toBe(false);
    expect(existsSync(join(vault.dir, STAMPS.desktop))).toBe(false);
    manifest(explicit);
    expect((await dashboard({ ...options, build: false }, succeed)).out).toContain("stale");
    expect((await serve({ vault: vault.dir, build: false }, succeed)).out).toContain("stale");
  }
  for (const code of [0, 1]) {
    markBuild(vault.dir, "web", true);
    manifest(legacy);
    // A successful legacy serve would block on the server, so remove the page it needs.
    rmSync(join(vault.dir, ".lares/app/desktop/ui/dist/index.html"), { force: true });
    await serve({ vault: vault.dir, build: true }, async () => code);
    expect(existsSync(join(vault.dir, STAMPS.web))).toBe(false);
    write(vault.dir, ".lares/app/desktop/ui/dist/index.html", "page");
    manifest(explicit);
    expect((await serve({ vault: vault.dir, build: false }, succeed)).out).toContain("stale");
  }
});
