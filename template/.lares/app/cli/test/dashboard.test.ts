import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseDashboardConfig } from "@lares/core";
import { dashboard, dashboardBinary, dashboardCargoBuild, dashboardTargetDir, launchArgs } from "../src/dashboard.ts";
import { markBuild } from "../src/dashboard-build.ts";
import { tempVault, write } from "./git-vault.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

test("dashboard.allow: default is the whole vault (sources/ excluded in Rust); invalid values are refused", () => {
  expect(parseDashboardConfig(null)).toEqual({ ok: true, allow: ["."] });
  expect(parseDashboardConfig({ dashboard: {} })).toEqual({ ok: true, allow: ["."] });
  expect(parseDashboardConfig({ dashboard: { allow: [".", "sources/notes"] } })).toEqual({
    ok: true,
    allow: [".", "sources/notes"],
  });
  expect(parseDashboardConfig({ dashboard: { allow: [] } }).ok).toBe(false);
  expect(parseDashboardConfig({ dashboard: { allow: "areas" } }).ok).toBe(false);
});

test("launch arguments carry the vault and the allow-list", () => {
  expect(launchArgs("/v", [".", "sources/notes"], true)).toEqual([
    "--vault",
    "/v",
    "--allow",
    ".",
    "--allow",
    "sources/notes",
    "--self-test",
  ]);
  expect(dashboardBinary("/v", "win32")).toEndWith("lares-dashboard.exe");
});

test("--build runs vite then cargo --locked, then starts the binary with the manifest's allow-list", async () => {
  const v = tempVault({ git: false });
  cleanups.push(v.cleanup);
  write(v.dir, ".lares/manifest.yaml", "vault:\n  name: test\ndashboard:\n  allow: [areas, sources/notes]\n");
  const calls: string[] = [];
  const result = await dashboard(
    { vault: v.dir, build: true, selfTest: false, home: join(v.dir, "home") },
    async (cmd, cwd) => {
      calls.push(`${cmd.join(" ")} @ ${cwd.slice(v.dir.length)}`);
      if (cmd[0] === "cargo") {
        mkdirSync(join(v.dir, ".lares/app/desktop/target/release"), { recursive: true });
        writeFileSync(dashboardBinary(v.dir), "");
      }
      return 0;
    },
  );
  expect(result.code).toBe(0);
  expect(calls).toEqual([
    "bun run build @ /.lares/app/desktop/ui",
    `cargo build --release --locked --target-dir ${join(v.dir, ".lares/app/desktop/target")} -p lares-dashboard @ /.lares/app/desktop`,
    `${dashboardBinary(v.dir)} --vault ${v.dir} --allow areas --allow sources/notes @ `,
  ]);
});

test("not built, no cargo, or a failed build stop with a clear message", async () => {
  const v = tempVault({ git: false });
  cleanups.push(v.cleanup);
  expect(
    (await dashboard({ vault: v.dir, build: false, selfTest: false, home: join(v.dir, "home") }, async () => 0)).out,
  ).toContain("lares dashboard --build");
  const noCargo = await dashboard(
    { vault: v.dir, build: true, selfTest: false, home: join(v.dir, "home") },
    async (cmd) => (cmd[0] === "cargo" ? null : 0),
  );
  expect(noCargo.out).toContain("Install Rust");
  const failed = await dashboard(
    { vault: v.dir, build: true, selfTest: false, home: join(v.dir, "home") },
    async (cmd) => (cmd[0] === "bun" ? 1 : 0),
  );
  expect(failed).toEqual({ code: 1, out: "The dashboard UI build (vite build) failed." });
});

test("the build always names the vault's target folder, so CARGO_TARGET_DIR can't move the binary", () => {
  const cmd = dashboardCargoBuild("/v");
  expect(cmd.slice(cmd.indexOf("--target-dir"), cmd.indexOf("--target-dir") + 2)).toEqual([
    "--target-dir",
    dashboardTargetDir("/v"),
  ]);
  expect(dashboardBinary("/v", "linux").startsWith(dashboardTargetDir("/v"))).toBe(true);
});

