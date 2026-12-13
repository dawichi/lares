import { afterEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseDashboardConfig } from "@lares/core";
import { dashboard, dashboardBinary, dashboardCargoBuild, dashboardTargetDir, launchArgs } from "../src/dashboard.ts";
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
  const result = await dashboard({ vault: v.dir, build: true, selfTest: false }, async (cmd, cwd) => {
    calls.push(`${cmd.join(" ")} @ ${cwd.slice(v.dir.length)}`);
    if (cmd[0] === "cargo") {
      mkdirSync(join(v.dir, ".lares/app/desktop/target/release"), { recursive: true });
      writeFileSync(dashboardBinary(v.dir), "");
    }
    return 0;
  });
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
  expect((await dashboard({ vault: v.dir, build: false, selfTest: false }, async () => 0)).out).toContain(
    "lares dashboard --build",
  );
  const noCargo = await dashboard({ vault: v.dir, build: true, selfTest: false }, async (cmd) =>
    cmd[0] === "cargo" ? null : 0,
  );
  expect(noCargo.out).toContain("Install Rust");
  const failed = await dashboard({ vault: v.dir, build: true, selfTest: false }, async (cmd) =>
    cmd[0] === "bun" ? 1 : 0,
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
