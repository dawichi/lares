import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { hashFile } from "@lares/core";
import { sha256 } from "../src/lock.ts";
import { run } from "../src/main.ts";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "lares-uninstall-test-"));
  const vault = join(root, "vault");
  const home = join(root, "home");
  const put = (path: string, value: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, value);
  };
  put(join(vault, ".lares/manifest.yaml"), "name: test\n");
  mkdirSync(join(home, "Applications"), { recursive: true });
  return { root, vault, home, put };
}

const args = (vault: string, mode: string) => ["uninstall", "--plan", "--vault", vault, "--mode", mode, "--json"];

test("requires an explicit absolute vault, plan and valid mode", async () => {
  for (const argv of [
    ["uninstall"],
    ["uninstall", "--plan", "--vault", "relative", "--mode", "app"],
    ["uninstall", "--plan", "--vault", "/tmp", "--mode", "app", "--plan"],
    ["uninstall", "--plan", "--vault", "/tmp", "--mode", "bad"],
  ]) {
    expect((await run(argv)).code).toBe(2);
  }
  expect((await run(["uninstall", "--help"])).out).toContain("Read-only");
});

test("identifies renamed bound apps without exposing foreign names or following links", async () => {
  const { vault, home, put } = fixture();
  const apps = join(home, "Applications");
  const binding = (name: string, value: string) => put(join(apps, name, "Contents/Resources/vault.json"), value);
  binding("Renamed.app", JSON.stringify({ format: "lares-macos-v1", vault: realpathSync(vault) }));
  binding("Another.app", JSON.stringify({ format: "lares-macos-v1", vault: realpathSync(vault) }));
  binding("Foreign.app", JSON.stringify({ format: "lares-macos-v1", vault: "/other" }));
  binding("Malformed.app", "{");
  symlinkSync(join(apps, "Renamed.app"), join(apps, "Linked.app"));
  const result = await run(args(vault, "app"), vault, undefined, { HOME: home });
  expect(result.code).toBe(0);
  const report = JSON.parse(result.out);
  expect(report.candidate).toContain(join(apps, "Renamed.app"));
  expect(report.candidate).toContain(join(apps, "Another.app"));
  expect(result.out).not.toContain("Foreign.app");
  expect(result.out).not.toContain("Linked.app");
  expect(report.manual.join(" ")).toContain("uncertain ownership");
  expect(readFileSync(join(apps, "Malformed.app/Contents/Resources/vault.json"), "utf8")).toBe("{");
});

test("detach compares safe framework files without inspecting unsafe paths", async () => {
  const { vault, home, put, root } = fixture();
  const good = ".lares/app/core/src/good.ts";
  const changed = ".lares/app/core/src/changed.ts";
  const missing = ".lares/app/core/src/missing.ts";
  const linked = ".lares/app/core/src/linked.ts";
  put(join(vault, good), "upstream\r\n");
  put(join(vault, changed), "local");
  put(join(root, "outside.ts"), "secret");
  symlinkSync(join(root, "outside.ts"), join(vault, linked));
  const entries = [
    good,
    changed,
    missing,
    linked,
    "../outside.ts",
    ".lares/app/core/src/../../../../outside.ts",
    ".lares/state/secret.ts",
    ".lares/app/core/src/.env.ts",
  ];
  const lock = `upstream:\n  repository: test\n  tag: v1\n  commit: abc\nfiles:\n${entries.map((path) => `  ${JSON.stringify(path)}: ${hashFile("upstream\n", sha256)}`).join("\n")}\n`;
  put(join(vault, ".lares/upstream.lock"), lock);
  const detach = JSON.parse((await run(args(vault, "detach"), vault, undefined, { HOME: home })).out);
  expect(detach.comparison).toEqual({ unchanged: 1, changed: 1, missing: 1, unverified: 5 });
  expect(detach.manual.join(" ")).toContain("untouched and uninspected");
  expect(detach.candidate).toEqual([]);
  expect(readFileSync(join(vault, changed), "utf8")).toBe("local");
  expect(readFileSync(join(root, "outside.ts"), "utf8")).toBe("secret");
  expect(readFileSync(join(vault, ".lares/upstream.lock"), "utf8")).toBe(lock);
  const demo = JSON.parse((await run(args(vault, "demo"), vault, undefined, { HOME: home })).out);
  expect(demo.blocked).toHaveLength(1);
  expect(demo.execution).toBe("unavailable");
});
