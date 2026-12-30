/**
 * The `lares.cmd` that /setup puts on PATH on Windows, run by the real cmd.exe. It is skipped on other hosts,
 * where tests/setup.test.ts can only check the generated text.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launcherScript } from "../template/.lares/app/cli/src/setup.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** The launcher and two fictional vaults, in folders with spaces. Each vault's shim only prints what it got. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "lares launcher "));
  dirs.push(root);
  const bin = join(root, "tools bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "lares.cmd"), launcherScript("win32"));
  const vault = (folder: string, name: string): string => {
    const dir = join(root, folder);
    mkdirSync(join(dir, ".lares", "bin"), { recursive: true });
    writeFileSync(join(dir, ".lares", "manifest.yaml"), `vault:\n  name: ${name}\n`);
    writeFileSync(join(dir, ".lares", "bin", "lares.cmd"), `@echo off\r\necho ${name} %*\r\n`);
    return dir;
  };
  const brain = vault("brain vault", "brain");
  const work = vault("work notes", "work-notes");
  const nested = join(brain, "areas", "health notes");
  const outside = join(root, "not a vault");
  mkdirSync(nested, { recursive: true });
  mkdirSync(outside);

  // Windows names the variable `Path`: replace it, whatever its case, rather than adding a second one.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "PATH"));
  env["PATH"] = `${bin};${process.env["PATH"] ?? ""}`;
  // Called by name, as an owner does. This also keeps cmd.exe from stripping the quotes of a later argument.
  const lares = (cwd: string, ...args: string[]) => {
    const r = Bun.spawnSync([process.env["ComSpec"] ?? "cmd.exe", "/d", "/c", "lares", ...args], { cwd, env });
    return { code: r.exitCode, stdout: r.stdout.toString().trim(), stderr: r.stderr.toString().trim() };
  };
  return { root, brain, work, nested, outside, lares };
}

const ran = (stdout: string) => ({ code: 0, stdout, stderr: "" });

describe.skipIf(process.platform !== "win32")("lares.cmd under cmd.exe (Windows only)", () => {
  test("finds the vault from its root and from a subfolder", () => {
    const f = fixture();
    expect(f.lares(f.brain, "build")).toEqual(ran("brain build"));
    expect(f.lares(f.nested, "doctor", "--json")).toEqual(ran("brain doctor --json"));
  });

  test("--vault wins over the current folder and works from outside any vault", () => {
    const f = fixture();
    // The quotes are the ones cmd.exe received for a path with spaces; the launcher passes them on unchanged.
    expect(f.lares(f.nested, "doctor", "--vault", f.work)).toEqual(ran(`work-notes doctor --vault "${f.work}"`));
    expect(f.lares(f.outside, "doctor", "--vault", f.work)).toEqual(ran(`work-notes doctor --vault "${f.work}"`));
    expect(f.lares(f.root, "doctor", "--vault", "work notes")).toEqual(ran('work-notes doctor --vault "work notes"'));
  });

  test("outside a vault it explains itself on stderr, exits 2 and creates no file", () => {
    const f = fixture();
    const result = f.lares(f.outside, "doctor");
    expect(result).toMatchObject({ code: 2, stdout: "" });
    expect(result.stderr).toContain("this folder is not inside a Lares vault");
    // The whole message: an unescaped `<path>` would be read as a redirection.
    expect(result.stderr).toEndWith("cd into your vault, or pass --vault <path>.");
    expect(readdirSync(f.outside)).toEqual([]);
  });

  test("--vault naming a folder that is not a vault is refused, even from inside one", () => {
    const f = fixture();
    const result = f.lares(f.brain, "doctor", "--vault", f.outside);
    expect(result).toMatchObject({ code: 2, stdout: "" });
    expect(result.stderr).toContain("not inside a Lares vault");
    expect(readdirSync(f.outside)).toEqual([]);
  });
});
