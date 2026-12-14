/** Self-contained helpers for CLI tests that need a real Git vault in a temporary directory. */
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { isInstalledOrBuilt } from "@lares/core";
import { writeUpstreamLock } from "../src/lock.ts";

// Tests never depend on the host's Git configuration (TEST-003).
// An empty global config without a temporary file (nothing to clean up).
const EMPTY_CONFIG = process.platform === "win32" ? "NUL" : "/dev/null";
export const GIT_ENV: Record<string, string> = {
  GIT_CONFIG_GLOBAL: EMPTY_CONFIG,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Lares Test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "Lares Test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
};
Object.assign(process.env, GIT_ENV);

export function git(dir: string, ...args: string[]): string {
  const result = Bun.spawnSync(["git", "-c", "init.defaultBranch=main", ...args], {
    cwd: dir,
    env: { ...process.env, ...GIT_ENV },
  });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  return result.stdout.toString();
}

export function write(dir: string, path: string, text: string): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

export const HOOK_STUB = "#!/bin/sh\nexit 0\n";

/** A temp vault: `.lares/` present, optionally a Git repository with hooks installed. */
export function tempVault(options: { git?: boolean; hooks?: boolean } = {}): { dir: string; cleanup: () => void } {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "lares-vault-")));
  write(dir, ".lares/manifest.yaml", "lares: 0.0.0\nbun: 0.0.0\nvault:\n  name: test\n  timezone: UTC\nmodules: []\n");
  if (options.git !== false) {
    git(dir, "init", "-q");
    if (options.hooks !== false) {
      for (const hook of ["pre-commit", "pre-push"]) {
        write(dir, `.lares/hooks/${hook}`, HOOK_STUB);
        chmodSync(join(dir, `.lares/hooks/${hook}`), 0o755);
      }
      git(dir, "config", "core.hooksPath", ".lares/hooks");
    }
  }
  // Installed vaults have an upstream.lock (written by /setup).
  writeUpstreamLock(dir, { repository: "local", tag: "v0.0.0-test", commit: "0".repeat(40) }, frameworkFiles(dir));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Every file under .lares/ except vault-local ones and installed dependencies (follows the app symlink). */
export function frameworkFiles(vault: string): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (rel: string) => {
    for (const entry of readdirSync(join(vault, rel), { withFileTypes: true })) {
      const path = `${rel}/${entry.name}`;
      const isDir = entry.isDirectory() || (entry.isSymbolicLink() && statSync(join(vault, path)).isDirectory());
      if (isInstalledOrBuilt(path) || path === ".lares/state") continue;
      if (isDir) walk(path);
      else if (!["/manifest.yaml", "/upstream.lock"].some((s) => path === `.lares${s}`))
        files.set(path, readFileSync(join(vault, path), "utf8"));
    }
  };
  walk(".lares");
  return files;
}

/** The framework folder this test runs from (`template/.lares` upstream, `.lares` in a vault). */
export const LARES_DIR = join(import.meta.dir, "../../..");

/**
 * A complete temp vault: real schemas and hook scripts, `.lares/app` linked to this app, Bun pinned to the
 * running version, hooks installed, one initial commit. Commits in it run the real Git floor.
 */
export function fullVault(): { dir: string; cleanup: () => void } {
  const v = tempVault({ hooks: false });
  for (const name of ["loops", "reminders", "decisions"]) {
    const schema = JSON.parse(readFileSync(join(LARES_DIR, "schemas/registries", `${name}.schema.json`), "utf8")) as {
      required: string[];
    };
    write(
      v.dir,
      `${name}.md`,
      `---\ntype: registry\nschema: ${name}\n---\n| ${schema.required.join(" | ")} |\n|${schema.required.map(() => "---").join("|")}|\n`,
    );
  }
  cpSync(join(LARES_DIR, "schemas"), join(v.dir, ".lares/schemas"), { recursive: true });
  cpSync(join(LARES_DIR, "hooks"), join(v.dir, ".lares/hooks"), { recursive: true });
  cpSync(join(LARES_DIR, "bin"), join(v.dir, ".lares/bin"), { recursive: true });
  cpSync(join(LARES_DIR, "adapters"), join(v.dir, ".lares/adapters"), { recursive: true });
  symlinkSync(join(LARES_DIR, "app"), join(v.dir, ".lares/app"), "dir");
  write(
    v.dir,
    ".lares/manifest.yaml",
    `lares: 0.0.0\nbun: ${Bun.version}\nvault:\n  name: test\n  timezone: UTC\nmodules: []\n`,
  );
  write(v.dir, ".gitignore", ".lares/app\n");
  // As /setup will: lock the installed framework files (their content here is the upstream content).
  writeUpstreamLock(v.dir, { repository: "local", tag: "v0.0.0-test", commit: "0".repeat(40) }, frameworkFiles(v.dir));
  git(v.dir, "config", "core.hooksPath", ".lares/hooks");
  git(v.dir, "add", "-A");
  git(v.dir, "commit", "-q", "-m", "init");
  return v;
}
