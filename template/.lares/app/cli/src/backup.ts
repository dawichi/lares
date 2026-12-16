/**
 * `lares backup` (LARES-032, ADR 0004): a thin wrapper around Restic.
 *
 *   init <target> --repository <repo>   create (or connect) a repository; the password goes to the OS credential store
 *   init <target>                       reconnect a target the manifest already lists (recovery on a new machine)
 *   run [target] [--notify]             back up; monthly prune, check and test restore; status file; notify on failure
 *   check [target]                      back up, `restic check`, then a test restore compared with the vault
 *   status                              the status file and doctor's backup findings (no network, no password)
 *   schedule [--at HH:MM]               write the daily scheduler definition and print how to activate it
 *   none                                record "no backup" after a typed confirmation (ADR 0020)
 *   external [--description <text>]     record backups managed outside Lares, once the owner approved in chat
 *
 * The password never appears in argv, an environment variable, a log or a file inside the vault: Restic gets
 * it from the credential store through RESTIC_PASSWORD_COMMAND, or on stdin during `init`. Every Restic run
 * gets a scrubbed environment, so RESTIC_* variables of other Restic setups on the machine are never used.
 */
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  addBackupTarget,
  BACKEND_AUTH_HINT,
  BACKUP_STATUS_PATH,
  type BackupConfigResult,
  type BackupStatus,
  type BackupTarget,
  backupDescriptionProblem,
  backupFindings,
  bindTargetStatus,
  CHECK_SUBSET,
  compareRestore,
  compareVersions,
  credentialAccount,
  EMPTY_STATUS,
  inlineCredential,
  isBackupExcluded,
  isTargetName,
  launchdDefinition,
  MANIFEST_PATH,
  MIN_RESTIC_VERSION,
  maintenanceDue,
  NO_BACKUP_PHRASE,
  type Platform,
  parseBackupConfig,
  parseBackupStatus,
  parseTimeOfDay,
  parseYamlMapping,
  RETENTION,
  resticExcludeArgs,
  type ScheduleDefinition,
  serializeBackupStatus,
  setBackupMode,
  systemdDefinition,
  type TargetStatus,
  type TreeEntry,
  targetStatus,
  taskSchedulerDefinition,
  updateTargetStatus,
  verifyDue,
} from "@lares/core";
import type { CredentialStore } from "./credentials.ts";
import { type CommandResult, isVault } from "./doctor.ts";
import type { Runner } from "./process.ts";

export interface BackupDeps {
  /** Runs Restic and the credential/notification tools. */
  readonly run: Runner;
  /** Absolute path of the Restic binary, or null when it isn't installed. */
  readonly restic: string | null;
  readonly store: CredentialStore;
  readonly notify: (title: string, message: string) => Promise<void>;
  /** Wall clock, epoch milliseconds. */
  readonly now: () => number;
  /** Creates a new private (0700) temporary folder outside the vault. */
  readonly makeTempDir: () => string;
  /** The parent environment; RESTIC_* variables are removed before Restic runs. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /**
   * Shows `message` and asks the owner to type `phrase` on their own terminal; true only when it matches.
   * False without a terminal, so an agent or a script can't confirm it.
   */
  readonly confirmTyped: (message: string, phrase: string) => Promise<boolean>;
  /** Asks the user for the repository password (twice when `confirm`); null when cancelled. */
  readonly readPassword: (confirm: boolean) => Promise<string | null>;
  readonly platform: Platform;
  /** The user's home folder (scheduler files go under it). */
  readonly home: string;
  /** Folders the scheduled job needs on PATH (Bun's folder; Restic's is added). */
  readonly pathDirs: readonly string[];
}

export interface BackupArgs {
  readonly sub: string | undefined;
  readonly target?: string;
  readonly repository?: string;
  readonly notify?: boolean;
  readonly at?: string;
  readonly json?: boolean;
  readonly description?: string;
}

