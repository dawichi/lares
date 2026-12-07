/**
 * End-to-end test of `lares setup` (LARES-031). Network: it runs `bun install --frozen-lockfile`, so it is
 * not part of `bun run test`. Usage: bun run e2e:setup
 *
 * Isolation (maintainer rule): everything happens under one new temporary directory, deleted at the end.
 * - The release is a throwaway clone of this repository (working tree included), with its `origin` removed
 *   and a local tag. Nothing is pushed or written to this repository.
 * - HOME, the Git config, XDG dirs and the Bun cache point inside the temporary directory, so the real home
 *   directory, ~/.claude and ~/.codex are never read or written.
 */
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const REPO = realpathSync(new URL("../", import.meta.url).pathname);
const TAG = "v0.0.1-e2e";
const root = realpathSync(mkdtempSync(join(tmpdir(), "lares-e2e-")));
const clone = join(root, "clone");
const home = join(root, "home");
const vault = join(home, "brain");
const bin = join(home, ".local/bin");

const bunDir = dirname(process.execPath);
const env: Record<string, string> = {
  HOME: home,
  USERPROFILE: home,
  XDG_CONFIG_HOME: join(home, ".config"),
  XDG_CACHE_HOME: join(home, ".cache"),
  XDG_DATA_HOME: join(home, ".local/share"),
  BUN_INSTALL_CACHE_DIR: join(home, ".bun/install/cache"),
  GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
  GIT_CONFIG_NOSYSTEM: "1",
  PATH: [bin, bunDir, "/usr/local/bin", "/usr/bin", "/bin"].join(":"),
  TMPDIR: tmpdir(),
};

function sh(cmd: string[], cwd: string): { code: number; out: string } {
  const r = Bun.spawnSync(cmd, { cwd, env });
  return { code: r.exitCode, out: `${r.stdout.toString()}${r.stderr.toString()}` };
}
function must(cmd: string[], cwd: string): string {
  const r = sh(cmd, cwd);
  if (r.code !== 0) throw new Error(`${cmd.join(" ")} (exit ${r.code}):\n${r.out}`);
  return r.out;
}
const checks: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  if (!ok) throw new Error(`✗ ${name}${detail ? `\n${detail}` : ""}`);
  checks.push(`✓ ${name}`);
}

try {
  mkdirSync(home, { recursive: true });
  writeFileSync(env["GIT_CONFIG_GLOBAL"] as string, "[user]\n\tname = Lares E2E\n\temail = e2e@example.invalid\n");

  // A throwaway release: clone, overlay the working tree (so uncommitted work is tested), cut a local tag.
  must(["git", "clone", "-q", "--no-hardlinks", REPO, clone], root);
  must(["git", "remote", "remove", "origin"], clone);
  const files = must(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], REPO)
    .split("\0")
    .filter(Boolean);
  for (const file of files)
    if (existsSync(join(REPO, file))) cpSync(join(REPO, file), join(clone, file), { force: true });
  must(["git", "add", "-A"], clone);
  sh(["git", "commit", "-q", "-m", "e2e snapshot"], clone); // may be empty when the tree is clean
  must(["git", "tag", TAG], clone);
  must(["bun", "install", "--frozen-lockfile"], join(clone, "template/.lares/app"));

  const main = join(clone, "template/.lares/app/cli/src/main.ts");
  const args = [
    "--source",
    clone,
    "--name",
    "brain",
    "--timezone",
    "UTC",
    "--modules",
    "media-log",
    "--agents",
    "claude-code,codex",
    "--date",
    "2026-12-07",
  ];
  const result = sh(["bun", main, "setup", "--vault", vault, ...args], root);
  console.log(result.out);
  check("setup exits 0", result.code === 0, result.out);

  const doctor = sh([join(bin, "lares"), "doctor", "--json"], home);
  const report = JSON.parse(doctor.out) as {
    summary: { errors: number };
    safety: { code: string; severity: string }[];
  };
  check("`lares` on PATH runs doctor with no errors", doctor.code === 0 && report.summary.errors === 0, doctor.out);
  check(
    "only FDE/sync warnings remain",
    report.safety.every((f) => f.severity === "warning" && /fde|sync/.test(f.code)),
    doctor.out,
  );
  check("no Git remote", must(["git", "remote"], vault).trim() === "");
  check(
    "one commit, from the tag",
    must(["git", "log", "--format=%s"], vault).trim() === `lares: new vault from ${TAG}`,
  );
  check("clean working tree", must(["git", "status", "--porcelain"], vault).trim() === "");
  check("hooks installed", must(["git", "config", "core.hooksPath"], vault).trim() === ".lares/hooks");
  check("Claude Code adapter", readFileSync(join(vault, ".claude/settings.json"), "utf8").includes(".lares/bin/lares"));
  check("Codex adapter", readFileSync(join(vault, ".codex/hooks.json"), "utf8").includes("hook.sh"));
  check(
    "skills linked for both agents",
    lstatSync(join(vault, ".claude/skills/lares-doctor")).isSymbolicLink() &&
      existsSync(join(vault, ".agents/skills/lares-today/SKILL.md")),
  );
  check(
    "upstream.lock names the tag",
    readFileSync(join(vault, ".lares/upstream.lock"), "utf8").includes(`tag: "${TAG}"`),
  );
  check(
    "lock covers the area AGENTS.md",
    readFileSync(join(vault, ".lares/upstream.lock"), "utf8").includes('"areas/media-log/AGENTS.md"'),
  );
  check(
    "scaffold dates filled",
    readFileSync(join(vault, "areas/media-log/status.md"), "utf8").includes("updated: 2026-12-07"),
  );
  check("router lists the module", readFileSync(join(vault, "AGENTS.md"), "utf8").includes("areas/media-log/"));
  check("`lares today` works", sh([join(bin, "lares"), "today"], home).code === 0);
  check(
    "derived/ is ignored",
    sh([join(bin, "lares"), "build"], home).code === 0 && must(["git", "status", "--porcelain"], vault).trim() === "",
  );

  const bare = join(root, "bare.git");
  must(["git", "init", "-q", "--bare", bare], root);
  check("a push is refused", sh(["git", "push", bare, "HEAD:refs/heads/main"], vault).code !== 0);
  check(
    "a second setup into the same folder is refused",
    sh(["bun", main, "setup", "--vault", vault, ...args], root).code === 2,
  );
  check(
    "setup from a commit that is not a tag is refused",
    (() => {
      must(["git", "commit", "-q", "--allow-empty", "-m", "untagged"], clone);
      return sh(["bun", main, "setup", "--vault", join(home, "other"), ...args], root).code === 2;
    })(),
  );
  console.log(`\n${checks.join("\n")}\nE2E setup: ${checks.length} checks passed.`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
