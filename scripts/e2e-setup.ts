/**
 * End-to-end test of `lares setup` (LARES-031) and `lares backup` (LARES-032). Network: it runs
 * `bun install --frozen-lockfile`, so it is not part of `bun run test`.
 * Usage: LARES_E2E_RESTIC=<path to a restic binary> bun run e2e:setup
 *
 * Isolation (maintainer rule): everything happens under one new temporary directory, deleted at the end.
 * - The release is a throwaway clone of this repository (working tree included), with its `origin` removed
 *   and a local tag. Nothing is pushed or written to this repository.
 * - HOME, the Git config, XDG dirs and the Bun cache point inside the temporary directory, so the real home
 *   directory, ~/.claude and ~/.codex are never read or written.
 * - Backups (maintainer rule): the Restic repository, its cache and a throwaway password live in the temporary
 *   directory. The password is kept by a test file store (0600, outside the vault), never by the OS credential
 *   store; nothing is scheduled or notified. Other RESTIC_* variables are ignored. A backup counts only after
 *   an independent restore matches the vault byte for byte.
 */
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type BackupDeps, backup } from "../template/.lares/app/cli/src/backup.ts";
import { runProcess } from "../template/.lares/app/cli/src/process.ts";
import { hostPlatform } from "../template/.lares/app/cli/src/safety.ts";
import { fileStore } from "../template/.lares/app/cli/test/fake-backup.ts";
import { BACKUP_STATUS_PATH, isBackupExcluded } from "../template/.lares/app/core/src/index.ts";

const REPO = realpathSync(new URL("../", import.meta.url).pathname);
const RESTIC = process.env["LARES_E2E_RESTIC"];
if (RESTIC === undefined || !existsSync(RESTIC)) {
  console.error("Set LARES_E2E_RESTIC to a Restic binary (the pinned release; see .github/workflows/ci.yml).");
  process.exit(2);
}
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
  RESTIC_CACHE_DIR: join(root, "restic-cache"),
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

/** Files and symlinks of a tree, skipping what backups exclude: path → bytes, link target or mode. */
function snapshotTree(dir: string, rel = "", out = new Map<string, string>()): Map<string, string> {
  for (const name of readdirSync(join(dir, rel))) {
    const path = rel === "" ? name : `${rel}/${name}`;
    if (isBackupExcluded(path)) continue;
    const stat = lstatSync(join(dir, path));
    if (stat.isSymbolicLink()) out.set(path, `link:${readlinkSync(join(dir, path))}`);
    else if (stat.isDirectory()) snapshotTree(dir, path, out);
    else out.set(path, `${stat.mode & 0o100 ? "x" : "-"}:${readFileSync(join(dir, path)).toString("base64")}`);
  }
  return out;
}

/** Every file in the vault as text, excluded paths included (node_modules aside), for the leak check. */
function rawFiles(dir: string, rel = ""): [string, string][] {
  return readdirSync(join(dir, rel)).flatMap((name): [string, string][] => {
    const path = rel === "" ? name : `${rel}/${name}`;
    const stat = lstatSync(join(dir, path));
    if (name === "node_modules" || stat.isSymbolicLink()) return [];
    return stat.isDirectory() ? rawFiles(dir, path) : [[path, readFileSync(join(dir, path), "latin1")]];
  });
}