export const BACKUP_USAGE = `Usage: lares backup <command> [options]

  init <target> --repository <repo>   Create a Restic repository (or connect an existing one) and keep its
                                      password in the OS credential store. The password is asked on the
                                      terminal, or read from stdin when piped (for example from a password
                                      manager's CLI). Never pass it as an argument.
  init <target>                       Reconnect a target already in manifest.yaml (a restored vault or a new
                                      machine): checks the password against its repository and stores it again
  run [target] [--notify]             Back up every target (or one). Monthly: forget --prune, check and a test
                                      restore. --notify shows an OS notification on failure (the scheduler uses it)
  check [target]                      Back up, run \`restic check\`, then restore into a temporary folder and
                                      compare it with the vault byte for byte
  status [--json]                     Last backup, last verified restore and problems (no network, no password)
  schedule [--at HH:MM]               Write the daily scheduler definition (default 13:00) and print the
                                      command that activates it
  none                                Record that this vault has no backup, after you type a confirmation in
                                      your terminal. Doctor then warns that this machine is the only copy.
                                      \`lares backup init\` switches back at any time
  external [--description <text>]     Record that backups are made and managed outside Lares (another tool, the
                                      OS or a service), after the owner approved it in chat: no terminal needed.
                                      Lares can't see those backups, so doctor says it can't verify them. The
                                      description is one short line naming the tool or service; never a password
                                      or an address with a sign-in. Run it again to change the description.
                                      \`lares backup init\` switches to Lares-managed backups at any time`;

const MIN_PASSWORD = 12;
const LONG_MS = 4 * 60 * 60_000;
const SHORT_MS = 120_000;
/** Restic's exit codes. */
const RESTIC_NO_REPOSITORY = 10;
const RESTIC_WRONG_PASSWORD = 12;
const REMOTE_BACKEND = /^(sftp|rest|s3|b2|azure|gs|swift|rclone):/;

interface Vault {
  readonly root: string;
  readonly name: string;
  readonly manifestText: string;
  readonly targets: readonly BackupTarget[];
  readonly mode: string | undefined;
  readonly config: BackupConfigResult;
}

function loadVault(vaultArg: string): Vault | string {
  const root = resolve(vaultArg);
  if (!isVault(root)) return `Not a Lares vault: ${root} (no .lares/ folder). Use --vault <path>.`;
  let manifestText: string;
  try {
    manifestText = readFileSync(join(root, MANIFEST_PATH), "utf8");
  } catch {
    return `Can't read ${MANIFEST_PATH}.`;
  }
  const parsed = parseYamlMapping(manifestText);
  if (!parsed.ok) return `${MANIFEST_PATH}: ${parsed.message}`;
  const name = (parsed.value["vault"] as Record<string, unknown> | undefined)?.["name"];
  if (typeof name !== "string") return `${MANIFEST_PATH} has no vault name.`;
  const config = parseBackupConfig(parsed.value);
  if (!config.ok) return `${MANIFEST_PATH}: ${config.message}`;
  return { root, name, manifestText, targets: config.targets, mode: config.mode, config };
}

export function readStatus(root: string): BackupStatus | null {
  let text: string | null = null;
  try {
    text = readFileSync(join(root, BACKUP_STATUS_PATH), "utf8");
  } catch {
    text = null;
  }
  return parseBackupStatus(text);
}

function writeStatus(root: string, status: BackupStatus): void {
  const path = join(root, BACKUP_STATUS_PATH);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, serializeBackupStatus(status));
  renameSync(`${path}.tmp`, path);
}

/** The parent environment without any RESTIC_* variable except the cache folder. */
export function resticEnv(
  env: Readonly<Record<string, string | undefined>>,
  passwordCommand: string | null,
): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (key.startsWith("RESTIC_") && key !== "RESTIC_CACHE_DIR") continue;
    clean[key] = value;
  }
  if (passwordCommand !== null) clean["RESTIC_PASSWORD_COMMAND"] = passwordCommand;
  return clean;
}

/** Restic's last error line, without progress noise. */
function resticError(stderr: string, fallback: string): string {
  const lines = stderr
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");
  const fatal = lines.find((l) => l.startsWith("Fatal:"));
  return (fatal ?? lines.at(-1) ?? fallback).slice(0, 300);
}

class Restic {
  constructor(
    private readonly deps: BackupDeps,
    private readonly bin: string,
    private readonly vault: Vault,
  ) {}

  private passwordCommand(target: BackupTarget): string {
    return this.deps.store.passwordCommand(credentialAccount(this.vault.name, target.name));
  }

