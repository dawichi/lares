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
 * - The agents-only journey (`--ui none`) has its own HOME and an empty package cache: e2e-setup-agents-only.ts.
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
import { commandTimer } from "./command-timing.ts";
import { agentsOnlyPhase, dashboardPackages, storedPackages } from "./e2e-setup-agents-only.ts";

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

/** Prints each command's duration as it finishes (names only, never its options or output). */
const timer = commandTimer();
function spawnTimed(cmd: string[], cwd: string, environment: Record<string, string>) {
  return timer.sync(
    cmd,
    () => Bun.spawnSync(cmd, { cwd, env: environment }),
    (r) => r.exitCode,
  );
}
function sh(cmd: string[], cwd: string): { code: number; out: string } {
  const r = spawnTimed(cmd, cwd, env);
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
    run: (cmd, options) =>
      timer.async(
        cmd,
        () => runProcess(cmd, options),
        (r) => r?.code ?? null,
      ),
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
    const r = sh([join(bin, "lares"), "doctor", "--only", "backup", "--json"], vault);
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

  // Independent of `lares backup`: restore the latest snapshot with Restic and compare byte for byte. The password
  // is read from the account docs/operations/backup.md documents: `lares/<vault>/<target>/<hash>`, where the hash
  // is the first 32 hex digits (128 bits) of the SHA-256 of the repository address as manifest.yaml lists it.
  // Derived here from the address given to `init` (an absolute, real path), not by calling the product's code.
  const account = `lares/brain/local/${new Bun.CryptoHasher("sha256").update(repo).digest("hex").slice(0, 32)}`;
  check(
    "backup: the manifest lists the repository address the account is derived from",
    readFileSync(join(vault, ".lares/manifest.yaml"), "utf8").includes(repo),
  );
  const restored = join(root, "independent-restore");
  const restore = spawnTimed([RESTIC as string, "-r", repo, "restore", "latest", "--target", restored], root, {
    ...env,
    RESTIC_PASSWORD_COMMAND: deps.store.passwordCommand(account),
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

  // Recovery on a new machine, exactly as docs/operations/backup.md ("Recovery") describes: a new HOME, an empty
  // credential store, and the password from the owner's paper copy. First a backup of the committed vault.
  const latest = await lares("check");
  check("backup: check backs up the committed vault and verifies it", latest.code === 0, latest.out);
  const machine = join(root, "new-machine");
  const recovered = join(machine, "brain");
  const paper = join(root, "paper-password");
  writeFileSync(paper, password, { mode: 0o600 });
  const machineEnv = {
    ...env,
    HOME: machine,
    USERPROFILE: machine,
    XDG_CONFIG_HOME: join(machine, ".config"),
    XDG_CACHE_HOME: join(machine, ".cache"),
    XDG_DATA_HOME: join(machine, ".local/share"),
    GIT_CONFIG_GLOBAL: join(machine, ".gitconfig"),
  };
  mkdirSync(machine, { recursive: true });
  writeFileSync(machineEnv.GIT_CONFIG_GLOBAL, "[user]\n\tname = Lares E2E\n\temail = e2e@example.invalid\n");
  const onMachine = (cmd: string[], cwd: string, extra: Record<string, string> = {}) => {
    const r = spawnTimed(cmd, cwd, { ...machineEnv, ...extra });
    return { code: r.exitCode, out: `${r.stdout.toString()}${r.stderr.toString()}` };
  };
  const step2 = onMachine([RESTIC as string, "-r", repo, "restore", "latest", "--target", recovered], machine, {
    RESTIC_PASSWORD_FILE: paper,
  });
  check("recovery: restic restores the latest snapshot with the paper password", step2.code === 0, step2.out);
  const step3 = onMachine(["bun", "install", "--frozen-lockfile"], join(recovered, ".lares/app"));
  check("recovery: bun install --frozen-lockfile in .lares/app", step3.code === 0, step3.out);
  const shim = join(recovered, ".lares/bin/lares");
  const step4 = onMachine([shim, "hooks", "install"], recovered);
  check("recovery: lares hooks install", step4.code === 0, step4.out);
  const machineDeps: BackupDeps = {
    ...deps,
    store: fileStore(join(machine, "secrets")),
    env: { ...deps.env, HOME: machine },
    home: machine,
    makeTempDir: () => mkdtempSync(join(machine, "restore-")),
    readPassword: async () => readFileSync(paper, "utf8"),
  };
  const before = onMachine([shim, "doctor", "--only", "backup", "--json"], recovered);
  check(
    "recovery: the restored vault starts with no verified backup on this machine",
    before.out.includes("backup.missing"),
    before.out,
  );
  const step5 = await backup(recovered, { sub: "init", target: "local" }, machineDeps, recovered);
  check(
    "recovery: lares backup init <target> reconnects the restored target and stores its password",
    step5.code === 0 && step5.out.includes('Reconnected the "local" backup target'),
    step5.out,
  );
  const step6 = await backup(recovered, { sub: "check" }, machineDeps, recovered);
  check("recovery: lares backup check backs up and verifies a test restore", step6.code === 0, step6.out);
  const step7 = onMachine([shim, "doctor", "--json"], recovered);
  const changes = onMachine(["git", "status", "--porcelain"], recovered).out.trim();
  check(
    "recovery: lares doctor reports no errors, and the restored vault has no changes",
    step7.code === 0 &&
      (JSON.parse(step7.out) as { summary: { errors: number } }).summary.errors === 0 &&
      changes === "",
    `${step7.out}\n${changes}`,
  );
  const step8 = await backup(recovered, { sub: "schedule" }, machineDeps, recovered);
  check(
    "recovery: lares backup schedule writes the job under the new HOME, for the restored vault",
    step8.code === 0 && step8.out.includes(machine),
    step8.out,
  );
}

try {
  mkdirSync(home, { recursive: true });
  writeFileSync(env["GIT_CONFIG_GLOBAL"] as string, "[user]\n\tname = Lares E2E\n\temail = e2e@example.invalid\n");

  // A throwaway release: clone, overlay the working tree (so uncommitted work is tested), cut a local tag.
  // --no-tags: release tags in this checkout (a published v0.4.6) never reach the throwaway release.
  must(["git", "clone", "-q", "--no-hardlinks", "--no-tags", REPO, clone], root);
  must(["git", "remote", "remove", "origin"], clone);
  const files = must(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], REPO)
    .split("\0")
    .filter(Boolean);
  for (const file of files) {
    if (!existsSync(join(REPO, file))) continue;
    mkdirSync(dirname(join(clone, file)), { recursive: true });
    cpSync(join(REPO, file), join(clone, file), { force: true });
  }
  // Releases are annotated tags, not signed (ADR 0021). Test tags exist only in this throwaway clone.
  const tag = (name: string) => must(["git", "tag", "-a", "-m", name, name], clone);
  mkdirSync(join(clone, "migrations"), { recursive: true });
  writeFileSync(join(clone, "migrations", `${TAG}.md`), "# Test release\n\nVerify with lares doctor.\n");
  must(["git", "add", "-A"], clone);
  sh(["git", "commit", "-q", "-m", "e2e snapshot"], clone); // may be empty when the tree is clean
  tag(TAG);
  // The commit the owner's agent reviewed before setup; setup installs that commit only.
  const reviewed = must(["git", "rev-parse", "HEAD"], clone).trim();
  agentsOnlyPhase({ root, release: clone, tag: TAG, check, timer });
  must(["bun", "install", "--frozen-lockfile"], join(clone, "template/.lares/app"));

  const main = join(clone, "template/.lares/app/cli/src/main.ts");
  const args = [
    "--commit",
    reviewed,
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
  const withChoices = (choices: Record<string, string>) =>
    args.map((value, i) => (i % 2 === 1 ? (choices[args[i - 1] ?? ""] ?? value) : value));
  const setupDriver = join(clone, "template/.lares/app/e2e-driver.ts");
  writeFileSync(
    setupDriver,
    `import { parseSetupArgs, setup } from "./cli/src/setup.ts";
import { runProcess } from "./cli/src/process.ts";
const args = parseSetupArgs(Bun.argv.slice(2));
if ("error" in args) throw new Error(args.error);
const result = await setup({
  ...args,
  // E2E_SLOW_INSTALL: bun install takes longer than the 5-second probe timeout, as on a slow network.
  run: async (cmd, options) =>
    process.env["E2E_SLOW_INSTALL"] === "1" && cmd[0] === "bun" && cmd[1] === "install"
      ? runProcess(["sh", "-c", "sleep 6; exec bun install --frozen-lockfile"], options)
      : runProcess(cmd, options),
  // The confirmation fits one screen (N1); the full inventory is behind --list-files.
  confirm: async (plan) => plan.sensitive && plan.summary.split("\\n").length <= 24 && plan.summary.length < 2500,
  confirmTyped: async (_message, phrase) => process.env["E2E_TYPED"] === phrase,
});
console.log(result.out);
process.exit(result.code);
`,
  );
  check(
    "setup without explicit approval refuses a pipe",
    sh(["bun", main, "setup", "--vault", vault, ...args], root).code === 2,
  );
  const unreviewed = join(home, "unreviewed");
  const otherCommit = sh(
    ["bun", setupDriver, "--vault", unreviewed, ...withChoices({ "--commit": "0".repeat(40) })],
    root,
  );
  check(
    "setup refuses a release commit other than the reviewed one, and writes nothing",
    otherCommit.code === 2 && otherCommit.out.includes("not at the reviewed commit") && !existsSync(unreviewed),
    otherCommit.out,
  );
  const noBackup = join(home, "no-backup");
  const untyped = sh(["bun", setupDriver, "--vault", noBackup, ...args, "--backup", "none"], root);
  check(
    "setup with no backup needs the typed confirmation, and writes nothing without it",
    untyped.code === 2 && !existsSync(noBackup),
    untyped.out,
  );
  env["E2E_SLOW_INSTALL"] = "1";
  const result = sh(["bun", setupDriver, "--vault", vault, ...args, "--backup", "local"], root);
  delete env["E2E_SLOW_INSTALL"];
  console.log(result.out);
  check(
    "setup exits 0 after a one-screen confirmation, when the package install takes longer than the 5-second probe timeout",
    result.code === 0,
    result.out,
  );
  const listed = sh(["bun", setupDriver, "--vault", join(home, "listed"), ...args, "--list-files"], root);
  check(
    "setup --list-files prints the full inventory and writes nothing",
    listed.code === 0 &&
      listed.out.includes("add .lares/app/cli/src/setup.ts") &&
      listed.out.split("\n").length > 100 &&
      !existsSync(join(home, "listed")),
    listed.out.slice(-500),
  );
  // The release candidate: its own clone, tagged v0.7.0, with the repository's migration guide (nothing
  // generated), so a tag on main installs as is.
  const asIsClone = join(root, "release-as-is");
  must(["git", "clone", "-q", "--no-hardlinks", "--no-tags", clone, asIsClone], root);
  must(["git", "remote", "remove", "origin"], asIsClone);
  must(["git", "tag", "-a", "-m", "v0.7.0", "v0.7.0"], asIsClone);
  const realGuide = readFileSync(join(REPO, "migrations/v0.7.0.md"), "utf8");
  // Exercise the shipped CLI without an injected confirmer or interactive stdin.
  const destination = join(home, "as-is");
  must(["bun", "install", "--frozen-lockfile"], join(asIsClone, "template/.lares/app"));
  const assisted = [
    "bun",
    join(asIsClone, "template/.lares/app/cli/src/main.ts"),
    "setup",
    "--vault",
    destination,
    "--app-name",
    "Field Notes",
    "--backup",
    "external",
    ...withChoices({ "--source": asIsClone, "--modules": "media-log,finance-ledger" }),
  ];
  const preview = sh([...assisted, "--plan"], root);
  const approval = /Plan digest: ([a-f0-9]{64})/.exec(preview.out)?.[1];
  check(
    "setup preview is read-only and names external effects",
    preview.code === 0 &&
      approval !== undefined &&
      preview.out.includes("Outside the vault") &&
      !existsSync(destination),
    preview.out,
  );
  for (const [from, to] of [
    [destination, join(home, "other")],
    ["Field Notes", "Other Label"],
    ["external", "local"],
    ["external", "none"],
    ["es", "en"],
  ] as const) {
    const changed = sh([...assisted.map((a) => (a === from ? to : a)), "--approve", `setup:${approval}`], root);
    check(
      `setup refuses altered ${from} before writes`,
      changed.code === 2 &&
        !existsSync(destination) &&
        !existsSync(join(home, "other")) &&
        changed.out.includes(from === "external" && to === "none" ? "requires a local" : "plan changed"),
      changed.out,
    );
  }
  const asIs = sh([...assisted, "--approve", `setup:${approval}`], root);
  check(
    "setup installs the real v0.7.0 tag with the repository's own migrations/v0.7.0.md",
    asIs.code === 0 &&
      readFileSync(join(asIsClone, "migrations/v0.7.0.md"), "utf8") === realGuide &&
      readFileSync(join(home, "as-is/.lares/upstream.lock"), "utf8").includes('tag: "v0.7.0"'),
    asIs.out.slice(-500),
  );

  const candidate = (...args: string[]) => must([join(destination, ".lares/bin/lares"), ...args], destination);
  const externalReport = JSON.parse(candidate("doctor", "--only", "backup", "--json"));
  check(
    "owner-managed backup requires no Restic and adds no warnings",
    externalReport.summary.warnings === 0 && externalReport.backup[0]?.code === "backup.external",
  );
  const studio = join(destination, "workspaces/studio");
  mkdirSync(studio, { recursive: true });
  writeFileSync(join(studio, "project.md"), "---\ntype: unsupported\n---\nOutside the vault.");
  candidate("workspace", "add", "workspaces/studio");
  check(
    "registered work stays outside the vault",
    candidate("workspace", "list").includes("studio") &&
      !candidate("context", "unsupported").includes("project.md") &&
      must(["git", "status", "--porcelain"], destination).trim() === "",
  );
  candidate("doctor");
  check(
    "adoption skill reaches both agents",
    [".agents", ".claude"].every((p) => existsSync(join(destination, p, "skills/adopt/SKILL.md"))),
  );
  check(
    "owner label stays separate from the vault id",
    readFileSync(join(destination, ".lares/manifest.yaml"), "utf8").includes("Field Notes") &&
      candidate("--version").trim() === "0.7.0",
  );
  check(
    "personalization skills reach both agents",
    [".agents", ".claude"].every((p) =>
      ["personalize", "evolve"].every((name) => existsSync(join(destination, p, "skills", name, "SKILL.md"))),
    ),
  );
  const uiDraft = join(destination, "custom/ui");
  mkdirSync(uiDraft, { recursive: true });
  writeFileSync(join(uiDraft, "Surface.tsx"), "export function Surface(){return <main>Field Notes</main>}\n");
  writeFileSync(join(uiDraft, "surface.css"), "main { color: navy; }\n");
  const planUi = candidate("ui", "plan");
  const approvalUi = /Plan digest: ([a-f0-9]{64})/.exec(planUi)?.[1];
  check(
    "planning leaves the framework untouched",
    Boolean(approvalUi) && must(["git", "status", "--porcelain", "--", ".lares/app"], destination).trim() === "",
  );
  candidate("ui", "apply", "--approve", `ordinary:${approvalUi}`);
  must(["bun", "run", "build"], join(destination, ".lares/app/desktop/ui"));
  must(["git", "add", "--", "custom/ui", ".lares/app/desktop/ui/src/personal", ".lares/app/CUSTOM.md"], destination);
  must(["git", "commit", "-qm", "Personal dashboard"], destination);
  check(
    "a replaced dashboard builds and leaves memory and upstream intact",
    JSON.parse(candidate("doctor", "--json")).summary.errors === 0 &&
      candidate("today", "--json").length > 0 &&
      readFileSync(join(destination, ".lares/upstream.lock"), "utf8").includes('tag: "v0.7.0"'),
  );
  const doctor = sh([join(bin, "lares"), "doctor", "--json"], vault);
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
  // Positive control for the agents-only package checks: the same detector sees them after a full install.
  const fullApp = join(vault, ".lares/app");
  const fullInstall = storedPackages(fullApp);
  check(
    "a full install does hold the dashboard packages",
    dashboardPackages(fullApp).every((n) => fullInstall.includes(n)),
    fullInstall.join(),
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
    "upstream.lock names the tag and the reviewed commit",
    readFileSync(join(vault, ".lares/upstream.lock"), "utf8").includes(`tag: "${TAG}"`) &&
      readFileSync(join(vault, ".lares/upstream.lock"), "utf8").includes(reviewed),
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
  check("`lares today` works", sh([join(bin, "lares"), "today"], vault).code === 0);
  check(
    "derived/ is ignored",
    sh([join(bin, "lares"), "build"], vault).code === 0 && must(["git", "status", "--porcelain"], vault).trim() === "",
  );

  // Two vaults, one `lares` on PATH: it acts on the vault of the current folder, never on the first vault.
  const second = join(home, "work-notes");
  const secondSetup = sh(
    // A vault name YAML would read as a number: the manifest must still say it is a string (S10).
    ["bun", setupDriver, "--vault", second, ...withChoices({ "--name": "2026", "--use": "work", "--modules": "" })],
    root,
  );
  check(
    "a second vault, named 2026, sets up next to the first with a valid manifest",
    secondSetup.code === 0 && readFileSync(join(second, ".lares/manifest.yaml"), "utf8").includes('name: "2026"'),
    secondSetup.out,
  );
  rmSync(join(vault, "derived"), { recursive: true, force: true });
  const builtSecond = sh([join(bin, "lares"), "build"], join(second, "about"));
  check(
    "`lares` from a subfolder of the second vault builds the second vault only",
    builtSecond.code === 0 && existsSync(join(second, "derived/today.json")) && !existsSync(join(vault, "derived")),
    builtSecond.out,
  );
  const outside = sh([join(bin, "lares"), "doctor"], home);
  check(
    "`lares` outside a vault refuses with a clear message",
    outside.code === 2 && outside.out.includes("not inside a Lares vault"),
    outside.out,
  );
  check(
    "`lares --vault` works from outside a vault",
    sh([join(bin, "lares"), "doctor", "--only", "contract", "--vault", second], home).code === 0,
  );
  const crossed = sh([join(vault, ".lares/bin/lares"), "doctor"], second);
  check(
    "one vault's shim run by hand inside another vault refuses instead of acting on its own vault",
    crossed.code === 2 && crossed.out.includes(`the current folder is in the vault ${second}`),
    crossed.out,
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
    "upgrade plans a newer annotated tag: the recorded and target commits, the diff to review, the migration guide",
    plan.code === 0 &&
      plan.out.includes(`migrations/${NEXT}.md`) &&
      plan.out.includes(`Installed: ${TAG} at ${reviewed}`) &&
      plan.out.includes(`Target: ${NEXT} at `) &&
      plan.out.includes(`git diff ${reviewed} `),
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
  const lightweightTarget = "v0.0.3-lightweight";
  must(["git", "tag", lightweightTarget], clone);
  const notAnnotated = evolution(["upgrade", "plan", "--tag", lightweightTarget]);
  check(
    "upgrade rejects a lightweight (not annotated) target tag",
    notAnnotated.code !== 0 && notAnnotated.out.includes("annotated tag"),
    notAnnotated.out,
  );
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
  const lightweight = "v0.0.6-lightweight";
  writeFileSync(join(clone, "migrations", `${lightweight}.md`), "# A tag that is not a release\n");
  must(["git", "add", "--", `migrations/${lightweight}.md`], clone);
  must(["git", "commit", "-qm", "Prepare a lightweight tag"], clone);
  must(["git", "tag", lightweight], clone);
  const refused = evolution(["upgrade", "plan", "--tag", lightweight]);
  check(
    "upgrade refuses a newer tag that is not an annotated release tag",
    refused.code !== 0 && refused.out.includes("annotated tag"),
    refused.out,
  );
  check(
    "upstream.lock records the exact commit of the upgraded release",
    readFileSync(join(vault, ".lares/upstream.lock"), "utf8").includes(
      must(["git", "rev-parse", `${NEXT}^{commit}`], clone).trim(),
    ),
  );
  console.log(`\n${checks.join("\n")}\nE2E setup, backup and evolution: ${checks.length} checks passed.`);
} finally {
  console.log(`\n${timer.summary()}`);
  rmSync(root, { recursive: true, force: true });
}