/** A vault with a built dashboard, the files the bundle copies, and a private home folder. */
function macVault(manifest: string) {
  const v = tempVault({ git: false });
  cleanups.push(v.cleanup);
  const home = join(v.dir, "home");
  write(v.dir, ".lares/manifest.yaml", manifest);
  write(v.dir, ".lares/app/desktop/src-tauri/icons/Lares.icns", "icon");
  write(v.dir, ".lares/app/cli/src/dashboard-allow.ts", 'console.log("test");');
  mkdirSync(join(v.dir, ".lares/app/desktop/target/release"), { recursive: true });
  writeFileSync(dashboardBinary(v.dir), "binary");
  const calls: string[] = [];
  const run = async (cmd: readonly string[]) => {
    calls.push(cmd.join(" "));
    return 0;
  };
  const options = { vault: v.dir, build: false, selfTest: false, platform: "darwin", home } as const;
  return { ...v, home, calls, run, options, app: (name: string) => join(home, "Applications", `${name}.app`) };
}

test("--install-app names the app from dashboard.app_name and opens it", async () => {
  const m = macVault("vault:\n  name: test\ndashboard:\n  app_name: Home Base\n");
  const result = await dashboard({ ...m.options, installApp: true }, m.run);
  expect(result).toEqual({ code: 0, out: `Opened ${m.app("Home Base")}` });
  expect(m.calls.at(-1)).toBe(`/usr/bin/open ${m.app("Home Base")}`);
  expect(existsSync(m.app("Lares"))).toBe(false);
  expect(readFileSync(join(m.app("Home Base"), "Contents/Info.plist"), "utf8")).toContain(
    "<key>CFBundleName</key><string>Home Base</string>",
  );
});

test("without app_name the app is Lares, and an installed app is reopened without a rebuild", async () => {
  const m = macVault("vault:\n  name: test\n");
  expect((await dashboard({ ...m.options, installApp: true }, m.run)).out).toBe(`Opened ${m.app("Lares")}`);
  m.calls.length = 0;
  expect(await dashboard(m.options, m.run)).toEqual({ code: 0, out: `Opened ${m.app("Lares")}` });
  expect(m.calls).toEqual([`/usr/bin/open ${m.app("Lares")}`]);
});

test("a changed app_name renames the managed app on reinstall; a plain launch keeps the installed name", async () => {
  const m = macVault("vault:\n  name: test\n");
  await dashboard({ ...m.options, installApp: true }, m.run);
  write(m.dir, ".lares/manifest.yaml", "vault:\n  name: test\ndashboard:\n  app_name: Notes\n");
  m.calls.length = 0;
  const plain = await dashboard(m.options, m.run);
  expect(plain.code).toBe(0);
  expect(plain.out).toContain(`Opened ${m.app("Lares")}`);
  expect(plain.out).toContain("--install-app");
  expect(m.calls).toEqual([`/usr/bin/open ${m.app("Lares")}`]);
  const renamed = await dashboard({ ...m.options, installApp: true }, m.run);
  expect(renamed).toEqual({ code: 0, out: `Opened ${m.app("Notes")}` });
  expect(existsSync(m.app("Lares"))).toBe(false);
  expect(existsSync(m.app("Notes"))).toBe(true);
  expect((await dashboard(m.options, m.run)).out).toBe(`Opened ${m.app("Notes")}`);
});

test("a foreign app at the chosen name stops the install without touching it", async () => {
  const m = macVault("dashboard:\n  app_name: Notes\n");
  write(join(m.home, "Applications"), "Notes.app/Contents/MacOS/applet", "keep me");
  const result = await dashboard({ ...m.options, installApp: true }, m.run);
  expect(result.code).toBe(2);
  expect(result.out).toContain("Refusing to overwrite");
  expect(readFileSync(join(m.app("Notes"), "Contents/MacOS/applet"), "utf8")).toBe("keep me");
  expect(m.calls.some((call) => call.startsWith("/usr/bin/open"))).toBe(false);
});