  /** Runs Restic against a target with the password from the credential store (or on stdin). */
  async exec(
    target: BackupTarget,
    args: readonly string[],
    options: { readonly stdinPassword?: string; readonly timeoutMs?: number } = {},
  ) {
    const usesStdin = options.stdinPassword !== undefined;
    return this.deps.run([this.bin, "-r", target.repository, ...args], {
      cwd: this.vault.root,
      env: resticEnv(this.deps.env, usesStdin ? null : this.passwordCommand(target)),
      replaceEnv: true,
      ...(usesStdin ? { stdin: options.stdinPassword } : {}),
      timeoutMs: options.timeoutMs ?? LONG_MS,
    });
  }
}

/** Restic's repository ID from `restic cat config` output, or null. */
function repositoryIdOf(stdout: string): string | null {
  try {
    const id = (JSON.parse(stdout) as { id?: unknown }).id;
    return typeof id === "string" && id !== "" ? id : null;
  } catch {
    return null;
  }
}

async function resticVersion(deps: BackupDeps): Promise<string | null> {
  if (deps.restic === null) return null;
  const out = await deps.run([deps.restic, "version"], { env: resticEnv(deps.env, null), replaceEnv: true });
  if (out === null || out.code !== 0) return null;
  return /restic (\d+\.\d+\.\d+)/.exec(out.stdout)?.[1] ?? null;
}

async function requireRestic(deps: BackupDeps): Promise<string | CommandResult> {
  const version = await resticVersion(deps);
  if (deps.restic === null || version === null) {
    return {
      code: 2,
      out: `Restic ${MIN_RESTIC_VERSION} or later is needed: https://restic.readthedocs.io/en/stable/020_installation.html`,
    };
  }
  if ((compareVersions(version, MIN_RESTIC_VERSION) ?? -1) < 0) {
    return {
      code: 2,
      out: `Restic ${version} is too old; ${MIN_RESTIC_VERSION} or later is needed (\`restic self-update\`).`,
    };
  }
  return deps.restic;
}

/** Why there is nothing to back up: no target, or a choice that has none. */
function noTargets(vault: Vault, add: string): string {
  if (vault.mode === "external")
    return `Backups of ${vault.name} are managed outside Lares (backup.mode external), so there is nothing for Lares to run. To let Lares make them instead, add a target with ${add}.`;
  if (vault.mode === "none") return `${vault.name} records no backup (backup.mode none). To add one, use ${add}.`;
  return `No backup target is configured. Add one with ${add}.`;
}

/** A local repository path made absolute; remote backends are kept as written. */
export function normalizeRepository(repository: string, cwd: string): string {
  if (REMOTE_BACKEND.test(repository)) return repository;
  const path = repository.startsWith("local:") ? repository.slice("local:".length) : repository;
  return resolve(cwd, path);
}

