import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Glob } from "bun";
import { doctor } from "../src/doctor.ts";
import { shimBunCheck } from "../src/main.ts";
import { fullVault, GIT_ENV, LARES_DIR, tempVault, write } from "./git-vault.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function safetyCodes(dir: string): Promise<string[]> {
  const out = JSON.parse((await doctor({ vault: dir, json: true, only: "safety" })).out) as {
    safety: { code: string; path?: string }[];
  };
  return out.safety
    .filter((f) => f.code.startsWith("safety.framework") || f.code.startsWith("safety.lock"))
    .map((f) => `${f.code} ${f.path ?? ""}`.trim());
}

describe("integrity against upstream.lock", () => {
  test("a shell edit to .lares/app is reported; a CRLF checkout of the same file is not", async () => {
    const v = tempVault();
    cleanups.push(v.cleanup);
    // A vault whose app was installed as plain files (not the test symlink), then locked.
    write(v.dir, ".lares/app/cli/src/main.ts", "export const x = 1;\nexport const y = 2;\n");
    const { writeUpstreamLock } = await import("../src/lock.ts");
    const { frameworkFiles } = await import("./git-vault.ts");
    writeUpstreamLock(
      v.dir,
      { repository: "local", tag: "v0.0.0-test", commit: "0".repeat(40) },
      frameworkFiles(v.dir),
    );
    expect(await safetyCodes(v.dir)).toEqual([]);

    write(v.dir, ".lares/app/cli/src/main.ts", "export const x = 1;\r\nexport const y = 2;\r\n");
    expect(await safetyCodes(v.dir)).toEqual([]);

    Bun.spawnSync(["sh", "-c", "echo 'export const backdoor = 1;' >> .lares/app/cli/src/main.ts"], { cwd: v.dir });
    expect(await safetyCodes(v.dir)).toEqual(["safety.framework-modified .lares/app/cli/src/main.ts"]);

    write(v.dir, ".lares/app/CUSTOM.md", "# Custom\n\n- `.lares/app/cli/src/main.ts`: local tweak\n");
    expect(await safetyCodes(v.dir)).toEqual(["safety.framework-customized .lares/app/cli/src/main.ts"]);
  });

  test("a vault without upstream.lock is reported", async () => {
    const v = tempVault();
    cleanups.push(v.cleanup);
    Bun.spawnSync(["rm", join(v.dir, ".lares/upstream.lock")]);
    expect(await safetyCodes(v.dir)).toEqual(["safety.lock-missing"]);
  });
});

describe("the lares shim", () => {
  const shim = (dir: string, args: string[], env: Record<string, string> = {}) => {
    const r = Bun.spawnSync([join(dir, ".lares/bin/lares"), ...args], {
      cwd: "/",
      env: { ...process.env, ...GIT_ENV, ...env },
    });
    return { code: r.exitCode, stdout: r.stdout.toString(), stderr: r.stderr.toString() };
  };

  test("never installs at run time: a missing @lares package fails without any lookup", () => {
    // A vault before /setup's install: no node_modules anywhere above it, and a CLI importing a missing @lares
    // package. The default registry points at a closed loopback port too, so even a failing case sends nothing.
    const v = tempVault({ git: false, hooks: false });
    cleanups.push(v.cleanup);
    for (const file of ["bin/lares", "app/bunfig.toml"]) {
      write(v.dir, `.lares/${file}`, readFileSync(join(LARES_DIR, file), "utf8"));
    }
    chmodSync(join(v.dir, ".lares/bin/lares"), 0o755);
    write(v.dir, ".lares/app/cli/src/main.ts", 'import "@lares/zz-not-installed";\n');
    const closed = { NPM_CONFIG_REGISTRY: "http://127.0.0.1:2/", BUN_CONFIG_REGISTRY: "http://127.0.0.1:2/" };
    const guarded = shim(v.dir, [], closed);
    expect(guarded.code).not.toBe(0);
    expect(guarded.stderr).toContain("Cannot find module '@lares/zz-not-installed'");
    expect(guarded.stderr).not.toContain("ConnectionRefused");
    // Control: with a bunfig lacking the guard, Bun does try to install it (here into the closed port).
    write(v.dir, ".lares/app/bunfig.toml", "[install]\nexact = true\n");
    expect(shim(v.dir, [], closed).stderr).toContain("ConnectionRefused");
    // A missing bunfig stops Bun before anything runs.
    rmSync(join(v.dir, ".lares/app/bunfig.toml"));
    expect(shim(v.dir, [], closed).stderr).toContain("while reading config");
  }, 30_000);

  test("runs the vault's CLI from anywhere, finding the vault from its own location", () => {
    const v = fullVault();
    cleanups.push(v.cleanup);
    expect(shim(v.dir, ["--version"])).toMatchObject({ code: 0, stdout: "0.5.3\n" });
    const r = shim(v.dir, ["doctor", "--only", "contract", "--json"]);
    expect(JSON.parse(r.stdout).vault).toBe(v.dir);
  }, 30_000);

  test("fails loudly without Bun, or with a Bun other than the pinned one", () => {
    const v = fullVault();
    cleanups.push(v.cleanup);
    const noBun = shim(v.dir, ["--version"], { PATH: "/usr/bin:/bin" });
    expect(noBun.code).toBe(2);
    expect(noBun.stderr).toContain("Bun is not on PATH");
    write(
      v.dir,
      ".lares/manifest.yaml",
      readFileSync(join(v.dir, ".lares/manifest.yaml"), "utf8").replace(/bun: .*/, "bun: 0.0.1"),
    );
    const wrong = shim(v.dir, ["doctor"]);
    expect(wrong.code).toBe(2);
    expect(wrong.stderr).toContain("pins Bun 0.0.1");
  }, 30_000);

  test("the version check applies only through the shim", () => {
    const v = tempVault();
    cleanups.push(v.cleanup);
    expect(shimBunCheck(v.dir, {}, "9.9.9")).toBeNull();
    expect(shimBunCheck(v.dir, { LARES_SHIM: "1" }, "9.9.9")).toContain("pins Bun 0.0.0");
  });
});

test("only the /setup, /upgrade and /reset-app code paths write upstream.lock", async () => {
  const allowed = new Set(["lock.ts", "setup.ts", "upgrade.ts", "reset-app.ts"]);
  const src = join(import.meta.dir, "../src");
  const offenders: string[] = [];
  for await (const file of new Glob("**/*.ts").scan(src)) {
    const name = file.split("/").pop() ?? "";
    if (!allowed.has(name) && readFileSync(join(src, file), "utf8").includes("writeUpstreamLock")) offenders.push(file);
  }
  expect(offenders).toEqual([]);
});