test("an unsafe or invalid app_name falls back to Lares and never reaches the file system", async () => {
  for (const name of ["../Escape", ".hidden", "a/b"]) {
    const m = macVault(`dashboard:\n  app_name: ${JSON.stringify(name)}\n`);
    const result = await dashboard({ ...m.options, installApp: true }, m.run);
    expect(result).toEqual({ code: 0, out: `Opened ${m.app("Lares")}` });
    expect(existsSync(join(m.home, "Escape.app"))).toBe(false);
    expect(existsSync(join(m.home, "Applications", ".hidden.app"))).toBe(false);
  }
});

test("explicit dashboard modes reject disabled and stale desktop builds before launch", async () => {
  const v = tempVault({ git: false });
  cleanups.push(v.cleanup);
  const options = { vault: v.dir, build: false, selfTest: true };
  const calls: string[] = [];
  const run = async (cmd: readonly string[]) => {
    calls.push(cmd[0] ?? "");
    return 0;
  };
  for (const mode of ["none", "web", "invalid"]) {
    write(v.dir, ".lares/manifest.yaml", `dashboard:\n  ui: ${mode}\n`);
    expect((await dashboard({ ...options, build: true }, run)).code).toBe(2);
  }
  expect(calls).toEqual([]);
  write(v.dir, ".lares/manifest.yaml", "dashboard:\n  ui: desktop\n");
  mkdirSync(join(v.dir, ".lares/app/desktop/target/release"), { recursive: true });
  writeFileSync(dashboardBinary(v.dir), "old");
  expect((await dashboard(options, run)).out).toContain("stale");
  expect(calls).toEqual([]);
});

test("explicit desktop builds are tied to the installed application and failures invalidate them", async () => {
  const v = tempVault({ git: false });
  cleanups.push(v.cleanup);
  write(v.dir, ".lares/manifest.yaml", "dashboard:\n  ui: desktop\n");
  write(v.dir, ".lares/app/core/source.ts", "first");
  const options = { vault: v.dir, build: true, selfTest: true };
  const run = async (cmd: readonly string[]) => {
    if (cmd[0] === "cargo") write(v.dir, ".lares/app/desktop/target/release/lares-dashboard", "binary");
    return 0;
  };
  expect((await dashboard(options, run)).code).toBe(0);
  expect((await dashboard({ ...options, build: false }, run)).code).toBe(0);
  write(v.dir, ".lares/app/core/source.ts", "second");
  expect((await dashboard({ ...options, build: false }, run)).out).toContain("stale");
  expect((await dashboard(options, async () => 1)).out).toContain("--frozen-lockfile");
  expect((await dashboard({ ...options, build: false }, run)).out).toContain("stale");
});

test("explicit desktop launch reuses a current managed app and stops when refresh fails", async () => {
  const m = macVault("dashboard:\n  ui: desktop\n");
  markBuild(m.dir, "desktop", true);
  expect((await dashboard({ ...m.options, installApp: true }, m.run)).code).toBe(0);
  m.calls.length = 0;
  expect((await dashboard(m.options, m.run)).code).toBe(0);
  expect(m.calls.some((call) => call.includes("--force"))).toBe(false);
  write(m.dir, ".lares/app/desktop/target/release/lares-dashboard", "new binary");
  m.calls.length = 0;
  const failSign = async (cmd: readonly string[]) => {
    if (cmd.includes("--force")) return 1;
    return m.run(cmd);
  };
  expect((await dashboard(m.options, failSign)).code).toBe(2);
  expect(m.calls.some((call) => call.startsWith("/usr/bin/open"))).toBe(false);
});