const inside = (child: string, parent: string) => {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

// ---------------------------------------------------------------------------------------------------------------

export async function backupInit(
  vaultArg: string,
  args: BackupArgs,
  deps: BackupDeps,
  cwd: string,
): Promise<CommandResult> {
  const vault = loadVault(vaultArg);
  if (typeof vault === "string") return { code: 2, out: vault };
  const name = args.target;
  if (name === undefined || !isTargetName(name)) {
    return { code: 2, out: `backup init needs a target name in lowercase-with-dashes.\n\n${BACKUP_USAGE}` };
  }
  const listed = vault.targets.find((t) => t.name === name);
  if (args.repository === undefined && listed === undefined)
    return { code: 2, out: `backup init needs --repository <repo>.\n\n${BACKUP_USAGE}` };
  const repository =
    args.repository === undefined ? (listed as BackupTarget).repository : normalizeRepository(args.repository, cwd);
  // Checked first, so no message below repeats an address with a password or token in it.
  const credential = inlineCredential(repository);
  if (credential !== null) {
    return {
      code: 2,
      out: `The repository address can't be used: ${credential}, and it would be stored in ${MANIFEST_PATH} and committed. ${BACKEND_AUTH_HINT} Nothing was changed.`,
    };
  }
  // A target the manifest already lists (a restored vault, a new machine) is reconnected: same repository only.
  const reconnect = listed !== undefined;
  if (listed !== undefined && listed.repository !== repository) {
    return {
      code: 2,
      out: `The backup target "${name}" in ${MANIFEST_PATH} uses ${listed.repository}, not the repository given. To reconnect it, run \`lares backup init ${name}\` without --repository; for another repository, choose a new target name.`,
    };
  }
  if (!REMOTE_BACKEND.test(repository) && inside(repository, vault.root)) {
    return { code: 2, out: "The repository can't be inside the vault: choose another disk or folder." };
  }
  const bin = await requireRestic(deps);
  if (typeof bin !== "string") return bin;
  const target: BackupTarget = { name, repository };
  const restic = new Restic(deps, bin, vault);

  const password = await deps.readPassword(!reconnect);
  if (password === null || password === "") return { code: 2, out: "No password given; nothing was changed." };

  // Probe with the password on stdin: an existing repository must accept it; a new one is created with it.
  const probe = await restic.exec(target, ["cat", "config"], { stdinPassword: password, timeoutMs: SHORT_MS });
  if (probe === null) return { code: 2, out: "Restic could not be run." };
  let created = false;
  if (probe.code === RESTIC_WRONG_PASSWORD) {
    return {
      code: 1,
      out: `The repository at ${repository} exists, and this password doesn't open it. Nothing was changed.`,
    };
  }
  if (probe.code === RESTIC_NO_REPOSITORY && reconnect) {
    return {
      code: 1,
      out: `No Restic repository answers at ${repository}, so the "${name}" target can't be reconnected. Check that the disk is mounted or the remote is reachable. Nothing was changed.`,
    };
  }
  if (probe.code === RESTIC_NO_REPOSITORY) {
    if (password.length < MIN_PASSWORD) {
      return { code: 2, out: `Use a password of at least ${MIN_PASSWORD} characters for a new repository.` };
    }
    const init = await restic.exec(target, ["init"], { stdinPassword: password, timeoutMs: SHORT_MS });
    if (init === null || init.code !== 0) {
      return { code: 1, out: `restic init failed: ${resticError(init?.stderr ?? "", "no output")}` };
    }
    created = true;
  } else if (probe.code !== 0) {
    return { code: 1, out: `Can't open ${repository}: ${resticError(probe.stderr, `restic exit ${probe.code}`)}` };
  }

  const account = credentialAccount(vault.name, name);
  const stored = await deps.store.store(account, password);
  if (!stored.ok) {
    return {
      code: 1,
      out: `${created ? `The repository was created at ${repository}, but the` : "The"} password could not be saved in the ${deps.store.label}: ${stored.message}`,
    };
  }
  // Round trip: Restic must open the repository with the password from the store.
  const check = await restic.exec(target, ["cat", "config"], { timeoutMs: SHORT_MS });
  if (check === null || check.code !== 0) {
    return {
      code: 1,
      out: `The password was saved in the ${deps.store.label}, but Restic can't read it back: ${resticError(check?.stderr ?? "", "no output")}`,
    };
  }

  const repositoryId = repositoryIdOf(check.stdout);
  if (repositoryId === null) return { code: 1, out: `Restic opened ${repository} but reported no repository ID.` };

  if (!reconnect) {
    const edited = addBackupTarget(vault.manifestText, target);
    if (!edited.ok) return { code: 1, out: edited.message };
    writeFileSync(join(vault.root, MANIFEST_PATH), edited.text);
  }
  // Times recorded for another repository under this name don't carry over: this one starts unverified.
  writeStatus(vault.root, bindTargetStatus(readStatus(vault.root) ?? EMPTY_STATUS, target, repositoryId));
  return {
    code: 0,
    out: [
      `${created ? "Created" : reconnect ? "Reconnected" : "Connected"} the "${name}" backup target: ${repository}`,
      `The password is in the ${deps.store.label} (account ${account}). Keep it in your password manager and on paper too:`,
      "without it this backup can't be restored.",
      ...(vault.mode === "external" && !reconnect
        ? [
            "This replaces the record that backups are managed outside Lares: Lares now makes and verifies this backup. Any other backup you keep is yours to manage.",
          ]
        : []),
      "",
      `Next: \`lares backup run ${name}\` (backs up and verifies a test restore), then \`lares backup schedule\`.`,
    ].join("\n"),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The vault tree, for the restore comparison.

/** Files and symlinks under `root` (vault-relative, forward slashes), skipping excluded paths. */
export function readTree(root: string, platform: Platform): Map<string, TreeEntry> {
  const entries = new Map<string, TreeEntry>();
  const walk = (rel: string) => {
    for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
      const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (isBackupExcluded(path)) continue;
      const full = join(root, path);
      const stat = lstatSync(full);
      if (entry.isSymbolicLink()) {
        entries.set(path, { kind: "symlink", target: readlinkSync(full), mtimeMs: stat.mtimeMs });
      } else if (entry.isDirectory()) {
        walk(path);
      } else if (entry.isFile()) {
        const digest = new Bun.CryptoHasher("sha256").update(readFileSync(full)).digest("hex");
        const executable = platform !== "win32" && (stat.mode & 0o100) !== 0;
        entries.set(path, { kind: "file", digest, executable, mtimeMs: stat.mtimeMs });
      }
    }
  };
  walk("");
  return entries;
}

interface StepFailure {
  readonly step: string;
  readonly message: string;
}

interface Snapshot {
  readonly id: string;
  readonly startMs: number;
}

async function backupOnce(restic: Restic, target: BackupTarget, vault: Vault, platform: Platform) {
  const out = await restic.exec(target, [
    "backup",
    "--json",
    "--quiet",
    "--tag",
    "lares",
    ...resticExcludeArgs(vault.root, platform === "win32" ? "\\" : "/"),
    ".",
  ]);
  if (out === null) return { step: "backup", message: "Restic could not be run or timed out." } satisfies StepFailure;
  // Exit 3: some files could not be read. The snapshot is incomplete, so it does not count.
  if (out.code !== 0) return { step: "backup", message: resticError(out.stderr, `restic exit ${out.code}`) };
  for (const line of out.stdout.split("\n").reverse()) {
    try {
      const msg = JSON.parse(line) as { message_type?: string; snapshot_id?: string; backup_start?: string };
      if (msg.message_type === "summary" && msg.snapshot_id !== undefined && msg.backup_start !== undefined) {
        return { id: msg.snapshot_id, startMs: Date.parse(msg.backup_start) } satisfies Snapshot;
      }
    } catch {
      // not a JSON line
    }
  }
  return { step: "backup", message: "Restic reported no snapshot." };
}

const isFailure = (value: Snapshot | StepFailure): value is StepFailure => "step" in value;

/** Restores a snapshot into a private temporary folder and compares it with the vault. */
async function verifySnapshot(
  restic: Restic,
  target: BackupTarget,
  vault: Vault,
  snapshot: Snapshot,
  deps: BackupDeps,
): Promise<StepFailure | { compared: number; changedSince: number }> {
  const temp = deps.makeTempDir();
  try {
    const into = join(temp, "restore");
    const out = await restic.exec(target, ["restore", snapshot.id, "--target", into, "--quiet"]);
    if (out === null || out.code !== 0) {
      return { step: "test restore", message: resticError(out?.stderr ?? "", "Restic could not be run.") };
    }
    const result = compareRestore(readTree(vault.root, deps.platform), readTree(into, deps.platform), snapshot.startMs);
    if (result.mismatches.length > 0) {
      const shown = result.mismatches.slice(0, 5).join(", ");
      const more = result.mismatches.length > 5 ? ` and ${result.mismatches.length - 5} more` : "";
      return { step: "test restore", message: `the restore differs from the vault: ${shown}${more}` };
    }
    return { compared: result.compared, changedSince: result.changedSince.length };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

interface TargetOutcome {
  readonly lines: string[];
  readonly status: BackupStatus;
  readonly failed: boolean;
}

async function runTarget(
  restic: Restic,
  target: BackupTarget,
  vault: Vault,
  status: BackupStatus,
  deps: BackupDeps,
  mode: "run" | "check",
): Promise<TargetOutcome> {
  const lines: string[] = [];
  const iso = () => new Date(deps.now()).toISOString();
  const fail = (f: StepFailure, current: BackupStatus): TargetOutcome => {
    lines.push(`✗ ${target.name}: ${f.step} failed: ${f.message}`);
    return {
      lines,
      failed: true,
      status: updateTargetStatus(current, target.name, { lastError: { at: iso(), ...f } }),
    };
  };

  // Which repository answers at this address: times recorded for another one don't count.
  const config = await restic.exec(target, ["cat", "config"], { timeoutMs: SHORT_MS });
  const repositoryId = config?.code === 0 ? repositoryIdOf(config.stdout) : null;
  if (config === null || repositoryId === null) {
    const message = config === null ? "Restic could not be run or timed out." : resticError(config.stderr, "no output");
    return fail({ step: "open repository", message }, status);
  }
  status = bindTargetStatus(status, target, repositoryId);

  let snapshot = await backupOnce(restic, target, vault, deps.platform);
  if (isFailure(snapshot)) return fail(snapshot, status);
  status = updateTargetStatus(status, target.name, { lastSuccess: iso(), lastSnapshot: snapshot.id });
  lines.push(`✓ ${target.name}: snapshot ${snapshot.id.slice(0, 8)}`);

  const previous: TargetStatus | undefined = targetStatus(status, target);
  const maintain = mode === "run" && maintenanceDue(previous, deps.now());
  if (maintain) {
    const forget = await restic.exec(target, [
      "forget",
      "--tag",
      "lares",
      "--keep-daily",
      String(RETENTION.daily),
      "--keep-weekly",
      String(RETENTION.weekly),
      "--keep-monthly",
      String(RETENTION.monthly),
      "--prune",
      "--quiet",
    ]);
    if (forget === null || forget.code !== 0) {
      return fail({ step: "forget --prune", message: resticError(forget?.stderr ?? "", "no output") }, status);
    }
  }
  if (maintain || mode === "check") {
    const check = await restic.exec(target, ["check", `--read-data-subset=${CHECK_SUBSET}`, "--quiet"]);
    if (check === null || check.code !== 0) {
      return fail({ step: "restic check", message: resticError(check?.stderr ?? "", "no output") }, status);
    }
    lines.push(`✓ ${target.name}: repository check (${CHECK_SUBSET} of the data read)`);
  }
  if (maintain || mode === "check" || verifyDue(previous, deps.now())) {
    let verified = await verifySnapshot(restic, target, vault, snapshot, deps);
    if ("step" in verified) {
      // A file renamed while the backup ran can look like a mismatch: back up once more and compare again.
      const again = await backupOnce(restic, target, vault, deps.platform);
      if (isFailure(again)) return fail(again, status);
      snapshot = again;
      status = updateTargetStatus(status, target.name, { lastSuccess: iso(), lastSnapshot: snapshot.id });
      verified = await verifySnapshot(restic, target, vault, snapshot, deps);
    }
    if ("step" in verified) return fail(verified, status);
    status = updateTargetStatus(status, target.name, {
      lastVerified: iso(),
      ...(maintain ? { lastMaintenance: iso() } : {}),
    });
    const skipped =
      verified.changedSince > 0 ? `; ${verified.changedSince} changed during the backup, not compared` : "";
    lines.push(`✓ ${target.name}: test restore matches the vault (${verified.compared} files${skipped})`);
  }
  return { lines, status, failed: false };
}

async function runTargets(vaultArg: string, args: BackupArgs, deps: BackupDeps, mode: "run" | "check") {
  const vault = loadVault(vaultArg);
  if (typeof vault === "string") return { code: 2, out: vault };
  if (vault.targets.length === 0) {
    return { code: 2, out: noTargets(vault, "`lares backup init <name> --repository <repo>`") };
  }
  const targets = args.target === undefined ? vault.targets : vault.targets.filter((t) => t.name === args.target);
  if (targets.length === 0) return { code: 2, out: `No backup target named "${args.target}".` };
  const bin = await requireRestic(deps);
  if (typeof bin !== "string") {
    if (args.notify === true)
      await deps.notify("Lares backup", `Backup of ${vault.name} failed: Restic is not available.`);
    return bin;
  }
  let status = readStatus(vault.root) ?? { version: 1 as const, targets: {} };
  const restic = new Restic(deps, bin, vault);
  const lines: string[] = [];
  const failed: string[] = [];
  for (const target of targets) {
    const outcome = await runTarget(restic, target, vault, status, deps, mode);
    status = outcome.status;
    writeStatus(vault.root, status);
    lines.push(...outcome.lines);
    if (outcome.failed) failed.push(target.name);
  }
  if (failed.length > 0 && args.notify === true) {
    await deps.notify("Lares backup", `Backup of ${vault.name} failed for ${failed.join(", ")}. Run lares doctor.`);
  }
  return { code: failed.length > 0 ? 1 : 0, out: lines.join("\n") };
}

export function backupStatus(vaultArg: string, args: BackupArgs, deps: Pick<BackupDeps, "now">): CommandResult {
  const vault = loadVault(vaultArg);
  if (typeof vault === "string") return { code: 2, out: vault };
  const status = readStatus(vault.root);
  const findings = backupFindings(vault.config, status, deps.now());
  const code = findings.some((f) => f.severity === "error") ? 1 : 0;
  if (args.json === true) {
    return { code, out: JSON.stringify({ targets: vault.targets, status, findings }, null, 2) };
  }
  if (vault.config.ok && vault.config.mode === "external") {
    const by = vault.config.description === undefined ? "" : `, ${vault.config.description}`;
    return {
      code,
      out: [
        `mode: external (managed outside Lares${by}; confirmed ${vault.config.confirmed})`,
        "Lares can't see these backups and has not verified them.",
        ...findings.map((f) => `${f.severity.padEnd(7)}  ${f.code}  ${f.message}`),
      ].join("\n"),
    };
  }
  const lines = vault.targets.map((t) => {
    const s = targetStatus(status, t);
    return `${t.name}  ${t.repository}\n  last backup: ${s?.lastSuccess ?? "never"}   last verified restore: ${s?.lastVerified ?? "never"}`;
  });
  for (const f of findings) lines.push(`${f.severity.padEnd(7)}  ${f.code}  ${f.message}`);
  if (vault.mode !== undefined) lines.unshift(`mode: ${vault.mode}`);
  return { code, out: lines.length > 0 ? lines.join("\n") : "No backup target is configured." };
}

/** `lares backup none`: records the "no backup" choice once the owner has typed the phrase themselves. */
export async function backupNone(vaultArg: string, deps: BackupDeps): Promise<CommandResult> {
  const vault = loadVault(vaultArg);
  if (typeof vault === "string") return { code: 2, out: vault };
  if (vault.mode === "none") return { code: 0, out: "This vault already records that it has no backup." };
  const date = new Date(deps.now()).toISOString().slice(0, 10);
  const planned = setBackupMode(vault.manifestText, "none", date);
  if (!planned.ok) return { code: 2, out: planned.message };
  const message = [
    `Without a backup, this machine is the only copy of ${vault.name}.`,
    "A lost, stolen or broken disk, or a mistaken delete, loses the vault for good.",
    "Lares will record this choice and doctor will keep warning about it.",
    "You can add a backup any time with `lares backup init <name> --repository <repo>`.",
  ].join("\n");
  if (!(await deps.confirmTyped(message, NO_BACKUP_PHRASE)))
    return { code: 2, out: "Not confirmed (the phrase must be typed in your own terminal). Nothing was changed." };
  writeFileSync(join(vault.root, MANIFEST_PATH), planned.text);
  return {
    code: 0,
    out: `Recorded: no backup (confirmed ${date}). \`lares doctor\` will warn that this machine is the only copy.`,
  };
}

/**
 * `lares backup external`: records that backups are made and managed outside Lares. The owner approves it in
 * chat and the agent runs this, so no terminal is needed (unlike `none`: an external backup is still a backup).
 * Lares can't see those backups: nothing here checks that they exist, and doctor keeps saying so.
 */
export async function backupExternal(
  vaultArg: string,
  args: BackupArgs,
  deps: Pick<BackupDeps, "now">,
): Promise<CommandResult> {
  const vault = loadVault(vaultArg);
  if (typeof vault === "string") return { code: 2, out: vault };
  if (args.description !== undefined) {
    const problem = backupDescriptionProblem(args.description);
    if (problem !== null) return { code: 2, out: `The description ${problem}. Nothing was changed.` };
  }
  const external = vault.config.ok && vault.config.mode === "external" ? vault.config : null;
  if (external !== null && (args.description === undefined || args.description === external.description))
    return {
      code: 0,
      out: `This vault already records backups managed outside Lares (confirmed ${external.confirmed}). Pass --description <text> to change what it says.`,
    };
  if (vault.targets.length > 0) {
    return {
      code: 2,
      out: `Lares-managed backup targets are configured (${vault.targets.map((t) => t.name).join(", ")}), so this vault can't also record external backups. Remove them from ${MANIFEST_PATH} first if you mean to stop using Lares backups. Nothing was changed.`,
    };
  }
  // Re-confirming keeps the original date; a change of description is the same approval, stated again.
  const date = external?.confirmed ?? new Date(deps.now()).toISOString().slice(0, 10);
  const planned = setBackupMode(vault.manifestText, "external", date, args.description);
  if (!planned.ok) return { code: 2, out: planned.message };
  writeFileSync(join(vault.root, MANIFEST_PATH), planned.text);
  return {
    code: 0,
    out: [
      `Recorded: backups of ${vault.name} are managed outside Lares (confirmed ${date}).`,
      "Lares can't see them: it doesn't run them, check them or know whether they work, and `lares doctor` keeps a `backup.external` note saying so.",
      "Test a restore yourself now and then. `lares backup init <name> --repository <repo>` switches to Lares-managed backups at any time.",
    ].join("\n"),
  };
}

/** The scheduler definition for this machine's OS. */
export function scheduleFor(
  platform: Platform,
  input: Parameters<typeof launchdDefinition>[0],
  startDate: string,
): ScheduleDefinition {
  switch (platform) {
    case "darwin":
      return launchdDefinition(input);
    case "linux":
      return systemdDefinition(input);
    case "win32":
      return taskSchedulerDefinition(input, startDate);
  }
}

/** UTF-16LE with a byte-order mark, for Task Scheduler XML. */
export function utf16le(text: string): Uint8Array {
  const bytes = new Uint8Array(2 + text.length * 2);
  bytes[0] = 0xff;
  bytes[1] = 0xfe;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    bytes[2 + i * 2] = code & 0xff;
    bytes[3 + i * 2] = code >> 8;
  }
  return bytes;
}

export async function backupSchedule(vaultArg: string, args: BackupArgs, deps: BackupDeps): Promise<CommandResult> {
  const vault = loadVault(vaultArg);
  if (typeof vault === "string") return { code: 2, out: vault };
  const at = parseTimeOfDay(args.at ?? "13:00");
  if (at === null) return { code: 2, out: "--at needs a time as HH:MM (24-hour)." };
  if (vault.targets.length === 0) {
    return { code: 2, out: noTargets(vault, "`lares backup init <name> --repository <repo>`") };
  }
  const bin = await requireRestic(deps);
  if (typeof bin !== "string") return bin;
  const win = deps.platform === "win32";
  const shim = join(vault.root, ".lares", "bin", win ? "lares.cmd" : "lares");
  const pathDirs = [...new Set([...deps.pathDirs, dirname(bin)])];
  const startDate = new Date(deps.now()).toISOString().slice(0, 10);
  const definition = scheduleFor(
    deps.platform,
    { vaultName: vault.name, vault: vault.root, shim, pathDirs, ...at },
    startDate,
  );
  const base = win ? (deps.env["LOCALAPPDATA"] ?? join(deps.home, "AppData", "Local")) : deps.home;
  const written: string[] = [];
  for (const file of definition.files) {
    const path = join(base, ...file.path.split(/[\\/]/));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, win ? utf16le(file.text) : file.text);
    written.push(path);
  }
  return {
    code: 0,
    out: [
      `Wrote the daily backup schedule (${String(at.hour).padStart(2, "0")}:${String(at.minute).padStart(2, "0")}):`,
      ...written.map((p) => `  ${p}`),
      "",
      "Activate it (Lares doesn't run this for you):",
      `  ${definition.activate}`,
      "Remove it later with:",
      `  ${definition.deactivate}`,
    ].join("\n"),
  };
}

export async function backup(
  vaultArg: string,
  args: BackupArgs,
  deps: BackupDeps,
  cwd: string,
): Promise<CommandResult> {
  switch (args.sub) {
    case "init":
      return backupInit(vaultArg, args, deps, cwd);
    case "run":
      return runTargets(vaultArg, args, deps, "run");
    case "check":
      return runTargets(vaultArg, args, deps, "check");
    case "status":
      return backupStatus(vaultArg, args, deps);
    case "schedule":
      return backupSchedule(vaultArg, args, deps);
    case "none":
      return backupNone(vaultArg, deps);
    case "external":
      return backupExternal(vaultArg, args, deps);
    default:
      return { code: 2, out: BACKUP_USAGE };
  }
}