async function backupPhase(): Promise<void> {
  const password = `e2e-${crypto.randomUUID()}`;
  const repo = join(root, "restic-repo");
  const outputs: string[] = [];
  const notifications: string[] = [];
  const deps: BackupDeps = {
    run: runProcess,
    restic: RESTIC as string,
    store: fileStore(join(root, "secrets")),
    notify: async (_t, message) => {
      notifications.push(message);
    },
    now: () => Date.now(),
    makeTempDir: () => mkdtempSync(join(root, "restore-")),
    // Decoys: a Restic setup elsewhere on the machine must never be used.
    env: { ...env, RESTIC_PASSWORD: "decoy-password", RESTIC_REPOSITORY: join(root, "decoy-repo") },
    readPassword: async () => password,
    platform: hostPlatform(),
    home,
    pathDirs: [bunDir],
  };
  const lares = async (sub: string, extra: Record<string, unknown> = {}) => {
    const r = await backup(vault, { sub, ...extra }, deps, vault);
    outputs.push(r.out);
    return r;
  };
  const doctorBackup = () => {
    const r = sh([join(bin, "lares"), "doctor", "--only", "backup", "--json"], home);
    outputs.push(r.out);
    const codes = (JSON.parse(r.out) as { backup: { code: string; severity: string }[] }).backup.map(
      (f) => `${f.severity}:${f.code}`,
    );
    return { code: r.code, codes };
  };

  check(
    "backup: doctor warns that no target is configured",
    doctorBackup().codes.join() === "warning:backup.unconfigured",
  );
  const init = await lares("init", { target: "local", repository: repo });
  check("backup: init creates the repository", init.code === 0 && existsSync(join(repo, "config")), init.out);
  check("backup: doctor reports the missing backup", doctorBackup().codes.join() === "error:backup.missing");

  const run = await lares("run");
  check(
    "backup: run backs up and verifies a test restore",
    run.code === 0 && run.out.includes("test restore matches"),
    run.out,
  );

  // Independent of `lares backup`: restore the latest snapshot with Restic and compare byte for byte.
  const restored = join(root, "independent-restore");
  const restore = Bun.spawnSync([RESTIC as string, "-r", repo, "restore", "latest", "--target", restored], {
    env: { ...env, RESTIC_PASSWORD_COMMAND: deps.store.passwordCommand("lares/brain/local") },
  });
  check("backup: independent restore succeeds", restore.exitCode === 0, restore.stderr.toString());
  const source = snapshotTree(vault);
  const copy = snapshotTree(restored);
  const differ = [...new Set([...source.keys(), ...copy.keys()])].filter((p) => source.get(p) !== copy.get(p));
  check(
    `backup: the restore matches the vault byte for byte (${source.size} files, .git included)`,
    differ.length === 0 && source.size > 50 && source.has(".git/HEAD"),
    differ.slice(0, 10).join("\n"),
  );
  check(
    "backup: excluded paths are not in the backup",
    !existsSync(join(restored, ".lares/state")) &&
      !existsSync(join(restored, ".lares/app/node_modules")) &&
      !existsSync(join(restored, "derived")),
  );
  rmSync(restored, { recursive: true, force: true });

  check("backup: doctor is clean after a verified backup", doctorBackup().codes.length === 0);
  must(["git", "add", ".lares/manifest.yaml"], vault);
  must(["git", "commit", "-q", "-m", "backup: add the local target"], vault);
  check(
    "backup: the target commits through the Git hooks",
    must(["git", "status", "--porcelain"], vault).trim() === "",
  );

  const statusPath = join(vault, BACKUP_STATUS_PATH);
  const status = readFileSync(statusPath, "utf8");
  const old = new Date(Date.now() - 20 * 86_400_000).toISOString();
  writeFileSync(statusPath, status.replace(/"lastSuccess": "[^"]+"/, `"lastSuccess": "${old}"`));
  const stale = doctorBackup();
  check("backup: doctor fails on a 20-day-old backup", stale.code === 1 && stale.codes.includes("error:backup.stale"));
  writeFileSync(statusPath, status);

  const schedule = await lares("schedule");
  const written = schedule.out
    .split("\n")
    .filter((l) => l.startsWith(`  ${home}`))
    .map((l) => l.trim());
  check(
    "backup: the schedule is written under the temporary HOME and not activated",
    schedule.code === 0 && written.length > 0 && written.every((p) => readFileSync(p, "utf8").includes("backup")),
    schedule.out,
  );

  const leaks = [...rawFiles(vault), ...outputs.map((o, i) => [`output ${i}`, o] as const)].filter(([, value]) =>
    value.includes(password),
  );
  check(
    "backup: the password is in no vault file (status and .git included) and no output",
    leaks.length === 0 && rawFiles(vault).some(([p]) => p === BACKUP_STATUS_PATH),
    leaks.map(([p]) => p).join(),
  );
  check("backup: no notification on success", notifications.length === 0);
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
  await backupPhase();
  console.log(`\n${checks.join("\n")}\nE2E setup and backup: ${checks.length} checks passed.`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
