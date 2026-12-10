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
import { fileURLToPath } from "node:url";
import { type BackupDeps, backup } from "../template/.lares/app/cli/src/backup.ts";
import { runProcess } from "../template/.lares/app/cli/src/process.ts";
import { hostPlatform } from "../template/.lares/app/cli/src/safety.ts";
import { fileStore } from "../template/.lares/app/cli/test/fake-backup.ts";
import { BACKUP_STATUS_PATH, isBackupExcluded } from "../template/.lares/app/core/src/index.ts";

const REPO = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const RESTIC = process.env["LARES_E2E_RESTIC"];
if (RESTIC === undefined || !existsSync(RESTIC)) {
  console.error("Set LARES_E2E_RESTIC to a Restic binary (the pinned release; see .github/workflows/ci.yml).");
  process.exit(2);
}
const TAG = "v0.0.1-e2e";
const NEXT = "v0.0.2-e2e";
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
    confirmTyped: async () => false,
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
  for (const file of files) {
    if (!existsSync(join(REPO, file))) continue;
    mkdirSync(dirname(join(clone, file)), { recursive: true });
    cpSync(join(REPO, file), join(clone, file), { force: true });
  }
  const key = join(root, "release-key");
  const signers = join(root, "allowed-signers");
  must(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", key], root);
  writeFileSync(signers, `release@example.invalid ${readFileSync(`${key}.pub`, "utf8")}`);
  const tag = (name: string) =>
    must(["git", "-c", "gpg.format=ssh", "-c", `user.signingkey=${key}`, "tag", "-s", "-m", name, name], clone);
  mkdirSync(join(clone, "migrations"), { recursive: true });
  writeFileSync(join(clone, "migrations", `${TAG}.md`), "# Test release\n\nVerify with lares doctor.\n");
  must(["git", "add", "-A"], clone);
  sh(["git", "commit", "-q", "-m", "e2e snapshot"], clone); // may be empty when the tree is clean
  tag(TAG);
  must(["bun", "install", "--frozen-lockfile"], join(clone, "template/.lares/app"));

  const main = join(clone, "template/.lares/app/cli/src/main.ts");
  const args = [
    "--signers",
    signers,
    "--source",
    clone,
    "--name",
    "brain",
    "--timezone",
    "UTC",
    "--use",
    "freelance",
    "--language",
    "es",
    "--modules",
    "media-log",
    "--agents",
    "claude-code,codex",
    "--date",
    "2026-12-07",
  ];
  const setupDriver = join(clone, "template/.lares/app/e2e-driver.ts");
  writeFileSync(
    setupDriver,
    `import { parseSetupArgs, setup } from "./cli/src/setup.ts";
const args = parseSetupArgs(Bun.argv.slice(2));
if ("error" in args) throw new Error(args.error);
const result = await setup({
  ...args,
  confirm: async (plan) => plan.sensitive,
  confirmTyped: async (_message, phrase) => process.env["E2E_TYPED"] === phrase,
});
console.log(result.out);
process.exit(result.code);
`,
  );
  check("setup cannot be approved from a pipe", sh(["bun", main, "setup", "--vault", vault, ...args], root).code === 2);
  const noBackup = join(home, "no-backup");
  const untyped = sh(["bun", setupDriver, "--vault", noBackup, ...args, "--backup", "none"], root);
  check(
    "setup with no backup needs the typed confirmation, and writes nothing without it",
    untyped.code === 2 && !existsSync(noBackup),
    untyped.out,
  );
  const result = sh(["bun", setupDriver, "--vault", vault, ...args, "--backup", "local"], root);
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
  const router = readFileSync(join(vault, "AGENTS.md"), "utf8");
  check("router lists the module", router.includes("areas/media-log/"));
  check(
    "router adapts to the use and language (ADR 0020)",
    router.includes("freelance use") &&
      router.includes("Spanish (es)") &&
      router.includes("`areas/clients/`") &&
      !router.includes("{{"),
    router,
  );
  const manifestText = readFileSync(join(vault, ".lares/manifest.yaml"), "utf8");
  check(
    "manifest records the use, the language and the backup choice",
    /use: freelance/.test(manifestText) && /language: es/.test(manifestText) && /mode: local/.test(manifestText),
    manifestText,
  );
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

  const customized = ".lares/app/cli/src/today.ts";
  const customFile = join(vault, customized);
  const appSource = join(clone, "template", customized);
  writeFileSync(customFile, `${readFileSync(customFile, "utf8")}\n// Local customization.\n`);
  writeFileSync(
    join(vault, ".lares/app/CUSTOM.md"),
    "# Custom features\n\n## Local behavior\n\n- `.lares/app/cli/src/today.ts`\n",
  );
  must(["git", "add", "--", customized, ".lares/app/CUSTOM.md"], vault);
  must(["git", "commit", "-qm", "Customize the demo app"], vault);
  const before = must(["git", "rev-parse", "HEAD"], vault);
  const proposal = (sub: string, extra: string[] = []) =>
    sh([join(bin, "lares"), "propose", sub, "--path", customized, "--source", clone, ...extra], vault);
  const draft = proposal("plan");
  const proposalDigest = /Proposal digest: ([a-f0-9]{64})/.exec(draft.out)?.[1] ?? "";
  check(
    "proposal uses the authenticated release as an app-code patch base",
    draft.code === 0 && draft.out.includes("+// Local customization."),
    draft.out,
  );
  const saved = proposal("write", ["--approve", proposalDigest]);
  const patch = join(vault, ".lares/state/proposals", proposalDigest, "change.patch");
  check(
    "the local export applies to the upstream checkout",
    saved.code === 0 && sh(["git", "apply", "--check", patch], clone).code === 0,
    saved.out,
  );
  writeFileSync(appSource, `// Upstream release change.\n${readFileSync(appSource, "utf8")}`);
  writeFileSync(join(clone, "migrations", `${NEXT}.md`), "# Next test release\n\nVerify with lares doctor.\n");
  must(["git", "add", "--", `template/${customized}`, `migrations/${NEXT}.md`], clone);
  must(["git", "commit", "-qm", "Advance the test release"], clone);
  tag(NEXT);
  writeFileSync(
    setupDriver,
    `import { evolve, parseEvolution } from "./cli/src/evolution.ts";
import { runProcess } from "./cli/src/process.ts";
const operation = Bun.argv[2] === "reset-app" ? "reset-app" : "upgrade";
const result = await evolve(parseEvolution(operation, Bun.argv.slice(3), process.cwd()), {
  // Desktop builds run separately on hosts with Tauri prerequisites.
  build: async () => {},
  confirm: async () => true,
  run: (cmd, opts) => process.env.LARES_TEST_STOP === "1" && cmd.includes("doctor")
    ? Promise.resolve({ code: 1, stdout: "", stderr: "" }) : runProcess(cmd, opts),
});
console.log(result.out);
process.exit(result.code);
`,
  );
  const evolution = (argv: string[]) => sh(["bun", setupDriver, ...argv, "--source", clone, "--vault", vault], clone);
  const plan = evolution(["upgrade", "plan", "--tag", NEXT]);
  check(
    "upgrade plans a signed release and includes its migration guide",
    plan.code === 0 && plan.out.includes(`migrations/${NEXT}.md`),
    plan.out,
  );
  check(
    "upgrade planning leaves HEAD clean",
    must(["git", "rev-parse", "HEAD"], vault) === before && must(["git", "status", "--porcelain"], vault) === "",
  );
  const stale = evolution(["upgrade", "apply", "--tag", NEXT, "--approve", `ordinary:${"0".repeat(64)}`]);
  check(
    "upgrade refuses an unreviewed digest",
    stale.code !== 0 && must(["git", "rev-parse", "HEAD"], vault) === before,
    stale.out,
  );
  const digest = (summary: string) => /Plan digest: ([a-f0-9]{64})/.exec(summary)?.[1] ?? "";
  // Alternate tags in this throwaway clone exercise stops before any vault write.
  const unsigned = "v0.0.3-unsigned";
  must(["git", "tag", unsigned], clone);
  check("upgrade rejects an unsigned target", evolution(["upgrade", "plan", "--tag", unsigned]).code !== 0);
  const collidingFile = ".lares/schemas/datasets/local.resource.json";
  const demo = readFileSync(join(REPO, "demo-vault/.lares/schemas/datasets/events.resource.json"), "utf8");
  const localSchema = JSON.parse(demo) as { name: string };
  localSchema.name = "local";
  writeFileSync(join(vault, collidingFile), JSON.stringify(localSchema));
  must(["git", "add", "--", collidingFile], vault);
  must(["git", "commit", "-qm", "Add a vault-owned schema"], vault);
  const alternate = "v0.0.3-collision";
  writeFileSync(join(clone, "template", collidingFile), JSON.stringify(localSchema));
  writeFileSync(
    join(clone, "migrations", `${alternate}.md`),
    "# Reserve a core dataset\n\nRename the local dataset first.\n",
  );
  must(["git", "add", "--", `template/${collidingFile}`, `migrations/${alternate}.md`], clone);
  must(["git", "commit", "-qm", "Reserve a dataset name"], clone);
  tag(alternate);
  const collisionHead = must(["git", "rev-parse", "HEAD"], vault);
  const collision = evolution(["upgrade", "plan", "--tag", alternate]);
  check(
    "a new reserved name stops and shows the release guide",
    collision.code !== 0 &&
      collision.out.includes("new core reserved name") &&
      collision.out.includes("Rename the local dataset first.") &&
      must(["git", "rev-parse", "HEAD"], vault) === collisionHead,
    collision.out,
  );
  const conflicted = "v0.0.4-conflict";
  const baseline = must(["git", "show", `${TAG}:template/${customized}`], clone);
  writeFileSync(appSource, `${baseline}\n// Overlapping upstream change.\n`);
  writeFileSync(join(clone, "migrations", `${conflicted}.md`), "# Conflict test\n");
  must(["git", "add", "--", `template/${customized}`, `migrations/${conflicted}.md`], clone);
  must(["git", "commit", "-qm", "Change customized file at the same location"], clone);
  tag(conflicted);
  const conflict = evolution(["upgrade", "plan", "--tag", conflicted]);
  check(
    "overlapping edits stop before changing the vault",
    conflict.code !== 0 &&
      conflict.out.includes("overlapping edits") &&
      must(["git", "status", "--porcelain"], vault) === "",
    conflict.out,
  );
  // A distinct branch of our test release changes an active hook without adopting the collision.
  must(["git", "checkout", "--detach", NEXT], clone);
  const sensitive = "v0.0.5-sensitive";
  const dependency = join(clone, "template/.lares/app/bun.lock");
  writeFileSync(dependency, `${readFileSync(dependency, "utf8")}\n`);
  writeFileSync(join(clone, "migrations", `${sensitive}.md`), "# Security-relevant changes\n");
  must(["git", "add", "--", "template/.lares/app/bun.lock", `migrations/${sensitive}.md`], clone);
  must(["git", "commit", "-qm", "Exercise terminal approval for lockfile changes"], clone);
  tag(sensitive);
  const important = evolution(["upgrade", "plan", "--tag", sensitive]);
  const attempt = evolution(["upgrade", "apply", "--tag", sensitive, "--approve", `ordinary:${digest(important.out)}`]);
  check(
    "the CLI refuses argv approval for security-relevant changes",
    important.out.includes("Dependencies and toolchains") &&
      attempt.code !== 0 &&
      attempt.out.includes("in your own terminal"),
    attempt.out,
  );
  const refreshed = evolution(["upgrade", "plan", "--tag", NEXT]);
  env["LARES_TEST_STOP"] = "1";
  const interrupted = evolution(["upgrade", "apply", "--tag", NEXT, "--approve", `ordinary:${digest(refreshed.out)}`]);
  delete env["LARES_TEST_STOP"];
  check(
    "a failed post-write check rolls back files and the index",
    interrupted.code !== 0 &&
      must(["git", "rev-parse", "HEAD"], vault) === collisionHead &&
      must(["git", "status", "--porcelain"], vault) === "" &&
      !existsSync(join(vault, ".git/lares-evolution")),
    interrupted.out,
  );
  const upgraded = evolution(["upgrade", "apply", "--tag", NEXT, "--approve", `ordinary:${digest(refreshed.out)}`]);
  check("upgrade commits through the Git floor", upgraded.code === 0, upgraded.out);
  const merged = readFileSync(customFile, "utf8");
  check(
    "upgrade preserves the local customization and accepts unrelated upstream edits",
    merged.includes("Local customization") && merged.includes("Upstream release change"),
  );
  const reset = evolution(["reset-app", "plan", "--feature", "Local behavior"]);
  const resetApplied = evolution([
    "reset-app",
    "apply",
    "--feature",
    "Local behavior",
    "--approve",
    `ordinary:${digest(reset.out)}`,
  ]);
  check(
    "reset restores the selected feature from the locked tag",
    resetApplied.code === 0 && !readFileSync(customFile, "utf8").includes("Local customization"),
    resetApplied.out,
  );
  check(
    "upgrade and reset leave the vault with no remote or unstaged files",
    must(["git", "remote"], vault) === "" && must(["git", "status", "--porcelain"], vault) === "",
  );
  const successor = join(root, "next-release-key");
  must(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", successor], root);
  const rotateTag = "v0.0.6-rotation";
  mkdirSync(join(clone, "release"));
  writeFileSync(
    join(clone, "release/allowed-signers"),
    `next@example.invalid ${readFileSync(`${successor}.pub`, "utf8")}`,
  );
  writeFileSync(join(clone, "migrations", `${rotateTag}.md`), "# Release signer rotation\n");
  must(["git", "add", "--", "release/allowed-signers", `migrations/${rotateTag}.md`], clone);
  must(["git", "commit", "-qm", "Authorize a new test release signer"], clone);
  tag(rotateTag);
  const untrustedTag = "v0.0.7-next-signer";
  writeFileSync(join(clone, "migrations", `${untrustedTag}.md`), "# First release by the new signer\n");
  must(["git", "add", "--", `migrations/${untrustedTag}.md`], clone);
  must(["git", "commit", "-qm", "Prepare the new signer's release"], clone);
  must(
    [
      "git",
      "-c",
      "gpg.format=ssh",
      "-c",
      `user.signingkey=${successor}`,
      "tag",
      "-s",
      "-m",
      untrustedTag,
      untrustedTag,
    ],
    clone,
  );
  check("a signer cannot authorize itself", evolution(["upgrade", "plan", "--tag", untrustedTag]).code !== 0);
  const rotate = evolution(["upgrade", "apply", "--tag", rotateTag, "--terminal"]);
  check(
    "a currently allowed signer can rotate the pin after terminal confirmation",
    rotate.code === 0 &&
      readFileSync(join(vault, ".lares/upstream-signers"), "utf8").startsWith("next@example.invalid"),
    rotate.out,
  );
  check(
    "the rotated signing key verifies the next release",
    evolution(["upgrade", "plan", "--tag", untrustedTag]).code === 0,
  );
  console.log(`\n${checks.join("\n")}\nE2E setup, backup and evolution: ${checks.length} checks passed.`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
